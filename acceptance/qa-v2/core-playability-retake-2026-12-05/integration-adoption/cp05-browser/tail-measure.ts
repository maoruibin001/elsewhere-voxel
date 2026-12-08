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
  const timeline = [];
  const t0 = Date.now();
  let previous = '';
  const poll = async () => {
    const item = await page.evaluate(() => ({
      tick: window.elsewhereObservation?.tick,
      revision: window.elsewhereObservation?.revision,
      badge: document.getElementById('model-status')?.textContent,
      phase: document.getElementById('construction-status')?.textContent,
    }));
    const key = JSON.stringify([item.revision,item.badge,item.phase]);
    if (key !== previous) { timeline.push({ms: Date.now()-t0, ...item}); previous = key; }
  };
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin);
  const field = page.getByLabel('世界指令', { exact: true });
  const canvas = page.locator('#world');
  const construction = page.locator('#construction-controls');
  const status = page.locator('#model-status');
  const readScene = () => page.evaluate(() => {
    const s = window.elsewhereObservation;
    return { player: s.player, revision: s.revision, structures: s.structures, tick: s.tick };
  });
  await page.waitForFunction(() => !document.getElementById('send')?.disabled && window.elsewhereObservation?.revision === 0);
  await field.fill(innPrompt);
  await field.press('Enter');
  await page.waitForFunction(() => document.querySelector('#messages [data-reply-state="pending"]'));
  assert.equal(await field.inputValue(), '');
  await page.getByText('施工范围已显示。', { exact: true }).waitFor();
  assert.equal((await readScene()).revision, 0);
  await canvas.screenshot({path: join(out, '01-coarse.png')});
  const start = await readScene();
  assert.ok(await canvas.evaluate(n => n === document.activeElement));
  await page.keyboard.down('KeyW');
  try { await new Promise(resolve => setTimeout(resolve, 430)); }
  finally { await page.keyboard.up('KeyW'); }
  const walked = await readScene();
  const moved = Math.hypot(walked.player.x-start.player.x, walked.player.z-start.player.z);
  assert.ok(moved > 0.2 && walked.tick > start.tick);
  await writeFile(join(fixture.identityDirectory, 'release-first'), '');
  await page.waitForFunction(() => document.getElementById('model-status')?.dataset.stage === 'building');
  assert.equal((await readScene()).revision, 0);
  await canvas.screenshot({path: join(out, '02-building.png')});
  await writeFile(join(fixture.identityDirectory, 'release-remaining'), '');
  const releasedMs = Date.now() - t0;
  let reachedRevision = false;
  for (let i = 0; i < 172; i++) {
    await poll();
    if (timeline.at(-1)?.revision === 1) { reachedRevision = true; break; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  await writeFile(join(out, 'tail-timing.json'), JSON.stringify({candidate: identity.gameSha, releaseFinalModulesAtMs: releasedMs, moved, reachedRevision, timeline}, null, 2));
  assert.equal(reachedRevision, true, 'ordinary entry never committed within 43 seconds of releasing final model modules');
  await construction.waitFor({state:'hidden'});
  const built = await readScene();
  assert.equal(built.structures.length,1);
  await canvas.screenshot({path: join(out, '03-built.png')});
  await rm(join(fixture.identityDirectory, 'release-first'));
  await rm(join(fixture.identityDirectory, 'release-remaining'));
  await field.fill(innPrompt);
  await field.press('Enter');
  await page.getByText('施工范围已显示。', { exact: true }).waitFor();
  await page.locator('#construction-cancel').click();
  await construction.waitFor({state:'hidden'});
  await page.waitForFunction(() => document.getElementById('model-status')?.dataset.stage === 'cancelled');
  const cancelled = await readScene();
  assert.equal(cancelled.revision,1);
  assert.deepEqual(cancelled.structures,built.structures);
  await canvas.screenshot({path: join(out, '04-cancelled.png')});
  const parseLines = async path => (await readFile(path, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const turns = await parseLines(join(fixture.identityDirectory, 'turns.log'));
  const records = await parseLines(ledger);
  assert.equal(turns.length,2);
  assert.ok(turns.every(t => t.model === 'gpt-6.2-sol' && t.tier === 'priority' && t.effort === 'medium'));
  assert.equal(records.filter(r => r.kind === 'call-turn-dispatched').length,2);
  assert.deepEqual(errors,[]);
  await writeFile(join(out,'readback.json'), JSON.stringify({ candidate:identity.gameSha, moved, start, walked, built, cancelled,
    realModelCalls:0, fixtureTurns:turns, ledgerRecordKinds:records.map(r=>r.kind), stage:await status.textContent(), errors },null,2)+'\n');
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
