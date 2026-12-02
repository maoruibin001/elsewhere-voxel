import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

interface WorldObservation { readonly revision: number; readonly frame: { readonly frameId: number }; readonly engineSha: string }
type GameWindow = Window & { elsewhereObservation?: WorldObservation };
const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.environment.ts STAGE OUTPUT');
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
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 960 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${Number(port)}`, { waitUntil: 'domcontentloaded' });
  const world = page.locator('#world');
  const environment = page.locator('#environment-panel');
  const preset = environment.getByLabel('预设', { exact: true });
  const name = environment.getByLabel('预设名称');
  const save = environment.getByRole('button', { name: '保存为预设', exact: true });
  const drawReady = () => environment.getByText('环境预览已显示。', { exact: true }).waitFor();
  const observe = () => page.evaluate(() => (window as GameWindow).elsewhereObservation!);
  async function revision(expected: number) {
    await page.waitForFunction(value => (window as GameWindow).elsewhereObservation?.revision === value, expected);
    return observe();
  }
  async function view(filename: string) {
    return createHash('sha256').update(await world.screenshot({ path: join(out, filename) })).digest('hex');
  }
  await revision(0);
  await environment.getByText('环境', { exact: true }).click();
  await preset.focus();
  const initial = await view('01-default.png');
  await preset.selectOption({ label: '黄昏' });
  await drawReady();
  const preview = await observe();
  assert.equal(preview.revision, 0);
  const sunset = await view('02-sunset-preview.png');
  assert.notEqual(sunset, initial);

  const fogHeight = environment.getByLabel('雾参考高度（m）');
  await fogHeight.fill('1001');
  await fogHeight.press('Tab');
  await environment.getByText('环境参数无效或超出可渲染范围。', { exact: true }).waitFor();
  assert.equal((await observe()).revision, 0);
  await environment.getByRole('button', { name: '取消预览', exact: true }).click();
  await environment.getByText('已取消环境预览。', { exact: true }).waitFor();
  assert.equal((await observe()).revision, 0);
  const reverted = await view('03-cancelled.png');
  assert.equal(reverted, initial);

  await preset.selectOption({ label: '黄昏' });
  await drawReady();
  const exposure = environment.getByLabel('曝光（EV）');
  const beforeExposure = Number(await exposure.inputValue());
  await exposure.press('ArrowRight');
  await drawReady();
  const chosenExposure = Number(await exposure.inputValue());
  assert.ok(chosenExposure > beforeExposure);
  await name.fill('门前黄昏');
  await save.click();
  await environment.getByText('已保存环境预设「门前黄昏」。', { exact: true }).waitFor();
  const saved = await revision(1);
  const stored = await view('04-saved.png');
  assert.notEqual(stored, initial);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reopened = await revision(1);
  await environment.getByText('环境', { exact: true }).click();
  await preset.focus();
  assert.equal(Number(await exposure.inputValue()), chosenExposure);
  const reopenedPng = await view('05-reopened.png');
  assert.equal(reopenedPng, stored);

  await preset.selectOption({ label: '夜晚' });
  await drawReady();
  const night = await view('06-night-preview.png');
  assert.notEqual(night, stored);
  await preset.selectOption({ label: '门前黄昏' });
  await drawReady();
  assert.equal(await view('07-recalled-preset.png'), stored);
  await preset.selectOption({ label: '夜晚' });
  await drawReady();
  await environment.getByRole('button', { name: '应用环境', exact: true }).click();
  await environment.getByText('已应用环境。', { exact: true }).waitFor();
  const applied = await revision(2);
  await page.getByLabel('指令处理').selectOption('local');
  await page.getByLabel('世界指令').fill('撤销刚才的操作');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.getByRole('log').getByText('已撤销刚才的环境修改。', { exact: true }).waitFor();
  const undone = await revision(3);
  await preset.focus();
  const undoPng = await view('08-undo-environment.png');
  assert.equal(undoPng, stored);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(out, '09-environment-panel.png') });
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), preview, saved, reopened, applied, undone, rawPngSha256: { initial, sunset, reverted, stored, reopenedPng, night, undoPng },
    beforeExposure, chosenExposure, errors,
  }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
