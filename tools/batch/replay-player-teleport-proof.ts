import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, type Browser } from 'playwright';
import type { StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from '../../src/contracts/stored-world-episode.ts';
import { decodePlayerTeleportEpisodeCompanion, decodeWorldEditEpisode, replayStoredWorldEpisode,
  validatePlayerTeleportEpisodeCompanion } from '../../src/kernel/index.ts';
import { maxPlayerStateBytes } from './player-kinematic-evidence.ts';
import { serveFrozenStage, startReplayLoopback } from './replay-loopback.ts';

const [stageArg, worldArg, posesArg, teleportArg, outputArg, worldId, epochArg, ...extra] = process.argv.slice(2);
if (!stageArg || !worldArg || !posesArg || !teleportArg || !outputArg || !worldId || !/^[1-9][0-9]*$/u.test(epochArg ?? '') || extra.length) {
  throw new Error('Use: node tools/batch/replay-player-teleport-proof.ts STAGE WORLD EWPS TRACE OUT WORLD_ID SESSION_EPOCH');
}
const sessionEpoch = Number(epochArg);
const stage = resolve(stageArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8')) as {
  readonly trackedClean?: boolean; readonly gameSha: string; readonly sdkDigest: string;
};
const pinnedSdk = '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b';
if (!candidate.trackedClean || candidate.sdkDigest !== pinnedSdk || !Number.isSafeInteger(sessionEpoch)) {
  throw new Error('Player teleport proof requires a clean frozen stage with the pinned SDK and recorded writer epoch');
}
const [world, poses, teleport] = await Promise.all([readFile(worldArg), readFile(posesArg), readFile(teleportArg)]);
if (poses.byteLength > maxPlayerStateBytes) throw new Error('Player pose trace exceeds its fixed tick bound');
const worldBlob = new Blob([world]);
const trace = await validatePlayerTeleportEpisodeCompanion(await decodePlayerTeleportEpisodeCompanion(new Blob([teleport])), {
  world: worldBlob, poses: new Blob([poses]),
  identity: { candidateId: candidate.gameSha, sdkSha256: candidate.sdkDigest, worldId, sessionEpoch },
});
const episode = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(worldBlob);
const authoritative = await replayStoredWorldEpisode(worldBlob);
const [browserModule] = (await build({
  entryPoints: [fileURLToPath(new URL('./player-teleport-proof-host.ts', import.meta.url))],
  bundle: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent', target: 'es2023',
})).outputFiles;
const server = await serveFrozenStage(stage);
let loopback: Awaited<ReturnType<typeof startReplayLoopback>> | undefined;
let browser: Browser | undefined;

try {
  loopback = await startReplayLoopback({ stagePort: server.port, browserModule: browserModule.contents, uploadLimit: 1 });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const active = browser, transport = loopback;
  async function run() {
    const page = await active.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(transport.origin + '/perf/runner/browser.html', { waitUntil: 'domcontentloaded', timeout: 20_000 });
      const result = await page.evaluate(async ({ modulePath, episode, companion, recorded }) => {
        const { replayPlayerTeleportProof } = await import(modulePath) as typeof import('./player-teleport-proof-host.ts');
        return replayPlayerTeleportProof(episode, companion, recorded);
      }, { modulePath: transport.modulePath, episode, companion: trace, recorded: poses.toString('base64') });
      if (errors.length) throw new Error(errors.join('\n'));
      return result;
    } finally { await page.close(); }
  }
  const first = await run();
  const second = await run();
  const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const sourcePoseSha256 = digest(poses);
  for (const run of [first, second]) {
    if (!run.comparison.equal || run.comparison.comparedTicks !== authoritative.length || run.traceSha256 !== sourcePoseSha256) {
      throw new Error(`Native teleport player replay diverged: ${JSON.stringify(run)}`);
    }
  }
  await writeFile(resolve(outputArg), JSON.stringify({
    scope: 'actual on-screen player trace compared against two offline Rapier scene replays',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(), sourcePoseSha256,
    sourceWorldSha256: digest(world), hashRows: authoritative.length, worldId, sessionEpoch, teleportTraceSha256: digest(teleport), first, second,
  }, null, 2) + '\n', { flag: 'wx' });
} finally {
  try { await browser?.close(); }
  finally { try { await loopback?.close(); } finally { server.close(); } }
}
