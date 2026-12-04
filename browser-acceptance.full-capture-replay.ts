import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { inflateSync } from 'node:zlib';
import { chromium, type Browser } from 'playwright';
import type { CameraMetadata, FrameMetadata } from './src/contracts/capture.ts';
import type { RawEpisodeIdMap } from './src/capture/raw-episode-format.ts';
import type { BrowserWorldState } from './src/contracts/services/world.ts';
import type { ConstructionClip, ConstructionFrame } from './browser-acceptance.full-capture.ts';
import { decodePlayerInputEpisode } from './src/kernel/index.ts';
import { encodeRawEpisode } from './tools/batch/encode-raw-episode.ts';

type Receipt = { frameId: number; graphGeneration: number; deviceGeneration: number };
type PreRoll = { camera: CameraMetadata; receipt: Receipt; historyVersion: number };
type SceneProof = { frame: FrameMetadata; snapshot: BrowserWorldState; preRoll: PreRoll };
type FrameProof = { camera: CameraMetadata; renderer: Receipt; channelSha256: Record<string, string> };

const [stageArg, onlineArg, outArg, mode] = process.argv.slice(2);
assert.ok(stageArg && onlineArg && outArg && (!mode || mode === '--with-construction'),
  'Use: node browser-acceptance.full-capture-replay.ts STAGE LIVE_CAPTURE OUTPUT [--with-construction]');
const stage = resolve(stageArg);
const inputs = resolve(onlineArg);
const out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
const input = await readFile(join(inputs, 'clip-input.ewpi'));
const { metadata, log } = await decodePlayerInputEpisode(new Blob([new Uint8Array(input)]));
const online = JSON.parse(await readFile(join(inputs, 'pre-roll.json'), 'utf8')) as SceneProof;
const construction = mode ? JSON.parse(await readFile(join(inputs, 'construction-clip.json'), 'utf8')) as ConstructionClip : undefined;
await mkdir(out, { recursive: true });
const onlineMedia = join(out, 'online');
const manifest = await encodeRawEpisode(join(inputs, 'channels.tar'), onlineMedia);
assert.equal(manifest.candidateId, candidate.gameSha);
assert.equal(metadata.candidateId, candidate.gameSha);
assert.equal(online.frame.candidateId, candidate.gameSha);
assert.equal(manifest.episodeId, online.frame.episodeId);
assert.equal(manifest.worldRevision, online.snapshot.revision);
assert.equal(metadata.endTick, manifest.frames.at(-1)?.simTick);
assert.equal(manifest.frameCount, 8);
assert.equal(online.preRoll.receipt.frameId + 1, manifest.frames[0].receipt.frameId);
if (construction) {
  assert.equal(construction.start.simTick, online.frame.simTick);
  assert.deepEqual(construction.frames.map(frame => frame.simTick), manifest.frames.map(frame => frame.simTick));
}

async function countLiveConstructionPixels() {
  const idMap = JSON.parse(await readFile(join(onlineMedia, 'id-map.json'), 'utf8')) as RawEpisodeIdMap;
  const partIds = new Set(Object.entries(idMap.part).filter(([, name]) => name.startsWith('prairie/construction/'))
    .map(([id]) => Number(id)));
  assert.ok(partIds.size > 0, 'No construction parts in the native capture ID map');
  return Promise.all(manifest.frames.map(async ({ frameId, simTick }) => {
    const image = await readFile(join(onlineMedia, 'frames', String(frameId).padStart(8, '0'), 'partId.png'));
    const chunks: Buffer[] = [];
    for (let offset = 8; offset < image.length;) {
      const size = image.readUInt32BE(offset);
      if (image.toString('ascii', offset + 4, offset + 8) === 'IDAT') chunks.push(image.subarray(offset + 8, offset + 8 + size));
      offset += size + 12;
    }
    const rows = inflateSync(Buffer.concat(chunks));
    const stride = manifest.width * 6 + 1;
    assert.equal(rows.length, stride * manifest.height);
    let pixels = 0;
    for (let row = 0; row < rows.length; row += stride) {
      assert.equal(rows[row], 0, 'Unexpected ID PNG filter');
      for (let cell = row + 1; cell < row + stride; cell += 6) {
        if (partIds.has(rows.readUInt32BE(cell))) pixels++;
      }
    }
    return { simTick, pixels };
  }));
}

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Browser | undefined;

