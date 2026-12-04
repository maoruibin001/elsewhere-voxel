import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const [stageArg, evidencePath] = process.argv.slice(2);
assert.ok(stageArg && evidencePath, 'Use: node browser-acceptance.scene-settings.mjs STAGE EVIDENCE_JSON');
const stage = resolve(stageArg);
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
const { createStageServer } = await import(pathToFileURL(join(stage, 'serve.mjs')).href);
const server = await createStageServer(stage);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(12_000);
  const errors = [];
  let planRequests = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/model-plan**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/model-plan/status') {
      const model = 'gpt-6.2-sol';
      return route.fulfill({ json: url.searchParams.has('models')
        ? { ok: true, defaultModel: model, defaultReasoningEffort: 'medium', defaultServiceTier: 'priority',
          models: [{ model, label: 'GPT-6.2-Sol', supportsImages: true, supportsFast: true,
            supportedReasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'medium' }] }
        : { configured: true, provider: 'openai', model } });
    }
    planRequests++;
    await route.abort();
  });
  await page.goto('http://127.0.0.1:' + server.address().port, { waitUntil: 'domcontentloaded' });
  const canvas = page.locator('#world');
  const chat = page.locator('[data-chat-panel]');
  const chatToggle = chat.locator(':scope > summary');
  const field = page.getByRole('textbox', { name: '世界指令' });
  const modelMenu = page.locator('#model-quick-settings > summary');
  const toggle = page.getByRole('button', { name: '场景设置', exact: true });
  const settings = page.getByRole('region', { name: '场景设置', exact: true, includeHidden: true });
  const settingsElement = page.locator('#scene-settings');
  const inspect = () => page.evaluate(() => window.elsewhereObservation);
  await page.waitForFunction(() => !document.getElementById('send')?.disabled);
  assert.equal((await inspect()).revision, 0);
  assert.equal(await settingsElement.isVisible(), false);
  assert.ok((await chatToggle.boundingBox()).width >= 40);
  assert.equal(await chatToggle.isVisible(), true);
  assert.equal(await page.getByRole('log').count(), 1);
  assert.equal(await page.getByRole('heading', { name: 'MIMI', exact: true }).isVisible(), true);
  assert.equal(await canvas.evaluate(element => document.activeElement === element), true);
  assert.equal(await page.getByText('高级模型设置', { exact: true }).isVisible(), false);
  assert.equal(await page.getByText('战术竞技场', { exact: false }).first().isVisible(), false);
  const initialCanvas = await canvas.boundingBox();
  await chatToggle.click();
  assert.equal(await field.isVisible(), false);
  await chatToggle.click();
  assert.equal(await field.isVisible(), true);
  assert.deepEqual(await canvas.boundingBox(), initialCanvas);

  await toggle.focus();
  await toggle.press('Enter');
  await settingsElement.waitFor({ state: 'visible' });
  assert.equal(await settings.isVisible(), true);
  assert.equal(await settings.getByText('高级模型设置', { exact: true }).isVisible(), true);
  assert.equal(await settings.getByText('场景与存档槽', { exact: true }).isVisible(), true);
  assert.equal(await settings.getByText('打开网页伙伴', { exact: true }).isVisible(), true);
  assert.equal(await settings.getByText('创作帮助', { exact: true }).isVisible(), true);
  assert.deepEqual(await canvas.boundingBox(), initialCanvas);
  await page.keyboard.press('Tab');
  assert.equal(await settingsElement.evaluate(element => element.contains(document.activeElement)), true);
  await page.keyboard.press('Escape');
  await settingsElement.waitFor({ state: 'hidden' });
  assert.equal(await toggle.evaluate(element => document.activeElement === element), true);

  await toggle.click();
  await settings.getByText('高级模型设置', { exact: true }).click();
  assert.equal(await settings.getByLabel('指令处理').inputValue(), 'codex');
  await canvas.click({ position: { x: 100, y: 80 } });
  await settingsElement.waitFor({ state: 'hidden' });
  assert.equal(await canvas.evaluate(element => document.activeElement === element), true);
  const before = (await inspect()).player;
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(origin => {
      const player = window.elsewhereObservation?.player;
      return player && Math.hypot(player.x - origin.x, player.z - origin.z) > 0.15;
    }, before);
  } finally {
    await page.keyboard.up('KeyW');
  }

  await page.getByRole('log').evaluate(log => {
    for (let i = 0; i < 45; i++) {
      const row = document.createElement('p');
      row.textContent = '一条用于检验窄屏和长记录的消息'.repeat(16) + 'LongIdentifier'.repeat(12);
      log.append(row);
    }
  });
  const touch = await browser.newPage({ viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true });
  await touch.route('**/api/model-plan**', route => route.abort());
  await touch.goto('http://127.0.0.1:' + server.address().port, { waitUntil: 'domcontentloaded' });
  await touch.locator('[data-chat-panel] > summary').tap();
  assert.equal(await touch.locator('#command').isVisible(), false);
  await touch.locator('[data-chat-panel] > summary').tap();
  assert.equal(await touch.locator('#command').isVisible(), true);
  await touch.close();
  const readbacks = [];
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const normal = await canvas.boundingBox();
    assert.equal(await field.isVisible(), true);
    assert.equal(await settingsElement.isVisible(), false);
    assert.equal(await page.getByRole('button', { name: '添加参考图' }).isVisible(), true);
    assert.equal(await canvas.evaluate(() => document.documentElement.scrollWidth), width);
    assert.equal(await page.getByRole('log').evaluate(log => log.scrollHeight > log.clientHeight), true);
    await modelMenu.click();
    await page.waitForFunction(() => document.getElementById('model-choice')?.value === 'gpt-6.2-sol');
    assert.equal(await page.locator('#model-effort').inputValue(), 'medium');
    assert.equal(await page.locator('#model-speed').isChecked(), true);
    await modelMenu.click();
    await toggle.click();
    const panel = await settingsElement.boundingBox();
    assert.ok(panel.x >= 0 && panel.x + panel.width <= width && panel.y + panel.height <= 900);
    assert.equal(await settingsElement.evaluate(element => element.scrollHeight > element.clientHeight), true);
    assert.deepEqual(await canvas.boundingBox(), normal);
    if (width === 320) await page.screenshot({ path: join(dirname(resolve(evidencePath)), 'scene-settings-mobile.png') });
    await toggle.click();
    if (width === 1280) await page.screenshot({ path: join(dirname(resolve(evidencePath)), 'scene-settings-default.png') });
    readbacks.push({ width, canvas: normal, panel });
  }

  assert.deepEqual(errors, []);
  assert.equal(planRequests, 0);
  await writeFile(resolve(evidencePath), JSON.stringify({
    stage, sdkDigest: identity.sdkDigest, chrome: browser.version(), localModelPlanRequests: planRequests,
    keyboardOpenEscapeFocus: true, mouseAndTouchChatToggle: true, normalCanvasMovement: true, measurements: readbacks, errors,
  }, null, 2) + '\n');
  console.log('Scene settings browser regression passed');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
