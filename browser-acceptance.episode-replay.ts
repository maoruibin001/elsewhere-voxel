import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { gzipSync } from 'node:zlib';
import { chromium, type Browser } from 'playwright';
import type { CameraMetadata, FrameMetadata } from './src/contracts/capture.ts';
import { decodePlayerInputEpisode } from './src/kernel/index.ts';

const [stageArg, inputArg, outArg, onlineArg] = process.argv.slice(2);
assert.ok(stageArg && inputArg && outArg, 'Use: node browser-acceptance.episode-replay.ts STAGE REAL_INPUT.EWPI OUTPUT [ONLINE_READBACK]');
const stage = resolve(stageArg);
const out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
const archive = await readFile(resolve(inputArg));
const { metadata, log } = await decodePlayerInputEpisode(new Blob([new Uint8Array(archive)]));
assert.equal(metadata.candidateId, candidate.gameSha);
assert.equal(metadata.tickRateHz, 60);
const online: { candidate: string; frameProof: { sha256: string; camera: CameraMetadata }[] } | null =
  onlineArg ? JSON.parse(await readFile(resolve(onlineArg), 'utf8')) : null;
if (online) {
  assert.equal(online.candidate, candidate.gameSha);
  assert.equal(online.frameProof.length, 30);
  assert.equal(online.frameProof.at(-1)?.camera.simTick, metadata.endTick);
} else assert.equal(log.samples.length, 36_000);
const checkpointTicks = online?.frameProof.map(row => row.camera.simTick) ??
  [metadata.firstTick, metadata.firstTick + 60, metadata.endTick];
await mkdir(out, { recursive: true });

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });

