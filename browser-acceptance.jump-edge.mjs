import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const [stageArg, evidencePath] = process.argv.slice(2);
assert.ok(stageArg && evidencePath, 'Use: node browser-acceptance.jump-edge.mjs STAGE EVIDENCE_JSON');
const stage = resolve(stageArg);
const manifest = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
const { createStageServer } = await import(pathToFileURL(join(stage, 'serve.mjs')).href);
const server = await createStageServer(stage);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  page.setDefaultTimeout(18_000);
  const errors = [];
  let attemptedModelRequests = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/model-plan**', route => {
    if (route.request().method() === 'POST') attemptedModelRequests++;
    return route.abort();
  });
  await page.goto('http://127.0.0.1:' + server.address().port, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('send').disabled && window.elsewhereObservation?.revision === 0);
  const canvas = page.locator('#world');
  await canvas.focus();

  const read = () => page.evaluate(() => window.elsewhereObservation);
  const tick = () => page.evaluate(() => window.elsewhereInputLog().samples.at(-1)?.simTick ?? 0);
  async function waitTicks(amount) {
    await page.waitForFunction(value => (window.elsewhereInputLog().samples.at(-1)?.simTick ?? 0) >= value,
      (await tick()) + amount);
  }
  async function mode(next) {
    await page.waitForFunction(value => window.elsewhereObservation?.viewMode === value, next);
  }
  async function observeAction(run) {
    const phaseStart = await tick();
    const before = await read();
    await page.evaluate(() => {
      window.jumpTestFrames = [];
      window.jumpTestActive = true;
      const sample = () => {
        if (!window.jumpTestActive) return;
        const state = window.elsewhereObservation;
        if (window.jumpTestFrames.at(-1)?.tick !== state.inputTick) {
          window.jumpTestFrames.push({ tick: state.inputTick, y: state.player.y, grounded: state.humanoid.grounded,
            motion: state.humanoid.locomotionState });
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await run();
    const after = await read();
    const { frames, buttons } = await page.evaluate(first => {
      window.jumpTestActive = false;
      return { frames: window.jumpTestFrames,
        buttons: window.elsewhereInputLog().samples.filter(sample => sample.simTick > first) };
    }, phaseStart);
    return { baselineY: before.player.y, settledY: after.player.y, settledMotion: after.humanoid.locomotionState, frames,
      rawActionTicks: buttons.filter(row => (row.buttons & 16) !== 0).map(row => row.simTick),
      takeoffTicks: frames.filter((row, index) => row.motion === 'jump-takeoff' &&
        frames[index - 1]?.motion !== 'jump-takeoff').map(row => row.tick) };
  }

  const held = await observeAction(async () => {
    await page.keyboard.down('Space');
    try { await waitTicks(140); }
    finally { await page.keyboard.up('Space'); }
    await waitTicks(12);
  });
  assert.equal(held.takeoffTicks.length, 1);
  assert.equal(held.rawActionTicks.length, 1);
  assert.ok(Math.max(...held.frames.map(frame => frame.y)) - held.baselineY > 0.6);
  assert.ok(Math.abs(held.settledY - held.baselineY) < 0.02);
  assert.equal(held.settledMotion, 'idle');

  const tapped = await observeAction(async () => {
    await page.keyboard.press('Space');
    await waitTicks(70);
  });
  assert.equal(tapped.takeoffTicks.length, 1);
  assert.equal(tapped.rawActionTicks.length, 1);
  assert.equal(tapped.settledMotion, 'idle');

  await page.keyboard.press('F6');
  await mode('overview');
  const acrossView = await observeAction(async () => {
    await page.keyboard.down('Space');
    try {
      await waitTicks(12);
      await page.keyboard.press('F6');
      await mode('player');
      await waitTicks(55);
    } finally { await page.keyboard.up('Space'); }
  });
  assert.deepEqual(acrossView.takeoffTicks, []);
  assert.deepEqual(acrossView.rawActionTicks, []);
  assert.ok(Math.abs(acrossView.settledY - acrossView.baselineY) < 0.02);

  async function forward(slow) {
    const before = await read();
    const firstTick = await tick();
    if (slow) await page.keyboard.down('ShiftRight');
    await page.keyboard.down('KeyW');
    try { await waitTicks(13); }
    finally {
      await page.keyboard.up('KeyW');
      if (slow) await page.keyboard.up('ShiftRight');
    }
    const samples = await page.evaluate(first => window.elsewhereInputLog().samples.filter(row =>
      row.simTick > first && (row.buttons & 1) !== 0), firstTick);
    assert.ok(samples.length >= 12);
    assert.ok(samples.every(row => (row.buttons & 64) === (slow ? 64 : 0) && (row.buttons & 16) === 0));
    return Math.abs((await read()).player.z - before.player.z) / samples.length;
  }
  const ordinary = await forward(false);
  const slow = await forward(true);
  assert.ok(slow / ordinary > 0.18 && slow / ordinary < 0.32);
  assert.equal(attemptedModelRequests, 0);
  assert.deepEqual(errors, []);
  await writeFile(resolve(evidencePath), JSON.stringify({
    stage, sdk: manifest.sdkDigest, chrome: browser.version(), held, tapped, acrossView,
    movementPerTick: { ordinary, slow }, attemptedModelRequests, errors,
  }, null, 2) + '\n');
  console.log('Ordinary keyboard jump-edge regression passed');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
