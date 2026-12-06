import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { LevelSessionTarget } from './src/contracts/services/levels.ts';

interface Observation {
  readonly level: LevelSessionTarget;
  readonly viewMode: 'player' | 'overview';
  readonly revision: number;
  readonly structureSurfaces: number;
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
}

interface TestWindow { readonly elsewhereObservation?: Observation }

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.scene-spawn.ts STAGE OUTPUT');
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
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const pageErrors: string[] = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const choice = page.getByLabel('场景与存档槽');
  const status = page.locator('#level-status');
  const canvas = page.locator('#world');
  const observe = () => page.evaluate(() => (window as unknown as TestWindow).elsewhereObservation!);
  async function active(storageSlot: string) {
    await page.waitForFunction(
      slot => (window as unknown as TestWindow).elsewhereObservation?.level?.storageSlot === slot,
      storageSlot,
    );
    return observe();
  }
  async function enter(key: string, storageSlot: string, label: string) {
    await choice.selectOption(key);
    try {
      await page.getByText('已进入' + label, { exact: true }).waitFor({ timeout: 25_000 });
    } catch (error) {
      const feedback = await status.textContent();
      throw new Error(`Failed to enter ${label}: ${feedback}`, { cause: error });
    }
    return active(storageSlot);
  }

  const prairie = await active('prairie');
  const results: Record<string, unknown> = { prairie };

  const targets = [
    {
      id: 'combat-arena',
      title: '战术竞技场',
      expected: [-26, 0.54, 0.5] as const,
      axis: 'x' as const,
      deltaSign: 1 as const,
      panelSelector: '#arena-panel',
    },
    {
      id: 'robocraft-proving-ground',
      title: '机体拼装与试驾场',
      expected: [0.5, 0.54, 12] as const,
      axis: 'z' as const,
      deltaSign: -1 as const,
      panelSelector: '#robocraft-panel',
    },
    {
      id: 'flood-town',
      title: '防洪街区',
      expected: [-5, 0.54, -7.5] as const,
      axis: 'z' as const,
      deltaSign: -1 as const,
      panelSelector: '#web-sandbox-panel',
    },
  ];

  for (const target of targets) {
    for (const slot of ['A', 'B'] as const) {
      const key = `${target.id}@1/${slot}`;
      const storageSlot = `level:${target.id}@1:${slot}`;
      const label = `${target.title} · ${slot} 档`;
      const entered = await enter(key, storageSlot, label);
      assert.equal(entered.viewMode, 'player');
      assert.ok(entered.structureSurfaces > 0, `${label} should expose structure surfaces`);
      assert.ok(Math.abs(entered.player.x - target.expected[0]) < 0.05, `${label} x=${entered.player.x}`);
      assert.ok(Math.abs(entered.player.y - target.expected[1]) < 0.05, `${label} y=${entered.player.y}`);
      assert.ok(Math.abs(entered.player.z - target.expected[2]) < 0.05, `${label} z=${entered.player.z}`);
      const panelOpen = await page.locator(target.panelSelector).evaluate(
        (el) => (el as HTMLDetailsElement).open,
      );
      assert.equal(panelOpen, true, `${label} should open ${target.panelSelector}`);

      await canvas.focus();
      const startCoord = entered.player[target.axis];
      await page.keyboard.down('KeyW');
      try {
        await page.waitForFunction(
          ({ axis, start, sign }) => {
            const p = (window as unknown as TestWindow).elsewhereObservation?.player;
            return p !== undefined && (p[axis] - start) * sign > 0.25;
          },
          { axis: target.axis, start: startCoord, sign: target.deltaSign },
        );
      } finally {
        await page.keyboard.up('KeyW');
      }
      const afterWalk = await observe();
      assert.ok(afterWalk.player.y > 0.48, `${label} stayed grounded after walking: y=${afterWalk.player.y}`);
      results[`${target.id}:${slot}`] = { entered, afterWalk };
    }
  }

  // Control: Gravel Court A & Prairie return + reload
  const yardA = await enter('gravel-court@1/A', 'level:gravel-court@1:A', '碎石庭院 · A 档');
  results.yardA = yardA;
  await enter('prairie@1/default', 'prairie', '草原');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await active('prairie');
  const arenaReload = await enter('combat-arena@1/A', 'level:combat-arena@1:A', '战术竞技场 · A 档');
  results.arenaReload = arenaReload;

  assert.deepEqual(pageErrors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    scope: 'EW-1206-SCENE-SPAWN three-scene A/B entry, standing/walking, controls, and reload in real Chrome WebGPU (0 real model calls)',
    candidate: candidate.gameSha,
    sdkSha256: candidate.sdkDigest,
    chrome: browser.version(),
    pageErrors,
    results,
  }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