async function replay(browser: Browser, origin: string, run: number) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const downloaded = join(out, `replay-${run}.tar`);
  const channels = join(out, `replay-${run}`);
  try {
    await page.goto(origin + '/perf/runner/browser.html', { waitUntil: 'domcontentloaded', timeout: 20_000 });
    const proof = await page.evaluate(async ({ online, metadata, log, manifest, construction }) => {
      const gameEntry = '/game.js';
      const sceneEntry = '/scene.mjs';
      const worldEntry = '/world-state.mjs';
      const playerContract = '/src/contracts/services/player-input.js';
      const [{ startGameModules, createForgeaxAttachmentCapture, describeStableSurfaceBindings,
        openBrowserRawEpisode, gameSeed, bindPrairiePlayerCamera, openPrairieConstructionCapture, bindPrairieConstructionParts },
      { createPrairieScene }, { initialWorldState }, { PlayerInputService }] = await Promise.all([
        import(gameEntry), import(sceneEntry), import(worldEntry), import(playerContract),
      ]);
      if (metadata.seed !== gameSeed) throw new Error('Input seed does not match the staged gameplay seed');
      const { width, height, startTick, candidateId, episodeId, worldRevision, frameCount, frames } = manifest;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      document.body.append(canvas);
      const runtime = await startGameModules({ sample() { throw new Error('Unexpected dual-channel draw in all-channel replay'); } }, () => {});
      let closeScene: (() => void) | undefined;
      try {
        const environment = online.snapshot.environmentState?.current;
        const environmentContract = '/src/contracts/services/environment.js';
        const environmentRenderer = environment && runtime.read((await import(environmentContract)).EnvironmentRenderService);
        const scene = await createPrairieScene(canvas, undefined, {
          createAttachments: createForgeaxAttachmentCapture, describeBindings: describeStableSurfaceBindings,
        }, undefined, undefined, undefined, environmentRenderer);
        closeScene = scene.close.bind(scene);
        if (environment) scene.syncEnvironment(environment);
        await scene.apply(initialWorldState(), online.snapshot);
        bindPrairiePlayerCamera?.(runtime, scene);
        await scene.renderCommitted();
        const player = runtime.read(PlayerInputService);
        player.bindMotion({ move: scene.move, turn: scene.turn, readCameraAnchor: scene.readCameraAnchor });
        runtime.stepTo(metadata.firstTick - 1);
        player.startReplay(log);
        runtime.stepTo(online.frame.simTick);
        const base = scene.surfaceBindings();
        let parts: Awaited<ReturnType<typeof import('./game.ts').bindPrairieConstructionParts>> | undefined;
        let lease: ReturnType<ReturnType<typeof import('./game.ts').openPrairieConstructionCapture>['open']> | undefined;
        let current: ConstructionFrame | undefined = construction?.start;
        if (construction) {
          const { start } = construction;
          parts = await bindPrairieConstructionParts(start.requestId, start.geometry, describeStableSurfaceBindings);
          const installed = openPrairieConstructionCapture(runtime, scene).open({ planId: start.planId, bounds: start.bounds,
            modules: start.modules.map((module, index) => ({ ...module, startTick: null, finishTick: null,
              get progress() { return current!.progress[index]; } })),
            get phase() { return current!.phase; }, get tick() { return current!.simTick; },
          }, start.anchorMeters) as NonNullable<typeof lease>;
          lease = installed;
          for (const { moduleId, occupiedLocalCells } of start.geometry) installed.setModuleBoxes(moduleId, occupiedLocalCells);
          installed.sync();
        }
        await scene.fullCapture.warmup(online.frame);
        const preRoll = await scene.fullCapture.warmup(online.frame, { historyVersion: online.preRoll.historyVersion }) as PreRoll;

        const idMap = parts?.combine(base) ?? base.idMap;
        const acks = new Map<number, () => void>();
        const session = await openBrowserRawEpisode({
          candidateId, episodeId, worldRevision, width, height, frameCount, startTick, idMap, liveBurst: true,
          onProgress(progress: { stage: string; simTick: number }) {
            if (progress.stage === 'write-settled') acks.get(progress.simTick)?.();
          },
          async sample(frame: FrameMetadata) {
            if (construction) {
              current = construction.frames[frame.frameId];
              if (current?.simTick !== frame.simTick) throw new Error('Missing fixed construction state for ' + frame.simTick);
              lease!.sync();
            }
            const entries = parts ? parts.read(base.entries, lease!.bindings()) : base.entries;
            const raw = await scene.fullCapture.sample(frame);
            return { ...raw, bindings: { frame, receipt: { ...raw.receipt, readbackIdentity: raw.visible.metadata.readbackIdentity }, entries } };
          },
        });
        const failed = (session.result as Promise<File>).then(() => new Promise<never>(() => {}));
        void failed.catch(() => {});
        try {
          for (const { simTick } of frames) {
            runtime.stepTo(simTick);
            const ack = new Promise<void>(resolve => acks.set(simTick, resolve));
            if (!session.advance(simTick, worldRevision)) throw new Error(`Offline capture rejected tick ${simTick}`);
            await Promise.race([ack, failed]);
            acks.delete(simTick);
          }
          const file = await session.result as File;
          const download = document.createElement('a');
          download.textContent = '下载离线重放记录';
          download.href = URL.createObjectURL(file);
          download.download = 'offline-replay.tar';
          document.body.prepend(download);
          return preRoll;
        } catch (error) {
          await session.dispose();
          throw error;
        }
      } finally {
        runtime.dispose();
        closeScene?.();
      }
    }, { online, metadata, log, manifest, construction });
    await writeFile(join(out, `pre-roll-${run}.json`), JSON.stringify(proof, null, 2) + '\n');
    assert.equal(proof.historyVersion, online.preRoll.historyVersion);
    assert.deepEqual(JSON.parse(JSON.stringify(proof.camera)), online.preRoll.camera);
    const link = page.getByRole('link', { name: '下载离线重放记录' });
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 12_000 }), link.click()]);
    await download.saveAs(downloaded);
    assert.deepEqual(errors, []);
    const output = await encodeRawEpisode(downloaded, channels);
    assert.equal(proof.receipt.frameId + 1, output.frames[0].receipt.frameId);
    assert.equal(output.idMapSha256, manifest.idMapSha256);
    return { proof, channels, receipts: output.frames.map(frame => frame.receipt), tarSha256: output.sourceTarSha256 };
  } finally {
    await page.close();
  }
}

