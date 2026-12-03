import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

interface Observation { readonly revision: number; readonly receipt?: { readonly type?: string }; }
type GameWindow = Window & { elsewhereObservation?: Observation };
const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.surfaces.ts STAGE OUTPUT');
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
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const canvas = page.locator('#world');
  const status = page.locator('#surface-status');
  const panel = page.locator('#surface-panel');
  const roughness = panel.getByLabel('粗糙度');
  const preset = panel.getByLabel('材质预设');
  const preview = panel.getByRole('button', { name: '预览材质', exact: true });
  const route = page.getByLabel('指令处理');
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
    await route.selectOption('local');
    await input.fill(text);
    await send.click();
  }
  await observe(0);
  await chat('造一间小屋');
  await observe(1);
  await panel.locator('summary').click();
  await panel.getByLabel('表面', { exact: true }).selectOption({ label: '小屋 1 · 南墙' });
  await preset.selectOption({ label: '黄铜 v1' });
  const baseline = await shot('01-before');

  await roughness.fill('1.5');
  await preview.click();
  assert.equal(await roughness.evaluate((input: HTMLInputElement) => input.validity.rangeOverflow), true);
  await observe(1);
  const invalid = await shot('02-invalid-unchanged');
  assert.equal(invalid, baseline);

  await roughness.fill('0.32');
  await preview.click();
  await status.getByText('材质预览已显示。', { exact: true }).waitFor();
  await observe(1);
  const transient = await shot('03-preview');
  assert.notEqual(transient, baseline);
  await panel.getByRole('button', { name: '取消材质预览', exact: true }).click();
  await status.getByText('已取消材质预览。', { exact: true }).waitFor();
  await observe(1);
  const cancelled = await shot('04-cancelled');
  assert.equal(cancelled, baseline);

  await preview.click();
  await status.getByText('材质预览已显示。', { exact: true }).waitFor();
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
  await context.close();
  await page.video()?.saveAs(join(out, 'journey.webm'));
  await page.video()?.delete();
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), scope: 'ordinary material menu in the native game, local setup and undo', realModelCalls: 0,
    target: '小屋 1 · 南墙', preset: '黄铜 v1', roughness: 0.32, committed: committed.receipt, undone: undone.receipt,
    pngSha256: { baseline, invalid, transient, cancelled, applied, reopened, restored }, errors,
  }, null, 2) + '\n');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
