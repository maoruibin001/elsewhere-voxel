import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { createInnCodexFixture, innPrompt } from './fixture-stdio.ts';
import { chromium } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/playwright/index.mjs';

const [stage, out] = process.argv.slice(2).map(resolvePath);
function resolvePath(arg) { return resolve(arg); }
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
server.stderr.on('data', chunk => process.stderr.write(chunk));
const journal = { candidate: identity.gameSha, sdkSha256: identity.sdkDigest, realModelCalls: 0, online: {} };
let browser;
let page;
const errors = [];
const readJsonLines = async file => (await readFile(file, 'utf8')).trim().split('\n').map(JSON.parse);
const writeResult = async (file, obj) => writeFile(join(out, file), JSON.stringify(obj, null, 2) + '\n');
try {
  const [port] = await once(stdout, 'line', { signal: AbortSignal.timeout(10000) });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  journal.chrome = browser.version();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + Number(port));
  const field = page.getByLabel('世界指令',{exact: true});
  const canvas = page.locator('#world');
  const construction = page.locator('#construction-controls');
  const status = page.locator('#input-episode-status');
  const tick = () => page.evaluate(() => window.elsewhereInputLog().samples.at(-1)?.simTick);
  const snap = async filename => {
    const tickBefore = await tick();
    await canvas.screenshot({path: join(out, filename)});
    const tickAfter = await tick();
    assert.ok(Number.isSafeInteger(tickBefore) && tickAfter >= tickBefore);
    return { tickBefore, tickAfter };
  };
  await page.getByText('RGB 与相机试采集',{exact: true}).click();
  await page.getByRole('button', {name:'记录 10 分钟世界与输入',exact: true}).click();
  await page.getByText('正在记录 60 Hz 键鼠输入、世界编辑和玩家运动轨迹。',{exact: true}).waitFor();
  journal.recordingStartedAt = new Date().toISOString();
  await field.fill(innPrompt);
  await field.press('Enter');
  await page.getByText('施工范围已显示。', {exact:true}).waitFor();
  journal.online.committedCoarse = await snap('01-online-first-coarse.png');
  assert.equal(await page.evaluate(() => window.elsewhereObservation.revision), 0);
  await writeFile(join(fixture.identityDirectory,'release-first'),'');
  await writeFile(join(fixture.identityDirectory,'release-remaining'),'');
  await page.waitForFunction(() => window.elsewhereObservation?.revision === 1, undefined, {timeout: 30_000});
  await construction.waitFor({state:'hidden'});
  journal.online.committed = await snap('02-online-settled.png');
  await rm(join(fixture.identityDirectory,'release-first'));
  await rm(join(fixture.identityDirectory,'release-remaining'));
  await field.fill(innPrompt);
  await field.press('Enter');
  await page.getByText('施工范围已显示。', {exact:true}).waitFor();
  journal.online.cancelledCoarse = await snap('03-online-cancelled-coarse.png');
  await page.getByRole('button',{name:'取消建造',exact:true}).click();
  await construction.waitFor({state:'hidden'});
  await page.waitForFunction(() => document.querySelector('#model-status')?.dataset.stage === 'cancelled');
  assert.equal(await page.evaluate(() => window.elsewhereObservation.revision), 1);
  journal.online.cancelled = await snap('04-online-after-cancel.png');
  journal.turns = await readJsonLines(join(fixture.identityDirectory,'turns.log'));
  assert.equal(journal.turns.length, 2);
  assert.ok(journal.turns.every(t => t.model==='gpt-6.2-sol' && t.effort==='medium' && t.tier==='priority'));
  await writeResult('online-readback.json', journal);
  console.log('Ordinary online operations complete, waiting for real 36000-tick local archive.');
  await page.waitForFunction(() => document.querySelector('#input-episode-recording-status')?.dataset.state === 'done' ||
    !document.getElementById('world-episode-start')?.disabled, undefined, {polling:500,timeout:650000});
  journal.recordingStatus = await status.textContent();
  journal.constructionStatus = await page.locator('#construction-episode-status').textContent();
  journal.failure = await page.evaluate(() => window.elsewhereInputEpisodeFailure);
  await writeResult('recording-readback.json',journal);
  assert.equal(journal.recordingStatus,'已保存 36,000 个固定步输入与世界编辑。');
  for (const [id, name] of [['input-episode-download','world-episode.json'],['construction-episode-download','construction-presentation.json']]) {
    const download = await Promise.all([page.waitForEvent('download'),page.locator('#'+id).click()]).then(([download])=>download);
    await download.saveAs(join(out,name));
  }
  const worldBytes = await readFile(join(out,'world-episode.json'));
  const trace = JSON.parse(await readFile(join(out,'construction-presentation.json'),'utf8'));
  assert.equal(trace.sourceWorldSha256, createHash('sha256').update(worldBytes).digest('hex'));
  assert.equal(trace.candidateId,identity.gameSha);
  assert.deepEqual(errors,[]);
  journal.recorded = trace.presentations.map(({requestId,startTick,endTick,rows,outcome})=>
    ({requestId,startTick,endTick,kind:outcome.kind,coarseTicks:rows.filter(r=>r.phase==='preview').map(r=>r.simTick)}));
  journal.verdict = {
    committedOnlineFrameRepresented: journal.recorded.some(run => run.requestId === journal.turns[0].id &&
      run.coarseTicks.some(t => t >= journal.online.committedCoarse.tickBefore-1 && t <= journal.online.committedCoarse.tickAfter+1)),
    cancelledOnlineFrameRepresented: journal.recorded.some(run => run.requestId === journal.turns[1].id &&
      run.coarseTicks.some(t => t >= journal.online.cancelledCoarse.tickBefore-1 && t <= journal.online.cancelledCoarse.tickAfter+1)),
  };
  await writeResult('alignment-readback.json',journal);
  assert.ok(journal.verdict.committedOnlineFrameRepresented,'Visible committed coarse frame is absent from replay ticks');
  assert.ok(journal.verdict.cancelledOnlineFrameRepresented,'Visible cancelled coarse frame is absent from replay ticks');
} catch(error) {
  journal.error = String(error);
  journal.pageErrors = errors;
  if (page) {
    journal.playerFeedback = await page.locator('#input-episode-status').textContent({timeout:1500}).catch(()=>null);
    journal.failure = await page.evaluate(() => window.elsewhereInputEpisodeFailure).catch(()=>null);
  }
  await writeResult('failure.json', journal);
  throw error;
} finally {
  await browser?.close();
  stdout.close();
  server.kill('SIGTERM');
  await rm(fixture.identityDirectory, {recursive:true,force:true});
}
