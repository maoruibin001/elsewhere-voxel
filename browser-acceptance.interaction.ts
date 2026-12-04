import { selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';

interface Observation {
  revision: number;
  player: { x: number; y: number; z: number };
  house?: { id: string; x: number; z: number };
}
type Sample = { simTick: number; buttons: number };
type TestWindow = { elsewhereObservation?: Observation; elsewhereInputLog(): { samples: Sample[] } };

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.interaction.ts STAGE OUTPUT');
const stage = resolve(stageArg);
const out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(out, { recursive: true });
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });

const observe = (page: Page) => page.evaluate(() => (window as unknown as TestWindow).elsewhereObservation!);
const input = (page: Page) => page.evaluate(() => (window as unknown as TestWindow).elsewhereInputLog().samples);

async function hold(page: Page, key: string, mask: number, minimumTicks: number) {
  const before = await observe(page);
  const tick = (await input(page)).at(-1)?.simTick ?? 0;
  await page.keyboard.down(key);
  try {
    await page.waitForFunction(({ tick, mask, minimumTicks }) => {
      const { samples } = (window as unknown as TestWindow).elsewhereInputLog();
      return samples.filter(sample => sample.simTick > tick && (sample.buttons & mask) !== 0).length >= minimumTicks;
    }, { tick, mask, minimumTicks }, { timeout: 6_000 });
  } finally {
    await page.keyboard.up(key);
  }
  const after = await observe(page);
  const readback = (await input(page)).filter(sample => sample.simTick > tick && (sample.buttons & mask) !== 0);
  return { before: before.player, after: after.player, distance: Math.abs(after.player.z - before.player.z), readback };
}

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('http://127.0.0.1:' + Number(port), { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await page.waitForFunction(() => (window as unknown as TestWindow).elsewhereObservation?.revision === 0,
    undefined, { timeout: 25_000 });
  const field = page.getByRole('textbox', { name: '世界指令' });
  const panel = page.locator('details[data-chat-panel]');
  const summary = panel.locator(':scope > summary');
  await selectCommandLane(page, 'codex');
  await page.waitForFunction(() => document.getElementById('model-connection')?.textContent?.includes('尚未配置'));
  await field.fill('造一间小屋');
  await field.press('Home');
  await field.press('Shift+ArrowRight');
  const selection = () => field.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd]);
  const before = await selection();
  assert.deepEqual(before, [0, 1]);
  await field.press('Escape');
  assert.equal(await panel.evaluate((value: HTMLDetailsElement) => value.open), false);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'world');
  assert.equal(await field.isVisible(), false);

  const ordinary = await hold(page, 'KeyW', 1, 12);
  assert.ok(ordinary.distance > .5);
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('ShiftRight');
  const both = await hold(page, 'KeyW', 1, 12);
  assert.ok(both.readback.every(sample => (sample.buttons & 96) === 96));
  await page.keyboard.up('ShiftLeft');
  const right = await hold(page, 'KeyW', 1, 12);
  assert.ok(right.readback.every(sample => (sample.buttons & 96) === 64));
  await page.keyboard.up('ShiftRight');
  const released = await hold(page, 'KeyW', 1, 12);
  assert.ok(released.readback.every(sample => (sample.buttons & 96) === 0));
  const speed = (sample: typeof ordinary) => sample.distance / sample.readback.length;
  assert.ok(speed(both) / speed(ordinary) > .18 && speed(both) / speed(ordinary) < .32);
  assert.ok(speed(right) / speed(ordinary) > .18 && speed(right) / speed(ordinary) < .32);
  assert.ok(speed(released) / speed(ordinary) > .9);
  await page.screenshot({ path: join(out, '01-folded-game-focus.png') });

  await summary.press('Enter');
  assert.equal(await field.inputValue(), '造一间小屋');
  assert.deepEqual(await selection(), before);
  await selectCommandLane(page, 'local');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.waitForFunction(() => (window as unknown as TestWindow).elsewhereObservation?.revision === 1,
    undefined, { timeout: 12_000 });
  const build = await observe(page);
  assert.ok(build.house?.id);
  assert.match(await page.getByRole('log').innerText(), /已经建好/);
  await summary.press('Enter');
  assert.equal(await summary.evaluate(element => element === document.activeElement), true);
  await summary.press('Enter');
  assert.match(await page.getByRole('log').innerText(), /已经建好/);
  await page.screenshot({ path: join(out, '02-restored-chat-and-receipt.png') });

  await page.locator('#world').focus();
  await hold(page, 'KeyD', 8, 27);
  const wall = await hold(page, 'KeyW', 1, 90);
  const pressure = await hold(page, 'KeyW', 1, 20);
  const retreat = await hold(page, 'KeyS', 4, 12);
  const front = build.house.z + 2.75;
  assert.ok(wall.after.z > front && wall.after.z < front + .4);
  assert.ok(pressure.distance < .02, 'Holding W at the wall should not penetrate');
  assert.ok(retreat.after.z > pressure.after.z + .45);
  assert.deepEqual(pageErrors, []);
  await page.screenshot({ path: join(out, '03-wall-retreat.png') });
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'normal game root; native chat folding, draft, route status, receipt, fixed keyboard input and Rapier wall',
    candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest, chrome: browser.version(),
    steps: { ordinary, both, right, released, build, wall, pressure, retreat }, pageErrors,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ out, candidate: candidate.gameSha, wallZ: wall.after.z, retreatZ: retreat.after.z }));
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
