import { openSceneSettings, selectCommandLane } from '../../browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  stage: { type: 'string' }, audio: { type: 'string' }, runner: { type: 'string' }, out: { type: 'string' },
  'physical-microphone': { type: 'boolean' }, 'text-build': { type: 'boolean' },
} });
if (!values.stage || !values.runner || !values.out || (!values.audio && !values['text-build']))
  throw new Error('需要 --stage、--runner、--out，以及 --audio 或 --text-build');
const { chromium } = createRequire(join(resolve(values.runner), 'package.json'))('playwright-core');
const output = resolve(values.out);
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), 'elsewhere-chrome-profile-'));
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: resolve(values.stage), env: { ...process.env, EW_PROBE_PORT: '0' },
});
let context, page, browserVersion;
const errors = [];
const pageRequests = new Set();
const steps = [];
const timingsMs = {};
const physicalMicrophone = values['physical-microphone'];
const textBuild = values['text-build'];
let runFailure;
try {
  const [port] = await once(server.stdout, 'data');
  const origin = 'http://127.0.0.1:' + String(port).trim();
  async function openGame({ allowMicrophone = false } = {}) {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.EW_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      chromiumSandbox: true,
      headless: true,
      viewport: { width: 1320, height: 858 },
      args: [
        '--use-angle=metal',
        '--use-gl=angle',
        ...physicalMicrophone || textBuild ? [] : [
          '--use-fake-device-for-media-stream',
          '--use-file-for-fake-audio-capture=' + resolve(values.audio),
        ],
      ],
    });
    if (allowMicrophone) await context.grantPermissions(['microphone'], { origin });
    page = context.pages()[0] ?? await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (/^https?:/.test(request.url())) pageRequests.add(new URL(request.url()).origin);
    });
    if (!browserVersion) {
      const cdp = await context.newCDPSession(page);
      browserVersion = (await cdp.send('Browser.getVersion')).product;
      await cdp.detach();
    }
    await page.goto(origin);
  }
  const world = () => page.evaluate(() => window.elsewhereObservation);
  async function expectWorld(predicate, limit = 9000) {
    await page.waitForFunction(predicate, undefined, { timeout: limit });
    return world();
  }
  async function evidence(step, screenshot) {
    const row = { step, ...await world(), visibleLocation: await page.locator('#location').innerText(),
      visibleProperty: await page.locator('#property').innerText(), save: await page.locator('#save-status').innerText() };
    steps.push(row);
    if (screenshot) await page.screenshot({ path: join(output, screenshot) });
    console.log(step, 'revision', row.revision, 'floor', row.floor, 'house', row.house?.id, 'player', row.player);
    return row;
  }
  async function type(text) {
    if (textBuild) await selectCommandLane(page, 'local');
    await page.getByRole('textbox', { name: '世界指令' }).fill(text);
    await page.getByRole('button', { name: '发送', exact: true }).click();
  }
  async function hold(key, predicate) {
    await page.locator('#world').focus();
    await page.keyboard.down(key);
    try { await expectWorld(predicate, 8000); }
    finally { await page.keyboard.up(key); }
    await page.waitForTimeout(100);
  }

  await openGame({ allowMicrophone: !textBuild });
  await expectWorld(() => window.elsewhereObservation?.revision === 0 && !document.getElementById('send')?.disabled, 25000);
  assert.equal(await page.locator('.layout').evaluate(node => getComputedStyle(node).display), 'grid');
  const adapter = await page.evaluate(async () => {
    const device = await navigator.gpu?.requestAdapter();
    return device ? { vendor: device.info.vendor, architecture: device.info.architecture,
      isFallbackAdapter: device.info.isFallbackAdapter } : null;
  });
  assert.equal(adapter?.isFallbackAdapter, false);
  const initial = await evidence('新档进入草原', '01-open-prairie.jpg');

  let started;
  if (textBuild) {
    started = performance.now();
    await type('造一间小屋');
  } else {
    started = performance.now();
    await openSceneSettings(page);
    await page.getByRole('button', { name: '开始说话' }).click();
    await page.getByRole('button', { name: '结束说话' }).waitFor({ timeout: 35000 });
    timingsMs.openMicrophoneCold = Math.round(performance.now() - started);
    if (physicalMicrophone) {
      const [code] = await once(spawn('/usr/bin/afplay', [resolve(values.audio)]), 'exit');
      assert.equal(code, 0, 'macOS speaker must play the Mandarin utterance');
    } else {
      await page.waitForTimeout(3000);
    }
    started = performance.now();
    await page.getByRole('button', { name: '结束说话' }).click();
  }
  const created = await expectWorld(() => window.elsewhereObservation?.revision === 1, 15000);
  timingsMs[textBuild ? 'submitTextToSavedFrame' : 'stopSpeakingToSavedFrame'] = Math.round(performance.now() - started);
  assert.equal(created.receipt.origin, textBuild ? 'text' : 'voice');
  assert.equal(created.receipt.type, 'build');
  assert.equal(created.house.floors, 1);
  assert.deepEqual(created.frame.geometry, [created.frame.frameId]);
  const afterBuild = await evidence(textBuild ? '文字造出可进小屋' : '中文语音造出可进小屋', '02-built-house.jpg');
  if (!textBuild) afterBuild.transcript = await page.locator('#voice-status').innerText();
  afterBuild.adapter = adapter;
  assert.notDeepEqual(created.frame, initial.frame);

  await hold('w', () => {
    const state = window.elsewhereObservation;
    return state.floor === 1 && state.player.z - state.house.z < 1.9;
  });
  await evidence('从门洞进入一层', '03-entered-house.jpg');
  await type('给刚才那间加一层');
  const taller = await expectWorld(() => window.elsewhereObservation?.revision === 2);
  assert.equal(taller.house.id, created.house.id);
  assert.equal(taller.house.floors, 2);
  assert.equal(taller.house.doorColor, created.house.doorColor);
  assert.deepEqual(taller.frame.geometry, [taller.frame.frameId]);
  await evidence('对同一小屋加层', '04-added-floor.jpg');

  await hold('d', () => {
    const state = window.elsewhereObservation;
    return state.player.x - state.house.x >= 1.28;
  });
  await hold('w', () => window.elsewhereObservation.floor === 2 && window.elsewhereObservation.player.y > 2.68);
  await evidence('沿楼梯走上二层', '05-upstairs.jpg');
  await type('撤销刚才的操作');
  await page.getByRole('log', { name: '游戏对话' }).getByText('请先回到房屋外的安全地面，再撤销这次建造。',{ exact:true }).waitFor();
  assert.equal((await world()).revision, 2);
  await evidence('人在二层时拒绝拆层');

  await hold('s', () => {
    const state = window.elsewhereObservation;
    return state.player.z - state.house.z > 2.06 && state.player.y < 1;
  });
  await hold('a', () => {
    const state = window.elsewhereObservation;
    return state.player.x - state.house.x <= 0.125;
  });
  await hold('s', () => {
    const state = window.elsewhereObservation;
    return state.floor === 0 && state.player.z - state.house.z > 3.15;
  });
  await type('撤销刚才的操作');
  const undone = await expectWorld(() => window.elsewhereObservation?.revision === 3);
  assert.equal(undone.house.id, created.house.id);
  assert.equal(undone.house.floors, 1);
  assert.deepEqual(undone.frame.geometry, [undone.frame.frameId]);
  await evidence('回到安全地面后撤销加层', '06-undo-floor.jpg');

  await context.close();
  await openGame();
  await expectWorld(() => window.elsewhereObservation?.revision === 3, 25000);
  await page.getByText('已打开上次的草原。你可以继续修改原来的小屋。').waitFor();
  const reopened = await evidence('关闭 Chrome 后以同一用户目录重开', '07-reopened.jpg');
  assert.equal(reopened.house.id, created.house.id);
  assert.equal(reopened.house.floors, 1);
  await type('把门刷成蓝色');
  const painted = await expectWorld(() => window.elsewhereObservation?.revision === 4);
  assert.equal(painted.house.id, created.house.id);
  assert.equal(painted.house.doorColor, '#315ebf');
  await openSceneSettings(page);
  await page.getByText(/小屋 1 · 1 层 · 蓝色门框/).waitFor();
  await evidence('重开后修改同一原件的门框', '08-painted-same-house.jpg');

  assert.equal(errors.length, 0, errors.join('\n'));
  assert.equal([...pageRequests].filter(target => target !== origin).length, 0);
} catch (error) {
  runFailure = error.message;
  if (page) {
    await page.screenshot({ path: join(output, 'failure.jpg') }).catch(() => {});
    const status = await page.locator('body').innerText({ timeout: 1500 }).catch(() => '');
    console.error(status);
    console.error(await page.evaluate(() => window.elsewhereObservation).catch(() => {}));
  }
  throw error;
} finally {
  const fixture = values.audio ? await readFile(values.audio) : null;
  await writeFile(join(output, 'journey.json'), JSON.stringify({
    scope: 'Real Chrome, actual page UI, ForgeaX/Rapier KCC and browser restart',
    audioRoute: textBuild ? null : (physicalMicrophone
      ? 'macOS speakers to physical microphone through normal getUserMedia' : 'Chromium WAV microphone test device'),
    browser: browserVersion, audioSha256: fixture && createHash('sha256').update(fixture).digest('hex'),
    timingsMs, steps, pageErrors: errors, requestedOrigins: [...pageRequests], failure: runFailure,
  }, null, 2) + '\n');
  await context?.close();
  server.kill();
  await rm(profile, { force: true, recursive: true });
}
