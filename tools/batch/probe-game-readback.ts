import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { chromium, type CDPSession, type Page } from 'playwright';

const { values } = parseArgs({ options: {
  stage: { type: 'string' }, out: { type: 'string' }, 'game-sha': { type: 'string' },
} });
assert.ok(values.stage && values.out && /^[a-f0-9]{40}$/.test(values['game-sha'] ?? ''),
  'Use --stage <frozen candidate stage> --out <new output directory> --game-sha <full commit SHA>');
const stage = resolve(values.stage);
const out = resolve(values.out);
const sceneSource = await readFile(join(stage, 'scene.mjs'), 'utf8');
const drawLine = sceneSource.split('\n').findIndex((line) => line.trim() === 'const frame = renderer.draw({ source });');
assert.ok(drawLine >= 0, 'Normal gameplay draw statement is missing from the staged source');

interface Observation {
  readonly frameId: number;
  readonly deviceGeneration: number;
  readonly graphGeneration: number;
  readonly backendId: string;
  readonly format: string;
  readonly width: number;
  readonly height: number;
  readonly bytesPerRow: number;
}
interface Camera {
  readonly cameraToWorld: number[];
  readonly fovRadians: number;
  readonly aspect: number;
  readonly nearMeters: number;
  readonly farMeters: number;
  readonly projection: number;
  readonly antialias: number;
}
interface Readback {
  readonly status: 'ready';
  readonly receipt: { readonly frameId: number; readonly deviceGeneration: number; readonly graphGeneration: number };
  readonly simTick: number;
  readonly worldRevision: number;
  readonly metadata: Observation;
  readonly colorSpace: string;
  readonly camera: Camera;
  readonly readbackMs: number;
  readonly base64: string;
}

const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

async function captureDrag(
  page: Page, session: CDPSession, origin: string, label: string, dx: number,
): Promise<Readback> {
  const canvas = page.locator('#world');
  const box = await canvas.boundingBox();
  assert.ok(box);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const stopPoint = await session.send('Debugger.setBreakpointByUrl', {
    url: origin + '/scene.mjs', lineNumber: drawLine,
  });
  assert.equal(stopPoint.locations.length, 1, 'Expected one bound breakpoint on the normal gameplay draw');

  const paused = new Promise<{
    hitBreakpoints?: string[];
    callFrames: { functionName: string; callFrameId: string }[];
  }>((resolvePause, reject) => {
    const timer = setTimeout(() => reject(new Error('Normal mouse drag did not reach the gameplay draw')), 8_000);
    session.once('Debugger.paused', (event) => {
      clearTimeout(timer);
      resolvePause(event);
    });
  });
  const motion = page.mouse.move(x + dx, y);
  void motion.catch(() => {});
  const event = await paused;
  try {
    assert.ok(event.hitBreakpoints?.includes(stopPoint.breakpointId));
    assert.equal(event.callFrames[0].functionName, 'presentMotion');
    const expression = `(() => {
      const probe = globalThis.__ivoGpuProbe;
      const render = renderer;
      const settings = world.get(camera, Camera).unwrap();
      const cameraToWorld = Array.from(probe.readPresentationWorldMatrix(world, camera));
      const snapshot = {
        cameraToWorld, fovRadians: settings.fov, aspect: settings.aspect,
        nearMeters: settings.near, farMeters: settings.far,
        projection: settings.projection, antialias: settings.antialias,
      };
      const simTick = world.getResource(FixedTime).tick;
      const worldRevision = window.elsewhereObservation.revision;
      const armed = render.requestObservation(['final-display']);
      if (!armed.ok) return { armed: false, reason: String(armed.error) };
      const off = render.subscribe((event) => {
        if (event.kind !== 'frame-submitted') return;
        off();
        const receipt = event.receipt;
        const started = performance.now();
        const key = ${JSON.stringify(label)};
        render.observe(receipt, { include: ['final-display'] }).then((result) => {
          if (!result.ok) {
            probe.captures[key] = { status: 'error', reason: String(result.error), frameId: receipt.frameId };
            return;
          }
          const capture = result.value.observations.find((row) => row.domain === 'final-display');
          if (receipt.presentation !== 'ready' || !capture) {
            probe.captures[key] = { status: 'error', reason: 'Missing ready display attachment', frameId: receipt.frameId };
            return;
          }
          probe.captures[key] = {
            status: 'ready', receipt: { frameId: receipt.frameId, deviceGeneration: receipt.deviceGeneration,
              graphGeneration: receipt.graphGeneration },
            simTick, worldRevision, metadata: capture.metadata, colorSpace: capture.colorSpace,
            camera: snapshot, readbackMs: performance.now() - started, base64: capture.bytes.toBase64(),
          };
        }).catch((error) => { probe.captures[key] = { status: 'error', reason: String(error) }; });
      });
      return { armed: true };
    })()`;
    const armed = await session.send('Debugger.evaluateOnCallFrame', {
      callFrameId: event.callFrames[0].callFrameId, expression, returnByValue: true,
    });
    assert.equal(armed.exceptionDetails, undefined, JSON.stringify(armed.exceptionDetails));
    assert.deepEqual(armed.result.value, { armed: true });
  } finally {
    await session.send('Debugger.removeBreakpoint', { breakpointId: stopPoint.breakpointId });
    await session.send('Debugger.resume');
  }

  await motion;
  await page.mouse.up();
  await page.waitForFunction((key) => key in (globalThis as typeof globalThis & {
    __ivoGpuProbe: { captures: Record<string, unknown> };
  }).__ivoGpuProbe.captures, label, { timeout: 8_000 });
  const result = await page.evaluate((key) => (globalThis as typeof globalThis & {
    __ivoGpuProbe: { captures: Record<string, Readback> };
  }).__ivoGpuProbe.captures[key], label);
  if (result.status !== 'ready') throw new Error(JSON.stringify(result));
  return result;
}

