import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { PlayerTeleportHost, PlayerTeleportReceipt, TeleportFeet } from './src/contracts/services/player-teleport.ts';

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.teleport-native.ts STAGE OUTPUT');
const stage = resolve(stageArg), out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(out, { recursive: true });
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: process.env.EW_ACCEPTANCE_HEADED !== '1' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${Number(port)}/perf/runner/browser.html`, { waitUntil: 'domcontentloaded' });
  const proof = await page.evaluate(async () => {
    const [{ startGameModules }, { createPrairieScene }, { initialWorldState, planWorldCommand }, { PlayerTeleportService }] =
      await Promise.all([
        import('/game.js' as string), import('/scene.mjs' as string), import('/world-state.mjs' as string),
        import('/src/contracts/services/player-teleport.js' as string),
      ]);
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    document.body.append(canvas);
    const scene = await createPrairieScene(canvas);
    const runtime = await startGameModules({ sample() { throw new Error('Teleport diagnosis does not use video capture'); } }, () => {});
    const receipts: PlayerTeleportReceipt[] = [];
    const empty = initialWorldState();
    const house = planWorldCommand(empty, { type: 'build' }, { anchor: { x: 0, z: 0 }, player: scene.position() });
    if (!house.ok) throw new Error(house.message);
    await scene.apply(empty, house.nextState);
    await scene.renderCommitted();
    const worldId = 'native-prairie-teleport';
    const stamp = { worldId, sessionEpoch: 4, worldRevision: house.nextState.revision };
    const anchors = new Map<string, TeleportFeet>([
      ['solid-wall', [-2.375, 0, 0]], ['open-ground', [3.7, 0, 1]], ['unsupported', [66, 0, 0]],
    ]);
    const host: PlayerTeleportHost = {
      readStamp(out) { Object.assign(out, stamp); return true; },
      readTargetFeet(ref, out) {
        const point = anchors.get(ref.entityId);
        if (!point || ref.worldId !== worldId) return 'missing';
        [out[0], out[1], out[2]] = point;
        return 'ok';
      },
      readPlayerFeet: scene.readTeleportFeet,
      overlapCapsule(center, out) { return scene.overlapTeleportCapsule(center, worldId, out); },
      raycastDown(from, distance, out) { return scene.readTeleportSupport(from, distance, worldId, out); },
      commitLanding: scene.commitTeleportLanding,
    };
    const session = runtime.read(PlayerTeleportService).bind(host);
    async function request(entityId: string, suffix = '', allowAirborne?: true): Promise<PlayerTeleportReceipt> {
      const pending = session.request({ requestId: 'native-' + entityId + suffix, authorization: {
        ...stamp, target: { worldId, entityId }, origin: 'ui.text', rawText: '现在把我送到明确选择的位置',
        ...(allowAirborne ? { allowAirborne } : {}),
      } });
      runtime.stepTo(runtime.simTick + 1);
      const receipt = await pending;
      receipts.push(receipt);
      return receipt;
    }
    const start = scene.position();
    const blocked = await request('solid-wall');
    const afterBlocked = scene.position();
    const unsupported = await request('unsupported');
    const afterUnsupported = scene.position();
    const landed = await request('open-ground');
    const afterLanded = scene.position();
    const frame = await scene.renderCommitted();
    window.addEventListener('pagehide', () => {
      session.close();
      runtime.dispose();
      scene.close();
    }, { once: true });
    return { start, blocked, afterBlocked, unsupported, afterUnsupported, landed, afterLanded, frame, receipts };
  });
  await page.locator('canvas').screenshot({ path: join(out, 'landed.png') });
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), scope: 'real staged scene and Rapier, isolated trusted target anchors', ...proof, errors }, null, 2) + '\n');
  assert.equal(proof.blocked.reason, 'BLOCKED');
  if (proof.blocked.blockerRef) assert.equal(proof.blocked.blockerRef.entityId, 'house-1');
  assert.deepEqual(proof.start, proof.afterBlocked);
  assert.equal(proof.unsupported.reason, 'NO_SUPPORT');
  assert.deepEqual(proof.start, proof.afterUnsupported);
  assert.equal(proof.landed.status, 'applied');
  assert.equal(proof.landed.supported, true);
  assert.ok(proof.landed.landingErrorMeters! <= 0.01);
  assert.ok(Math.abs(proof.afterLanded.x - 3.7) < 0.01 && Math.abs(proof.afterLanded.z - 1) < 0.01);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
