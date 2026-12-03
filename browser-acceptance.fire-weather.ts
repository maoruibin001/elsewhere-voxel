import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { FireWeatherReadback } from './src/contracts/services/fire-weather.ts';

type GameWindow = Window & { elsewhereObservation?: { revision: number }; elsewhereFireWeatherView?: () => FireWeatherReadback | null };
const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.fire-weather.ts STAGE OUTPUT');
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const errors: string[] = [];
  const requests: { requestId: string; input: string; accepts?: string; query?: string; water?: unknown }[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(origin + '/api/model-plan', route => {
    const request = route.request().postDataJSON() as typeof requests[number];
    requests.push(request);
    assert.equal(request.input, '在我这里引一处水源');
    assert.ok(request.water);
    return route.fulfill({ json: { ok: true, requestId: request.requestId, route: {
      kind: 'codex', provider: 'openai', model: 'fixture-water-contact', threadId: 'fixture-thread', turnId: 'fixture-wet-fire',
    }, result: { kind: 'water', water: { kind: 'place-here', depthMeters: 0.50 } }, rawOutput: JSON.stringify({
      action: 'water', color: null, message: null, ...(request.accepts && { structure: null }),
      ...(request.accepts === 'structure-edit-v1' && { edit: null }), ...(request.query === 'allow' && { query: null }),
      water: { kind: 'place-here', depthMeters: 0.50, inletMetersPerSecond: null },
    }) } });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const panel = page.locator('#fire-weather-panel');
  const status = page.locator('#fire-weather-status');
  const state = () => page.evaluate(() => (window as GameWindow).elsewhereFireWeatherView!()!);
  async function observe(revision: number) {
    await page.waitForFunction(expected => {
      const game = window as GameWindow;
      return game.elsewhereObservation?.revision === expected && game.elsewhereFireWeatherView?.()?.worldRevision === expected;
    }, revision);
    return state();
  }
  await panel.locator('summary').click();
  await panel.getByRole('button', { name: '在脚下点火', exact: true }).click();
  await status.getByText('已在脚下点火。', { exact: true }).waitFor();
  const dry = await observe(1);
  assert.equal(dry.sources.length, 1);
  assert.ok(dry.sources[0]!.burningCells > 0);
  assert.equal(dry.sources[0]!.waterCoveredCells, 0);
  await page.screenshot({ path: join(out, '01-source-controls.png') });

  await panel.getByLabel('降雨强度').fill('0.8');
  await panel.getByLabel('风速（m/s）').fill('12');
  await panel.getByLabel('风向（°）').fill('180');
  await panel.getByRole('button', { name: '应用雨风', exact: true }).click();
  await status.getByText('已应用雨风。', { exact: true }).waitFor();
  const rainy = await observe(2);
  assert.deepEqual(rainy.weather, { rainRate: 0.8, windSpeedMetersPerSecond: 12, windYawDegrees: 180 });
  assert.equal(rainy.sources[0]!.burningCells, 0);
  assert.ok(rainy.sources[0]!.ageTicks > dry.sources[0]!.ageTicks);
  await page.screenshot({ path: join(out, '02-rain-and-wind.png') });

  await panel.getByRole('button', { name: '停雨', exact: true }).click();
  await status.getByText('已停雨。', { exact: true }).waitFor();
  const stopped = await observe(3);
  assert.deepEqual(stopped.weather, { rainRate: 0, windSpeedMetersPerSecond: 12, windYawDegrees: 180 });
  assert.ok(stopped.sources[0]!.burningCells > 0);
  assert.ok(stopped.sources[0]!.ageTicks >= rainy.sources[0]!.ageTicks);
  await panel.getByRole('button', { name: '停雨', exact: true }).click();
  await status.getByText('天气已是该设置。', { exact: true }).waitFor();
  await observe(3);

  await page.getByLabel('世界指令').fill('在我这里引一处水源');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.getByRole('log').getByText('已在发令的位置引水。', { exact: true }).waitFor();
  await observe(4);
  await page.waitForFunction(() => ((window as GameWindow).elsewhereFireWeatherView?.()?.sources[0]?.waterCoveredCells ?? 0) > 0);
  const waterContact = await state();
  assert.equal(waterContact.sources[0]!.id, dry.sources[0]!.id);
  assert.ok(waterContact.sources[0]!.waterCoveredCells > 0);
  await page.screenshot({ path: join(out, '03-water-contact.png') });

  await panel.getByRole('button', { name: '移除火源', exact: true }).click();
  await status.getByText('已移除火源。', { exact: true }).waitFor();
  const removed = await observe(5);
  assert.deepEqual(removed.sources, []);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reopened = await observe(5);
  assert.deepEqual(reopened.weather, removed.weather);
  assert.deepEqual(reopened.sources, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), scope: 'ordinary author controls and native fixed solver with one local water reply fixture',
    realModelCalls: 0, requests, dry, rainy, stopped, waterContact, removed, reopened, errors,
  }, null, 2) + '\n');
  assert.equal(requests.length, 1);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
