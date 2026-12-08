import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/playwright/index.mjs';

const stage = resolve(process.argv[2]);
const folder = resolve(process.argv[3]);
const mode = process.argv[4];
const manifest = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(manifest.gameSha, 'ce9ad652df1594096d6997588af660a77fe749ff');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const results = [];
const summaryPath = join(folder, mode ? 'readback-' + mode + '.json' : 'readback.json');
try {
  for (const material of ['blue-stone', 'stone']) {
    if (mode && mode !== material) continue;
    const output = join(folder, mode ? material + '-walk' : material);
    const identity = join(output, 'fixture-identity');
    await mkdir(identity, { recursive: true });
    await writeFile(join(output, 'fixture-options.json'), JSON.stringify({ material }));
    const ledger = join(output, 'fixture-ledger.jsonl');
    const server = spawn(process.execPath, ['serve.mjs'], { cwd: stage, stdio: ['ignore', 'pipe', 'inherit'],
      env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, HOME: identity, EW_PROBE_PORT: '0',
        EW_MIMI_CODEX_HOME: identity, EW_MIMI_CODEX_BIN: join(folder, 'synthetic-app-server'),
        EW_MIMI_MODEL: 'gpt-6.2-sol', EW_MIMI_ALLOWED_MODELS: 'subscription', EW_MIMI_REQUEST_LIMIT: 'subscription',
        EW_MIMI_SERVICE_TIER: 'priority', EW_MIMI_REASONING_EFFORT: 'medium', EW_MIMI_LEDGER_PATH: ledger } });
    const result = { material, gameSha: manifest.gameSha, sdk: manifest.sdkDigest, browser: browser.version(),
      realModelCalls: 0, noBrowserRouteOverrides: true, errors: [] };
    results.push(result);
    const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
    page.on('pageerror', error => result.errors.push(error.message));
    page.setDefaultTimeout(15000);
    try {
      const reader = createInterface({ input: server.stdout });
      const [port] = await once(reader, 'line', { signal: AbortSignal.timeout(12500) });
      const origin = 'http://127.0.0.1:' + Number(port);
      for (const file of ['game.mjs', 'scene.mjs']) {
        const data = await (await fetch(origin + '/' + file)).arrayBuffer();
        assert.equal(createHash('sha256').update(Buffer.from(data)).digest('hex'), manifest.jsDigests['/' + file]);
      }
      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.elsewhereObservation?.frame?.frameId > 0);
      const settings = page.locator('#model-settings');
      await settings.getByText('模型设置', { exact: true }).click();
      await settings.getByText('已选择 GPT-6.2 Sol。', { exact: true }).waitFor();
      const response = page.waitForResponse(candidate => candidate.url() === origin + '/api/model-plan' &&
        candidate.request().method() === 'POST');
      response.catch(() => {});
      const field = page.getByLabel('世界指令');
      await field.fill('在我前方造一座可以走过去的蓝色拱门');
      await page.getByRole('button', { name: '发送', exact: true }).click();
      const reply = await response;
      const wire = await reply.json();
      result.httpStatus = reply.status();
      result.code = wire.code;
      result.trace = (await readFile(join(output, 'synthetic-turns.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
      assert.equal(result.trace.length, 1);
      assert.deepEqual(result.trace[0].permittedMaterials, ['stone']);
      if (material === 'stone') {
        assert.equal(reply.status(), 200);
        await page.waitForFunction(() => window.elsewhereObservation?.revision === 1);
        result.created = await page.evaluate(() => {
          const state = window.elsewhereObservation;
          return { structures: state.structures, player: state.player };
        });
        assert.equal(result.created.structures.length, 1);
        await page.screenshot({ path: join(output, '01-before-walking.png') });
        await page.locator('#world').focus();
        await page.keyboard.down('KeyW');
        try {
          await page.waitForFunction(() => window.elsewhereObservation?.player?.z < 0.4, undefined, { timeout: 5000 });
          result.walkThrough = true;
        } finally {
          await page.keyboard.up('KeyW');
        }
      } else {
        assert.notEqual(reply.status(), 200);
        await page.locator('#messages p[data-reply-state="error"]').waitFor().catch(async () => {
          await page.waitForFunction(() => !document.querySelector('#messages p[data-reply-state="pending"]'));
        });
      }
      result.after = await page.evaluate(() => {
        const state = window.elsewhereObservation;
        return { revision: state.revision, structures: state.structures, player: state.player };
      });
      result.dialogue = await page.locator('#messages').innerText();
      await page.screenshot({ path: join(output, 'ordinary-player.png') });
      result.probeComplete = true;
    } catch (error) {
      result.failure = String(error);
    } finally {
      await page.close();
      server.kill('SIGTERM');
      await writeFile(summaryPath, JSON.stringify(results, null, 2) + '\n');
    }
  }
} finally {
  await browser.close();
}
assert.ok(results.every(result => result.probeComplete));
