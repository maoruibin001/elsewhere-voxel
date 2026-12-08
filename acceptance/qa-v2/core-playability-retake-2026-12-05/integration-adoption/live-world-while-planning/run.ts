import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createInnCodexFixture, innPrompt } from './fixture-stdio.ts';
import { chromium } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/playwright/index.mjs';

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg);
const stage = resolve(stageArg), out = resolve(outArg);
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(identity.trackedClean, true);
const fixture = await createInnCodexFixture({ after() {} }, 'gated-inn', 200, '2');
const ledger = join(fixture.identityDirectory, 'test-ledger.jsonl');
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage,
  env: { ...process.env, ...fixture.env, EW_PROBE_PORT: '0', EW_MIMI_LEDGER_PATH: ledger, EW_MIMI_LEDGER_BUDGET: '20',
    EW_MIMI_ALLOWED_MODELS: 'subscription', EW_MIMI_SERVICE_TIER: 'priority', EW_MIMI_REASONING_EFFORT: 'medium' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const stdout = createInterface({ input: server.stdout });
let browser;
let debugPage;
const debugNet = [];
server.stderr?.on('data', chunk => process.stderr.write(chunk));
try {
  const [port] = await once(stdout, 'line', { signal: AbortSignal.timeout(10000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  debugPage = page;
  page.on('response', r => { if (/mimi|model/.test(r.url())) debugNet.push([r.url(), r.status()]); });
  page.on('console', m => { if (m.type() === 'error') debugNet.push(['console', m.text()]); });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin);
  const field = page.getByLabel('世界指令', { exact: true });
  const canvas = page.locator('#world');
  const pending = page.locator('#messages [data-reply-state="pending"]');
  const read = () => page.evaluate(() => window.elsewhereObservation);
  await page.waitForFunction(() => !document.getElementById('send')?.disabled && window.elsewhereObservation?.revision === 0);
  await page.getByText('火源与天气',{exact:true}).click();
  await page.getByRole('button',{name:'在脚下点火',exact:true}).click();
  await page.waitForFunction(() => window.elsewhereObservation?.revision === 1);
  await canvas.focus();
  await page.keyboard.down('KeyS');
  await new Promise(r => setTimeout(r, 450));
  await page.keyboard.up('KeyS');
  await field.fill(innPrompt);
  const t0 = Date.now();
  await field.press('Enter');
  await pending.waitFor({ state: 'visible' });
  const replyMs = Date.now() - t0;
  assert.equal(await field.inputValue(),'');
  await page.getByText('施工范围已显示。', { exact:true }).waitFor();
  const first = await read();
  await canvas.screenshot({path: join(out, '01-pending-world.png')});
  await new Promise(r => setTimeout(r, 1350));
  assert.equal(await pending.count(), 1);
  await canvas.screenshot({path: join(out, '02-pending-world.png')});
  const second = await read();
  assert.equal(second.revision, first.revision);
  await page.keyboard.down('KeyS');
  await new Promise(r => setTimeout(r, 350));
  await page.keyboard.up('KeyS');
  const third = await read();
  const moved = Math.hypot(third.player.x-second.player.x,third.player.z-second.player.z);
  assert.ok(moved > 0.65);
  await page.locator('#construction-cancel').click();
  await page.waitForFunction(() => document.getElementById('model-status')?.dataset.stage === 'cancelled');
  assert.deepEqual(errors,[]);
  await writeFile(join(out,'readback.json'), JSON.stringify({ candidate:identity.gameSha, moved, replyMs,
      stillPendingAfterMs:1350, first:{tick:first.tick,inputTick:first.inputTick,revision:first.revision,player:first.player},
      second:{tick:second.tick,inputTick:second.inputTick,revision:second.revision,player:second.player},
      third:{tick:third.tick,inputTick:third.inputTick,revision:third.revision,player:third.player},
      realModelCalls:0, errors },null,2)+'\n');
} catch (error) {
  console.error(JSON.stringify({ debugNet, text: (await debugPage?.locator('body').innerText().catch(() => ''))?.slice(0, 4500) }, null, 2));
  await debugPage?.screenshot({path: join(out, 'failed.png')}).catch(() => {});
  for (const file of ['turns.log', 'test-ledger.jsonl', 'provider-spawns.log']) {
    const result = await readFile(join(fixture.identityDirectory, file), 'utf8').catch(() => null);
    if (result) await writeFile(join(out, 'failed-' + file), result);
  }
  throw error;
} finally {
  await browser?.close();
  stdout.close();
  server.kill('SIGTERM');
  await rm(fixture.identityDirectory,{recursive:true,force:true});
}
