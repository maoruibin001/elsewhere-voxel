import { selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { ModelEditContext, ModelStructureEdit } from './src/contracts/services/planner.ts';

interface Observation {
  readonly revision: number;
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly structures: readonly string[];
  readonly inputTick: number;
  readonly receipt: { readonly type: string; readonly structureId?: string } | null;
}

type GameWindow = Window & { elsewhereObservation?: Observation };
type PlanRequest = {
  requestId: string; input: string; accepts: string; editContext?: ModelEditContext; query?: 'allow' | 'only'; water?: unknown;
};

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.structure-edit.ts STAGE OUTPUT');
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
  const origin = `http://127.0.0.1:${Number(port)}`;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const errors: string[] = [];
  const requests: PlanRequest[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(origin + '/api/model-plan', async route => {
    const request = route.request().postDataJSON() as PlanRequest;
    requests.push(request);
    const { requestId, input, editContext } = request;
    const neutralCapabilities = {
      ...(request.query === 'allow' && { query: null }), ...(request.water ? { water: null } : {}),
    };
    const model = { kind: 'codex', provider: 'openai', model: 'local-acceptance-fixture', threadId: 'fixture-thread',
      turnId: 'fixture-turn-' + requests.length };
    if (!editContext) {
      assert.equal(request.accepts, 'structure-v1');
      const bounds = { min: [-8, 0, 14], max: [8, 8, 16] };
      const structure = { plan: { planId: 'editable-wall', bounds, modules: [{ moduleId: 'wall', bounds, dependsOn: [] }] },
        modules: [{ moduleId: 'wall', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } }] };
      await route.fulfill({ json: { ok: true, requestId, route: model, result: { kind: 'structure', ...structure },
        rawOutput: JSON.stringify({ action: 'structure', color: null, message: null, structure, ...neutralCapabilities }) } });
      return;
    }
    assert.equal(request.accepts, 'structure-edit-v1');
    const objectRef = editContext.objects[0].ref;
    const anchorRef = editContext.anchors.find(anchor => anchor.label.includes('入口'))!.ref;
    const edit: ModelStructureEdit = input.includes('删除') ? { operation: 'delete', objectRef }
      : { operation: 'pose', objectRef, quarterTurns: 1, destination: { kind: 'view-relative',
        anchorRef: input.includes('不存在') ? 'unknown-anchor' : anchorRef, side: 'right', offsetMeters: 3.5 } };
    await route.fulfill({ json: { ok: true, requestId, route: model, result: { kind: 'edit', edit },
      rawOutput: JSON.stringify({ action: 'edit', color: null, message: null, structure: null, edit, ...neutralCapabilities }) } });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const field = page.getByLabel('世界指令');
  const log = page.getByRole('log');
  const canvas = page.locator('#world');
  const observe = () => page.evaluate(() => (window as GameWindow).elsewhereObservation!);
  async function revision(expected: number) {
    await page.waitForFunction(value => (window as GameWindow).elsewhereObservation?.revision === value, expected);
    return observe();
  }
  async function submit(input: string) {
    await field.fill(input);
    await page.getByRole('button', { name: '发送', exact: true }).click();
  }
  async function walk(ticks: number, key = 'KeyW') {
    await canvas.focus();
    const initial = await observe();
    await page.keyboard.down(key);
    try {
      await page.waitForFunction(limit => ((window as GameWindow).elsewhereObservation?.inputTick ?? 0) >= limit,
        initial.inputTick + ticks);
    } finally {
      await page.keyboard.up(key);
    }
    return observe();
  }
  await revision(0);
  await selectCommandLane(page, 'local');
  await submit('造一间小屋');
  await revision(1);
  await selectCommandLane(page, 'codex');
  await submit('在近处建一道石墙');
  await page.getByText('施工范围已显示。', { exact: true }).waitFor();
  await page.getByRole('button', { name: '跳过演出', exact: true }).click();
  const created = await revision(2);
  const [structureId] = created.structures;
  assert.ok(structureId);
  const blocked = await walk(65);
  assert.ok(blocked.player.z > 4.0 && blocked.player.z < 5.2);
  await page.screenshot({ path: join(out, '01-before-move.png') });

  await submit('把这道石墙搬到不存在的入口右边并转 90 度');
  await log.locator('p[data-kind="error"]').last().waitFor();
  const missingAnchor = await observe();
  assert.equal(missingAnchor.revision, 2);
  assert.deepEqual(missingAnchor.structures, [structureId]);
  await submit('把这道石墙搬到小屋入口右边并转 90 度');
  const moved = await revision(3);
  assert.deepEqual(moved.structures, [structureId]);
  assert.equal(moved.receipt?.type, 'edit-structure-pose');
  assert.equal(moved.receipt?.structureId, structureId);
  const clear = await walk(16);
  assert.ok(clear.player.z < blocked.player.z - 0.45, 'The old collider still blocks the original route');
  const contact = await walk(165, 'KeyD');
  const contactHeld = await walk(22, 'KeyD');
  assert.ok(contact.player.x > 6.8 && contact.player.x < 7.8, 'The rotated collider was not found at the new position');
  assert.ok(Math.abs(contactHeld.player.x - contact.player.x) < 0.08, 'The rotated collider does not block the player');
  await page.screenshot({ path: join(out, '02-after-move.png') });

  const confirmation = page.getByRole('dialog', { name: '删除结构' });
  await submit('删除这道石墙');
  await confirmation.waitFor();
  assert.equal((await observe()).revision, 3);
  await confirmation.getByRole('button', { name: '取消删除' }).click();
  await log.getByText('已取消删除。', { exact: true }).waitFor();
  assert.deepEqual((await observe()).structures, [structureId]);
  await submit('删除这道石墙');
  await confirmation.getByRole('button', { name: '确认删除' }).click();
  const deleted = await revision(4);
  assert.deepEqual(deleted.structures, []);
  assert.equal(deleted.receipt?.type, 'delete-structure');
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.deepEqual((await revision(4)).structures, []);
  await selectCommandLane(page, 'local');
  await submit('撤销刚才的操作');
  const restored = await revision(5);
  assert.deepEqual(restored.structures, [structureId]);
  assert.equal(restored.receipt?.type, 'undo-structure-edit');
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.deepEqual((await revision(5)).structures, [structureId]);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(out, '03-restored-and-reopened.png') });
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(),
    scope: 'ordinary UI, real Chrome WebGPU and Rapier, durable store, local planning fixture', realModelCalls: 0,
    created, blocked, missingAnchor, moved, clear, contact, contactHeld, deleted, restored, requests, errors,
  }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
