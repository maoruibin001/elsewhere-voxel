import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { FireWeatherArchive, FireWeatherReadback } from './src/contracts/services/fire-weather.ts';
import type { FireWeatherRenderBinding, FireWeatherRenderFrame } from './src/contracts/services/fire-weather-render.ts';

type GameWindow = Window & { elsewhereObservation?: { revision: number }; elsewhereFireWeatherView?: () => FireWeatherReadback | null;
  elsewhereFireWeatherRestore?: () => FireWeatherArchive | undefined;
  elsewhereFireWeatherRender?: () => { frame: FireWeatherRenderFrame; bindings: FireWeatherRenderBinding[] } | undefined };
const [stageArg, outArg, checkpointArg] = process.argv.slice(2);
assert.ok(stageArg && outArg && (!checkpointArg || checkpointArg === '--checkpoint'),
  'Use: node browser-acceptance.fire-weather.ts STAGE OUTPUT [--checkpoint]');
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
  const lastRestore = () => page.evaluate(() => (window as GameWindow).elsewhereFireWeatherRestore?.());
  async function observe(revision: number) {
    await page.waitForFunction(expected => {
      const game = window as GameWindow;
      return game.elsewhereObservation?.revision === expected && game.elsewhereFireWeatherView?.()?.worldRevision === expected;
    }, revision);
    return state();
  }
  async function observeVisual(revision: number) {
    await page.waitForFunction(expected => {
      const game = window as GameWindow;
      const native = game.elsewhereFireWeatherRender?.();
      const field = game.elsewhereFireWeatherView?.();
      return native?.frame.worldRevision === expected && field?.worldRevision === expected && native.frame.simTick === field.simTick;
    }, revision);
    return page.evaluate(() => (window as GameWindow).elsewhereFireWeatherRender!()!);
  }
  await openSceneSettings(page);
  await panel.locator('summary').click();
  await panel.getByRole('button', { name: '在脚下点火', exact: true }).click();
  await status.getByText('已在脚下点火。', { exact: true }).waitFor();
  const dry = await observe(1);
  assert.equal(dry.sources.length, 1);
  assert.ok(dry.sources[0]!.burningCells > 0);
  assert.equal(dry.sources[0]!.waterCoveredCells, 0);
  const dryVisual = checkpointArg ? await observeVisual(1) : undefined;
  if (dryVisual) assert.deepEqual(dryVisual.bindings.map(binding => binding.semanticClass), ['environment/fire']);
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
  const rainVisual = checkpointArg ? await observeVisual(2) : undefined;
  if (rainVisual) {
    assert.equal(rainVisual.frame.burningCells, 0);
    assert.ok(rainVisual.frame.rainDrops > 0);
    assert.deepEqual(rainVisual.bindings.map(binding => binding.semanticClass), ['environment/rain']);
  }
  await page.screenshot({ path: join(out, '02-rain-and-wind.png') });

  await panel.getByRole('button', { name: '停雨', exact: true }).click();
  await status.getByText('已停雨。', { exact: true }).waitFor();
  const stopped = await observe(3);
  assert.deepEqual(stopped.weather, { rainRate: 0, windSpeedMetersPerSecond: 12, windYawDegrees: 180 });
  assert.ok(stopped.sources[0]!.burningCells > 0);
  assert.ok(stopped.sources[0]!.ageTicks >= rainy.sources[0]!.ageTicks);
  const stoppedVisual = checkpointArg ? await observeVisual(3) : undefined;
  if (stoppedVisual) {
    assert.equal(stoppedVisual.frame.rainDrops, 0);
    assert.ok(stoppedVisual.frame.burningCells > 0);
    assert.deepEqual(stoppedVisual.bindings.map(binding => binding.semanticClass), ['environment/fire']);
  }
  await panel.getByRole('button', { name: '停雨', exact: true }).click();
  await status.getByText('天气已是该设置。', { exact: true }).waitFor();
  await observe(3);

  const checkpointName = '干地火源';
  const checkpointPanel = page.locator('#checkpoint-panel');
  let activeReopen, checkpointRestore, checkpointUndo;
  if (checkpointArg) {
    await openSceneSettings(page);
    await checkpointPanel.locator('summary').click();
    await checkpointPanel.getByLabel('检查点名称', { exact: true }).fill(checkpointName);
    await checkpointPanel.getByRole('button', { name: '保存检查点', exact: true }).click();
    await checkpointPanel.getByText('已保存检查点「' + checkpointName + '」。', { exact: true }).waitFor();
    await page.reload({ waitUntil: 'domcontentloaded' });
    const current = await observe(3);
    const archived = await lastRestore();
    assert.equal(archived?.worldRevision, 3);
    assert.equal(archived.ages[0]?.id, dry.sources[0]?.id);
    assert.ok(archived.ages[0]!.ageTicks >= stopped.sources[0]!.ageTicks);
    assert.equal(current.sources[0]!.ageTicks, archived.ages[0]!.ageTicks + current.simTick - archived.localTick);
    activeReopen = { current, archived };
  }

  await page.getByLabel('世界指令').fill('在我这里引一处水源');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.getByRole('log').getByText('已在发令的位置引水。', { exact: true }).waitFor();
  await observe(4);
  await page.waitForFunction(() => ((window as GameWindow).elsewhereFireWeatherView?.()?.sources[0]?.waterCoveredCells ?? 0) > 0);
  const waterContact = await state();
  assert.equal(waterContact.sources[0]!.id, dry.sources[0]!.id);
  assert.ok(waterContact.sources[0]!.waterCoveredCells > 0);
  await page.screenshot({ path: join(out, '03-water-contact.png') });

  if (checkpointArg) {
    await openSceneSettings(page);
    await checkpointPanel.locator('summary').click();
    await checkpointPanel.getByLabel('恢复目标', { exact: true }).selectOption(checkpointName);
    await checkpointPanel.getByRole('button', { name: '恢复检查点', exact: true }).click();
    await checkpointPanel.getByText('已恢复检查点「' + checkpointName + '」。', { exact: true }).waitFor();
    const active = await observe(5);
    const archived = await lastRestore();
    assert.deepEqual(archived, { ...activeReopen?.archived, worldRevision: 5 });
    assert.equal(active.sources[0]?.waterCoveredCells, 0);
    checkpointRestore = { active, archived };

    await selectCommandLane(page, 'local');
    await page.getByLabel('世界指令').fill('撤销刚才的操作');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await page.getByRole('log').getByText('已撤销检查点恢复。', { exact: true }).waitFor();
    const undo = await observe(6);
    const restored = await lastRestore();
    assert.equal(restored?.worldRevision, 6);
    assert.equal(restored.ages[0]?.id, dry.sources[0]?.id);
    assert.ok(restored.ages[0]!.ageTicks >= waterContact.sources[0]!.ageTicks);
    assert.ok(undo.sources[0]!.waterCoveredCells > 0);
    checkpointUndo = { undo, restored };
    await page.screenshot({ path: join(out, '04-solver-checkpoint-undo.png') });
    await openSceneSettings(page);
    await panel.locator('summary').click();
  }

  await openSceneSettings(page);
  await panel.getByRole('button', { name: '移除火源', exact: true }).click();
  await status.getByText('已移除火源。', { exact: true }).waitFor();
  const finalRevision = checkpointArg ? 7 : 5;
  const removed = await observe(finalRevision);
  assert.deepEqual(removed.sources, []);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reopened = await observe(finalRevision);
  assert.deepEqual(reopened.weather, removed.weather);
  assert.deepEqual(reopened.sources, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), scope: 'ordinary author controls and native fixed solver with one local water reply fixture',
    realModelCalls: 0, requests, dry, rainy, stopped, ...(activeReopen && { activeReopen }), waterContact,
    ...(checkpointRestore && { checkpointRestore, checkpointUndo, nativeVisuals: { dryVisual, rainVisual, stoppedVisual } }), removed, reopened, errors,
  }, null, 2) + '\n');
  assert.equal(requests.length, 1);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