async function playback(browser: Browser, origin: string) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(origin + '/perf/runner/browser.html', { waitUntil: 'domcontentloaded', timeout: 20_000 });
    const state = await page.evaluate(async ({ encoded, ticks }) => {
      const gameEntry = '/game.js';
      const sceneEntry = '/scene.mjs';
      const kernelEntry = '/src/kernel/index.js';
      const inputContract = '/src/contracts/services/player-input.js';
      const captureContract = '/src/contracts/services/capture.js';
      const [{ startGameModules, createForgeaxSceneCaptureSource, gameSeed }, { createPrairieScene },
        { decodePlayerInputEpisode }, { PlayerInputService }, { CaptureService }] = await Promise.all([
        import(gameEntry), import(sceneEntry), import(kernelEntry), import(inputContract), import(captureContract),
      ]);
      const input = Uint8Array.from(atob(encoded), value => value.charCodeAt(0));
      const { metadata, log } = await decodePlayerInputEpisode(new Blob([input]));
      if (metadata.seed !== gameSeed) throw new Error('Replay requires the exact gameplay seed');

      const toBase64 = (bytes: Uint8Array<ArrayBuffer>) => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const data = String(reader.result);
          resolve(data.slice(data.indexOf(',') + 1));
        };
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(new Blob([bytes]));
      });
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      document.body.append(canvas);
      const scene = await createPrairieScene(canvas, createForgeaxSceneCaptureSource);
      const poses = new Float64Array(log.samples.length * 3);
      const runtime = await startGameModules({ sample: (frame: FrameMetadata) => scene.capture.sample(frame) }, (tick: number) => {
        if (tick < metadata.firstTick) return;
        const { x, y, z } = scene.position();
        const offset = (tick - metadata.firstTick) * 3;
        poses[offset] = x;
        poses[offset + 1] = y;
        poses[offset + 2] = z;
      });
      try {
        const player = runtime.read(PlayerInputService);
        const capture = runtime.read(CaptureService);
        player.bindMotion({ move: scene.move, turn: scene.turn });
        await scene.renderCommitted();
        runtime.stepTo(metadata.firstTick - 1);
        player.startReplay(log);
        const renders = [];
        for (const [frameId, simTick] of ticks.entries()) {
          runtime.stepTo(simTick);
          const frame = { candidateId: metadata.candidateId, episodeId: 'isolated-prairie-episode-replay', frameId, simTick,
            worldRevision: 0, width: 1280, height: 720 };
          const [rgb, camera] = await Promise.all([capture.capture('rgb', frame), capture.capture('camera', frame)]);
          if (!rgb || !camera) throw new Error('Missing native offline RGB or camera');
          renders.push({ frame, rgb: await toBase64(new Uint8Array(rgb.bytes)), camera: JSON.parse(new TextDecoder().decode(camera.bytes)) });
        }
        return { poses: await toBase64(new Uint8Array(poses.buffer)), renders, sceneReadback: scene.observe() };
      } finally {
        runtime.dispose();
        scene.close();
      }
    }, { encoded: archive.toString('base64'), ticks: checkpointTicks });
    assert.deepEqual(errors, []);
    return state;
  } finally {
    await page.close();
  }
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
let browser: Browser | undefined;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const first = await playback(browser, origin);
  const second = await playback(browser, origin);
  const poses = Buffer.from(first.poses, 'base64');
  const poseStreamSha256 = sha256(poses);
  assert.equal(sha256(Buffer.from(second.poses, 'base64')), poseStreamSha256, 'Rapier pose streams diverged');
  assert.deepEqual(first.sceneReadback, second.sceneReadback);
  assert.equal(poses.length, log.samples.length * 24);
  const hashed = log.samples.map((sample, index) => JSON.stringify({
    simTick: sample.simTick, sha256: sha256(poses.subarray(index * 24, (index + 1) * 24)),
  })).join('\n') + '\n';
  await writeFile(join(out, 'rapier-poses-f64le.bin'), poses);
  await writeFile(join(out, 'rapier-pose-hashes.jsonl.gz'), gzipSync(hashed));
  const frames: { simTick: number; rgbSha256: string; camera: CameraMetadata; name: string }[] = [];
  for (const [index, left] of first.renders.entries()) {
    const right = second.renders[index];
    assert.ok(right);
    const bytes = Buffer.from(left.rgb, 'base64');
    const rgbSha256 = sha256(bytes);
    assert.equal(sha256(Buffer.from(right.rgb, 'base64')), rgbSha256, 'Offline RGB differs at tick ' + left.frame.simTick);
    assert.deepEqual(left.camera, right.camera);
    const name = 'rgb-tick-' + left.frame.simTick + '.png';
    await writeFile(join(out, name), bytes);
    frames.push({ simTick: left.frame.simTick, rgbSha256, camera: left.camera, name });
  }
  assert.ok(new Set(frames.map(frame => frame.rgbSha256)).size > 1, 'The chosen replay frames did not show actual motion');
  const onlineComparison = online?.frameProof.map((row, index) => {
    const offline = frames[index];
    assert.equal(row.camera.simTick, offline.simTick);
    return {
      simTick: offline.simTick,
      rgbMatch: row.sha256 === offline.rgbSha256,
      cameraMatch: JSON.stringify(row.camera.cameraToWorld) === JSON.stringify(offline.camera.cameraToWorld) &&
        JSON.stringify(row.camera.intrinsics) === JSON.stringify(offline.camera.intrinsics) &&
        row.camera.nearMeters === offline.camera.nearMeters && row.camera.farMeters === offline.camera.farMeters,
    };
  });
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'two offline native Rapier replays of normal-root input in an empty world; player position per tick and RGB/camera draws',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(), inputSha256: sha256(archive),
    ticks: log.samples.length, poseBytes: poses.length, poseStreamSha256, frames, onlineComparison: onlineComparison ?? null,
  }, null, 2) + '\n');
  if (onlineComparison) {
    const mismatch = onlineComparison.find(row => !row.rgbMatch || !row.cameraMatch);
    assert.ok(!mismatch, 'Online and offline observation diverged at tick ' + mismatch?.simTick);
  }
  console.log(JSON.stringify({ out, ticks: log.samples.length, frames: frames.length, poseStreamSha256 }));
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