async function framesAt(directory: string) {
  return Promise.all(manifest.frames.map(async ({ frameId }) =>
    JSON.parse(await readFile(join(directory, 'frames', String(frameId).padStart(8, '0'), 'frame.json'), 'utf8')) as FrameProof));
}

try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = `http://127.0.0.1:${Number(port)}`;
  browser = await chromium.launch({ channel: 'chrome', headless: process.env.EW_ACCEPTANCE_HEADED !== '1' });
  const liveFrames = await framesAt(onlineMedia);
  const constructionPixels = construction ? await countLiveConstructionPixels() : undefined;
  if (constructionPixels) assert.ok(constructionPixels.every(frame => frame.pixels > 0), 'No visible construction geometry in a captured frame');
  const first = await replay(browser, origin, 1);
  const second = await replay(browser, origin, 2);
  const replays = [first, second];
  const revisions = await Promise.all(replays.map(run => framesAt(run.channels)));
  const media = ['rgb.png', 'depth.png', 'normal.png', 'instanceId.png', 'partId.png', 'semanticId.png', 'motionVector.exr'];
  const comparison = liveFrames.map((live, index) => ({
    simTick: live.camera.simTick,
    camera: revisions.map(replayFrames => JSON.stringify(replayFrames[index].camera) === JSON.stringify(live.camera)),
    channels: Object.fromEntries(media.map(channel => [channel,
      revisions.map(replayFrames => replayFrames[index].channelSha256[channel] === live.channelSha256[channel])])),
  }));
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(), historyVersion: online.preRoll.historyVersion,
    ...(construction && { construction: { requestId: construction.start.requestId, preRollTick: construction.start.simTick,
      visiblePartPixels: constructionPixels, worldRevision: manifest.worldRevision } }),
    ...(online.snapshot.environmentState && { environment: online.snapshot.environmentState.current }),
    onlinePreRoll: online.preRoll, onlineTarSha256: manifest.sourceTarSha256,
    replays: replays.map(({ proof, receipts, tarSha256 }) => ({ proof, receipts, tarSha256 })), comparison,
  }, null, 2) + '\n');
  for (const row of comparison) {
    assert.ok(row.camera.every(Boolean), 'Camera diverged at fixed tick ' + row.simTick);
    for (const [channel, same] of Object.entries(row.channels)) {
      assert.ok(same.every(Boolean), `${channel} diverged at fixed tick ${row.simTick}`);
    }
  }
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
