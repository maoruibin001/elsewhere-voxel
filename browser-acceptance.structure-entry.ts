import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';

interface Observation {
  readonly revision: number;
  readonly structures: readonly string[];
  readonly structureSurfaces: number;
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly inputTick: number;
  readonly frame?: { readonly frameId: number };
  readonly receipt?: { readonly type: string; readonly requestId: string; readonly structureId?: string };
}

function fixtureWall(z: number) {
  const bounds = { min: [-8, 0, z], max: [8, 8, z + 1] };
  return {
    plan: { planId: 'stone-wall', bounds, modules: [{ moduleId: 'wall', bounds, dependsOn: [] }] },
    modules: [{ moduleId: 'wall', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } }],
  };
}

function observe(page: Page) {
  return page.evaluate(() => (window as unknown as { elsewhereObservation: Observation }).elsewhereObservation);
}

async function waitRevision(page: Page, revision: number) {
  await page.waitForFunction(expected => (window as unknown as { elsewhereObservation?: Observation })
    .elsewhereObservation?.revision === expected, revision, { timeout: 20_000 });
  return observe(page);
}

async function walkForward(page: Page, ticks: number) {
  await page.locator('#world').focus();
  const start = (await observe(page)).inputTick;
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(target => (window as unknown as { elsewhereObservation: Observation })
      .elsewhereObservation.inputTick >= target, start + ticks, { timeout: 10_000 });
  } finally {
    await page.keyboard.up('KeyW');
  }
  return observe(page);
}

const [stageArg, outputArg] = process.argv.slice(2);
assert.ok(stageArg && outputArg, 'Use: node browser-acceptance.structure-entry.ts STAGE OUTPUT');
const stage = resolve(stageArg), out = resolve(outputArg);
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(identity.trackedClean, true);
await mkdir(out, { recursive: true });

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const pageErrors: string[] = [];
  const requests: { requestId: string; input: string; accepts: string }[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route(origin + '/api/model-plan', async route => {
    const request = route.request().postDataJSON();
    requests.push(request);
    const routeIdentity = { kind: 'codex', provider: 'openai', model: 'local-acceptance-fixture',
      threadId: 'fixture-thread', turnId: 'fixture-turn-' + requests.length };
    const structure = fixtureWall(request.input.includes('不可放置') ? 26 : 0);
    const result = { kind: 'structure', ...structure };
    const rawOutput = JSON.stringify({ action: 'structure', color: null, message: null, structure });
    await route.fulfill({ json: { ok: true, requestId: request.requestId, route: routeIdentity, result, rawOutput } });
  });

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const field = page.getByRole('textbox', { name: '世界指令' });
  const send = page.getByRole('button', { name: '发送', exact: true });
  const lane = page.getByLabel('指令处理');
  const log = page.getByRole('log');
  async function submit(input: string) {
    await field.fill(input);
    await send.click();
  }
  const blank = await waitRevision(page, 0);
  await page.getByText('世界检查点', { exact: true }).click();
  await page.getByLabel('检查点名称').fill('空地');
  await page.getByRole('button', { name: '保存检查点', exact: true }).click();
  await page.getByText('已保存检查点「空地」。', { exact: true }).waitFor();
  await lane.selectOption('codex');
  await submit('测试不可放置的位置');
  await log.locator('[data-kind="error"]').last().waitFor({ timeout: 10_000 });
  const refused = await observe(page);
  const refusalMessage = await log.locator('[data-kind="error"]').last().innerText();
  assert.equal(refused.revision, 0);
  assert.equal(refused.structureSurfaces, 0);
  assert.match(refusalMessage, /玩家|角色/);
  await submit('在前方建一堵石墙');
  const built = await waitRevision(page, 1);
  assert.deepEqual(built.structures, ['structure-1']);
  assert.equal(built.structureSurfaces, 2);
  assert.equal(built.receipt?.requestId, requests[1]?.requestId);
  assert.equal(built.receipt?.structureId, 'structure-1');
  await page.screenshot({ path: join(out, '01-built.png') });

  await page.reload({ waitUntil: 'domcontentloaded' });
  const reopened = await waitRevision(page, 1);
  assert.deepEqual(reopened.structures, built.structures);
  assert.equal(reopened.structureSurfaces, 2);
  const blocked = await walkForward(page, 150);
  assert.ok(blocked.player.z > 0.35 && blocked.player.z < 0.85, JSON.stringify(blocked.player));
  await page.screenshot({ path: join(out, '02-blocked-after-reopen.png') });

  await page.getByText('世界检查点', { exact: true }).click();
  await page.getByLabel('恢复目标').selectOption('空地');
  await page.getByRole('button', { name: '恢复检查点', exact: true }).click();
  const cleared = await waitRevision(page, 2);
  assert.equal(cleared.structureSurfaces, 0);
  assert.deepEqual(cleared.structures, []);
  const unobstructed = await walkForward(page, 32);
  assert.ok(unobstructed.player.z < -0.9, JSON.stringify(unobstructed.player));
  await submit('撤销刚才的操作');
  const restoreUndone = await waitRevision(page, 3);
  assert.deepEqual(restoreUndone.structures, ['structure-1']);
  assert.equal(restoreUndone.structureSurfaces, 2);
  await submit('撤销刚才的操作');
  const buildUndone = await waitRevision(page, 4);
  assert.deepEqual(buildUndone.structures, []);
  assert.equal(buildUndone.structureSurfaces, 0);
  assert.equal(buildUndone.receipt?.type, 'undo-structure');
  await page.screenshot({ path: join(out, '03-undone.png') });
  assert.equal(requests.length, 2);
  assert.ok(requests.every(request => request.requestId && request.accepts === 'structure-v1'));
  assert.deepEqual(pageErrors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'fixture HTTP proposals through ordinary player UI; real WebGPU, Rapier and IndexedDB; zero actual model calls',
    candidate: identity.gameSha, sdkSha256: identity.sdkDigest, chrome: browser.version(), requests, refusalMessage,
    blank, refused, built, reopened, blocked, cleared, unobstructed, restoreUndone, buildUndone, pageErrors,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ out, candidate: identity.gameSha, built: built.structures, blocked: blocked.player.z,
    unobstructed: unobstructed.player.z, finalRevision: buildUndone.revision }));
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
