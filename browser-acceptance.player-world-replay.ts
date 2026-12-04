import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Browser } from 'playwright';
import type { StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from './src/contracts/index.ts';
import type { PlayerInputService, PlayerKinematicState } from './src/contracts/services/player-input.ts';
import { decodeWorldEditEpisode, replayStoredWorldEpisode } from './src/kernel/index.ts';

const [stageArg, recordingsArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && recordingsArg && outArg,
  'Use: node browser-acceptance.player-world-replay.ts STAGE WORLD_RECORDINGS OUTPUT');
const stage = resolve(stageArg);
const recordings = resolve(recordingsArg);
const out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
const [world, trace] = await Promise.all([
  readFile(join(recordings, 'world-episode.json')), readFile(join(recordings, 'player-state.ewps')),
]);
const worldFile = new Blob([new Uint8Array(world)]);
const episode = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(worldFile);
assert.equal(episode.metadata.candidateId, candidate.gameSha);
assert.equal(episode.playerInput.samples.length, 36_000);
const authoritative = await replayStoredWorldEpisode(worldFile);
assert.deepEqual(authoritative, episode.hashes);
const sourcePoseSha256 = createHash('sha256').update(trace).digest('hex');
await mkdir(out, { recursive: true });

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Browser | undefined;

async function replay(browser: Browser, origin: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(origin + '/perf/runner/browser.html', { waitUntil: 'domcontentloaded', timeout: 20_000 });
    const result = await page.evaluate(async ({ episode, recorded }) => {
      const gameEntry = '/game.js';
      const sceneEntry = '/scene.mjs';
      const worldEntry = '/world-state.mjs';
      const inputTokens = '/src/contracts/services/player-input.js';
      const [{ startGameModules, gameSeed, createPrairieStructureHost, restorePrairiePlayerSpawn, bindPrairiePlayerCamera },
        { createPrairieScene }, { initialWorldState }, { PlayerInputService: inputToken }] =
        await Promise.all([import(gameEntry), import(sceneEntry), import(worldEntry), import(inputTokens)]);
      if (gameSeed !== episode.metadata.seed) throw new Error('Game seed differs from the actual source journey');
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      document.body.append(canvas);
      const { firstTick, endTick } = episode.metadata;
      const scratch = {} as PlayerKinematicState;
      let append: ((simTick: number) => void) | undefined;
      const runtime = await startGameModules({ sample() { throw new Error('Unexpected capture during a player-state comparison'); } },
        (simTick: number) => { append?.(simTick); });
      let scene: Awaited<ReturnType<typeof createPrairieScene>> | undefined;
      try {
        const hasStructures = Boolean(episode.initialState.world.levelBase || episode.initialState.world.structureState) ||
          episode.transactions.some(transaction => 'state' in transaction.payload &&
            Boolean(transaction.payload.state.levelBase || transaction.payload.state.structureState));
        if (hasStructures && !createPrairieStructureHost) throw new Error('Stage cannot restore the recorded structures');
        const structureHost = hasStructures ? await createPrairieStructureHost(runtime) : undefined;
        try {
          scene = await createPrairieScene(canvas, undefined, undefined, structureHost, undefined, episode.initialState.world.levelBase);
        } catch (error) {
          structureHost?.close();
          throw error;
        }
        const activeScene = scene;
        let world = episode.initialState.world;
        await activeScene.apply(initialWorldState(), world);
        restorePrairiePlayerSpawn?.(runtime, activeScene, world);
        bindPrairiePlayerCamera?.(runtime, activeScene);
        await activeScene.renderCommitted();
        const player = runtime.read(inputToken) as PlayerInputService;
        player.bindMotion({ move: activeScene.move, turn: activeScene.turn, readCameraAnchor: activeScene.readCameraAnchor });
        runtime.stepTo(firstTick - 1);
        if (!player.createStateTrace || !player.compareStateTraces) throw new Error('Stage lacks the EWPS state trace provider');
        const output = player.createStateTrace(firstTick - 1, endTick);
        append = (simTick) => {
          activeScene.readPlayerKinematics(scratch);
          output.append(simTick, scratch);
        };
        append(firstTick - 1);
        player.startReplay(episode.playerInput);
        for (const transaction of episode.transactions) {
          if (transaction.kind !== 'commit') continue;
          if (!('state' in transaction.payload)) throw new Error('Committed scene edit carries no durable state');
          runtime.stepTo(transaction.admittedTick - 1);
          await activeScene.apply(world, transaction.payload.state);
          world = transaction.payload.state;
        }
        runtime.stepTo(endTick);
        const replayed = output.finish();
        const observed = new Blob([Uint8Array.from(atob(recorded), byte => byte.charCodeAt(0))]);
        const comparison = await player.compareStateTraces(observed, replayed);
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await replayed.arrayBuffer()));
        return { comparison, traceSha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''),
          finalRevision: world.revision, finalPosition: activeScene.position() };
      } finally {
        try { scene?.close(); }
        finally { runtime.dispose(); }
      }
    }, { episode, recorded: trace.toString('base64') });
    assert.deepEqual(errors, []);
    return result;
  } finally {
    await page.close();
  }
}

try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const first = await replay(browser, origin);
  const second = await replay(browser, origin);
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'actual on-screen player trace compared against two offline Rapier scene replays',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(),
    sourcePoseSha256, sourceWorldSha256: createHash('sha256').update(world).digest('hex'),
    hashRows: authoritative.length, first, second,
  }, null, 2) + '\n');
  assert.deepEqual(first.comparison, { equal: true, comparedTicks: 36_001 });
  assert.deepEqual(second.comparison, first.comparison);
  assert.equal(first.traceSha256, sourcePoseSha256);
  assert.equal(second.traceSha256, sourcePoseSha256);
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