await mkdir(out);
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const portOutput = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let servedCandidate: unknown;

try {
  const [port] = await once(portOutput, 'line', { signal: AbortSignal.timeout(10_000) }) as [string];
  const origin = `http://127.0.0.1:${Number(port)}`;
  browser = await chromium.launch({ channel: 'chrome', headless: false });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const pageErrors: string[] = [];
  const observedSources = new Map<string, Promise<string>>();
  const expectedSources = ['/scene.mjs', '/game.mjs', '/shaders/manifest.json'];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin === origin && expectedSources.includes(url.pathname)) {
      observedSources.set(url.pathname, response.body().then(sha256));
    }
  });
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  const candidate = await (await page.request.get(origin + '/candidate-manifest.json')).json();
  servedCandidate = candidate;
  assert.equal(candidate.gameSha, values['game-sha']);
  assert.equal(candidate.trackedClean, true);
  assert.equal(candidate.engineSha, 'aca315b7e93a50ce3266c2432e82171bde1073e0');
  assert.equal(candidate.sdkDigest, '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b');

  await page.waitForFunction(() => {
    const observation = (globalThis as typeof globalThis & {
      elsewhereObservation?: { frame?: { frameId: number } };
    }).elsewhereObservation;
    return Number(observation?.frame?.frameId) > 0;
  }, undefined, { timeout: 25_000 });
  assert.equal(await observedSources.get('/scene.mjs'), sha256(sceneSource));
  assert.equal(await observedSources.get('/scene.mjs'), candidate.jsDigests['/scene.mjs']);
  assert.equal(await observedSources.get('/game.mjs'), candidate.jsDigests['/game.mjs']);
  assert.equal(await observedSources.get('/shaders/manifest.json'), candidate.shaderDigest);

  const drawingSize = await page.locator('#world').evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height]);
  await page.evaluate(async () => {
    // The served import map resolves this fixed SDK module in the player's page.
    const moduleName = '@forgeax/engine/scene';
    const { readPresentationWorldMatrix } = await import(moduleName);
    Object.defineProperty(globalThis, '__ivoGpuProbe', {
      value: { readPresentationWorldMatrix, captures: Object.create(null) },
    });
  });
  const session = await page.context().newCDPSession(page);
  await session.send('Debugger.enable');
  const frames = [await captureDrag(page, session, origin, 'left', -20),
    await captureDrag(page, session, origin, 'right', 47)];
  await session.send('Debugger.disable');

  const samples = [];
  for (const frame of frames) {
    const { base64, ...record } = frame;
    const pixelBytes = Buffer.from(base64, 'base64');
    const { metadata, camera, receipt } = record;
    assert.equal(metadata.backendId, 'webgpu');
    assert.match(metadata.format, /^(bgra|rgba)8unorm(-srgb)?$/);
    assert.deepEqual([metadata.width, metadata.height], drawingSize);
    assert.equal(metadata.frameId, receipt.frameId);
    assert.equal(metadata.deviceGeneration, receipt.deviceGeneration);
    assert.equal(metadata.graphGeneration, receipt.graphGeneration);
    assert.ok(metadata.bytesPerRow >= metadata.width * 4);
    const packedLength = metadata.bytesPerRow * metadata.height;
    assert.ok(pixelBytes.length === packedLength ||
      pixelBytes.length === packedLength - metadata.bytesPerRow + metadata.width * 4);
    assert.equal(camera.cameraToWorld.length, 16);
    assert.ok(camera.cameraToWorld.every(Number.isFinite) && camera.nearMeters > 0 && camera.farMeters > camera.nearMeters);
    assert.equal(camera.projection, 0, 'The staged perspective camera is required for pinhole intrinsics');
    assert.equal(camera.antialias, 0, 'The probe requires the scene default with no temporal AA');
    assert.ok(Math.abs(camera.aspect - metadata.width / metadata.height) < 0.00001);
    const focalY = metadata.height / (2 * Math.tan(camera.fovRadians / 2));
    const intrinsics = { fx: metadata.width / (2 * camera.aspect * Math.tan(camera.fovRadians / 2)),
      fy: focalY, cx: metadata.width / 2, cy: metadata.height / 2 };
    assert.ok(Object.values(intrinsics).every(Number.isFinite));

    // Compare the actual colors, excluding row padding and canvas alpha.
    const tightRgb = Buffer.alloc(metadata.width * metadata.height * 3);
    const [red, blue] = metadata.format.startsWith('bgra') ? [2, 0] : [0, 2];
    let outputOffset = 0;
    for (let y = 0; y < metadata.height; y += 1) {
      for (let x = 0; x < metadata.width; x += 1) {
        const inputOffset = y * metadata.bytesPerRow + x * 4;
        tightRgb[outputOffset++] = pixelBytes[inputOffset + red];
        tightRgb[outputOffset++] = pixelBytes[inputOffset + 1];
        tightRgb[outputOffset++] = pixelBytes[inputOffset + blue];
      }
    }
    assert.ok(tightRgb.some((pixel, index) => pixel !== tightRgb[index % 3]), 'Frame colors are uniform');
    await writeFile(join(out, `frame-${receipt.frameId}.bin`), pixelBytes);
    samples.push({ ...record, intrinsics, sha256: sha256(pixelBytes),
      tightRgbSha256: sha256(tightRgb), byteLength: pixelBytes.length });
  }
  assert.notEqual(samples[0].receipt.frameId, samples[1].receipt.frameId);
  assert.equal(samples[0].worldRevision, samples[1].worldRevision);
  assert.notDeepEqual(samples[0].camera.cameraToWorld, samples[1].camera.cameraToWorld);
  assert.notEqual(samples[0].tightRgbSha256, samples[1].tightRgbSha256);
  assert.deepEqual(pageErrors, []);

  const gpuSession = await browser.newBrowserCDPSession();
  const { gpu } = await gpuSession.send('SystemInfo.getInfo');
  const actualSources = Object.fromEntries(await Promise.all([...observedSources].map(async ([path, hash]) => [path, await hash])));
  await writeFile(join(out, 'candidate.json'), JSON.stringify({ ...candidate, actualSources, browser: browser.version(), gpu }, null, 2) + '\n');
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'SDK final-display diagnostics attached to normal root-page mouse drag draws',
    drawingSize, samples, pageErrors,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ out, drawingSize, frames: samples.map((sample) => sample.receipt.frameId) }));
} catch (error) {
  await writeFile(join(out, 'failure.json'), JSON.stringify({
    candidate: servedCandidate, error: error instanceof Error ? error.stack : String(error),
  }, null, 2) + '\n');
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
