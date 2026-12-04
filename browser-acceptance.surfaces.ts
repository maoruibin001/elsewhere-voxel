import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { ModelSurfaceContext } from './src/contracts/services/planner.ts';

interface Observation { readonly revision: number; readonly receipt?: {
  readonly type?: string; readonly requestId?: string; readonly modelRoute?: { readonly turnId: string };
}; }
interface ModelRequest { readonly input: string; readonly requestId: string; readonly surface?: ModelSurfaceContext; }
type GameWindow = Window & { elsewhereObservation?: Observation };
const [stageArg, outArg, modelArg] = process.argv.slice(2);
assert.ok(stageArg && outArg && (!modelArg || modelArg === '--model'),
  'Use: node browser-acceptance.surfaces.ts STAGE OUTPUT [--model]');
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
  browser = await chromium.launch({ channel: 'chrome', headless: process.env.EW_ACCEPTANCE_HEADED !== '1' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 890 }, recordVideo: { dir: out } });
  const page = await context.newPage();
  const errors: string[] = [];
  const modelRequests: ModelRequest[] = [];
  let forgePair = false;
  page.on('pageerror', error => errors.push(error.message));
  if (modelArg) await page.route(origin + '/api/model-plan', endpoint => {
    const request = endpoint.request().postDataJSON() as ModelRequest;
    modelRequests.push(request);
    const pairs = request.surface?.pairs ?? [];
    const message = '请明确可用的材质和表面。';
    const edits = pairs.map(({ targetRef, presetRef }, index) => ({ targetRef, presetRef: forgePair && index === 0 ? 'p8' : presetRef }));
    const result = pairs.length ? { kind: 'surface', surface: { edits } } : { kind: 'clarification', message };
    const rawOutput = pairs.length ? { action: 'surface', color: null, message: null, surface: { edits } }
      : { action: 'clarify', color: null, message, surface: null };
    return endpoint.fulfill({ json: { ok: true, requestId: request.requestId, route: {
      kind: 'codex', provider: 'openai', model: 'fixture-surface', threadId: 'fixture-surface-thread',
      turnId: 'fixture-surface-' + modelRequests.length,
    }, result, rawOutput: JSON.stringify(rawOutput) } });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const canvas = page.locator('#world');
  const status = page.locator('#surface-status');
  const panel = page.locator('#surface-panel');
  const roughness = panel.getByLabel('粗糙度');
  const preset = panel.getByLabel('材质预设');
  const preview = panel.getByRole('button', { name: '预览材质', exact: true });
  const input = page.getByLabel('世界指令');
  const send = page.getByRole('button', { name: '发送', exact: true });
  async function observe(revision: number) {
    await page.waitForFunction(expected => (window as GameWindow).elsewhereObservation?.revision === expected, revision);
    return page.evaluate(() => (window as GameWindow).elsewhereObservation!);
  }
  async function shot(name: string) {
    await page.getByRole('heading', { level: 1 }).click();
    await page.evaluate(() => new Promise<void>(done => {
      window.scrollTo(0, 0);
      requestAnimationFrame(() => requestAnimationFrame(() => done()));
    }));
    const png = await canvas.screenshot({ path: join(out, name + '.png') });
    return createHash('sha256').update(png).digest('hex');
  }
  async function chat(text: string) {
    await selectCommandLane(page, 'local');
    await input.fill(text);
    await send.click();
  }
  await observe(0);
  await chat('造一间小屋');
  await observe(1);
  await openSceneSettings(page);
  await panel.locator('summary').click();
  await panel.getByLabel('表面', { exact: true }).selectOption({ label: '小屋 1 · 南墙' });
  await preset.selectOption({ label: '黄铜 v1' });
  const baseline = await shot('01-before');

  await roughness.fill('1.5');
  await openSceneSettings(page);
  await preview.click();
  assert.equal(await roughness.evaluate((input: HTMLInputElement) => input.validity.rangeOverflow), true);
  await observe(1);
  const invalid = await shot('02-invalid-unchanged');
  assert.equal(invalid, baseline);

  await roughness.fill('0.32');
  await openSceneSettings(page);
  await preview.click();
  await status.getByText('材质预览已显示。', { exact: true }).waitFor();
  await observe(1);
  const transient = await shot('03-preview');
  assert.notEqual(transient, baseline);
  await openSceneSettings(page);
  await panel.getByRole('button', { name: '取消材质预览', exact: true }).click();
  await status.getByText('已取消材质预览。', { exact: true }).waitFor();
  await observe(1);
  const cancelled = await shot('04-cancelled');
  assert.equal(cancelled, baseline);

  await openSceneSettings(page);
  await preview.click();
  await status.getByText('材质预览已显示。', { exact: true }).waitFor();
  await openSceneSettings(page);
  await panel.getByRole('button', { name: '应用材质', exact: true }).click();
  await status.getByText('已应用材质。', { exact: true }).waitFor();
  const committed = await observe(2);
  assert.equal(committed.receipt?.type, 'edit-surface');
  const applied = await shot('05-applied');
  assert.equal(applied, transient);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await observe(2);
  const reopened = await shot('06-reopened');
  assert.equal(reopened, applied);
  await chat('撤销刚才的操作');
  const undone = await observe(3);
  assert.equal(undone.receipt?.type, 'undo-surface');
  const restored = await shot('07-undone');
  assert.equal(restored, baseline);
  let modelEvidence;
  if (modelArg) {
    const log = page.getByRole('log');
    await selectCommandLane(page, 'codex');
    async function wish(words: string, feedback: string) {
      await input.fill(words);
      await send.click();
      await log.getByText(feedback, { exact: true }).last().waitFor();
    }
    await wish('把南墙改成未知青铜，地面用石灰石', '请明确可用的材质和表面。');
    await observe(3);
    assert.deepEqual(modelRequests[0]?.surface, { pairs: [] });
    const unresolved = await shot('08-model-unresolved');
    assert.equal(unresolved, baseline);

    const words = '把南墙改成青铜，粗糙度0.27，地面用石灰石';
    forgePair = true;
    await wish(words, '未能取得真实模型规划。');
    const refused = await shot('09-model-refused');
    assert.equal(refused, baseline);
    await observe(3);

    forgePair = false;
    await wish(words, '材质预览已显示。请在材质菜单应用或取消。');
    const proposed = await shot('10-model-preview');
    assert.notEqual(proposed, baseline);
    await observe(3);
    const expected = { pairs: [
      { targetRef: 's1', presetRef: 'p1', targetLabel: '小屋 1 · 南墙', presetLabel: '青铜' },
      { targetRef: 's2', presetRef: 'p2', targetLabel: '地面', presetLabel: '石灰石' },
    ] };
    assert.deepEqual(modelRequests[1]?.surface, expected);
    assert.deepEqual(modelRequests[2]?.surface, expected);
    assert.equal(modelRequests[2]?.input, words);
    await openSceneSettings(page);
    await panel.getByRole('button', { name: '应用材质', exact: true }).click();
    await status.getByText('已应用材质。', { exact: true }).waitFor();
    const committedModel = await observe(4);
    assert.equal(committedModel.receipt?.requestId, modelRequests[2]?.requestId);
    assert.equal(committedModel.receipt?.modelRoute?.turnId, 'fixture-surface-3');
    const appliedModel = await shot('11-model-applied');
    assert.equal(appliedModel, proposed);
    modelEvidence = { requests: modelRequests, receipt: committedModel.receipt, unresolved, refused, proposed, applied: appliedModel };
  }
  await context.close();
  await page.video()?.saveAs(join(out, 'journey.webm'));
  await page.video()?.delete();
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), scope: 'ordinary material menu in the native game, local setup and undo', realModelCalls: 0,
    target: '小屋 1 · 南墙', preset: '黄铜 v1', roughness: 0.32, committed: committed.receipt, undone: undone.receipt,
    pngSha256: { baseline, invalid, transient, cancelled, applied, reopened, restored },
    ...(modelEvidence && { modelFixture: modelEvidence }), errors,
  }, null, 2) + '\n');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
