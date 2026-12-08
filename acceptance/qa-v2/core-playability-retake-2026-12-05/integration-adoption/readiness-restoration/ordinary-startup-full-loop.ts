import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/playwright/index.mjs';

const [stageArg, resultDir] = process.argv.slice(2);
assert.ok(stageArg && resultDir);
const stage = resolve(stageArg);
const manifestBytes = await readFile(join(stage, 'candidate-manifest.json'));
const candidate = JSON.parse(manifestBytes.toString());
assert.equal(candidate.trackedClean, true);
assert.equal(candidate.sdkDigest, '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b');
for (const key of Object.keys(process.env)) {
  if (key.startsWith('EW_MIMI_')) delete process.env[key];
}
const { createStageServer } = await import(pathToFileURL(join(stage,'serve.mjs')).href);
const server = await createStageServer(stage);
server.listen(0, '127.0.0.1');
await once(server,'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const makeDigest = bytes => createHash('sha256').update(bytes).digest('hex');
let browser;
let blockedModelPosts = 0;
const errors = [];
const readPublicState = () => {
  const obs = window.elsewhereObservation;
  return {
    navigationMs: performance.now(),
    location: document.getElementById('location')?.textContent,
    save: document.getElementById('save-status')?.textContent,
    feedback: document.getElementById('messages')?.innerText,
    disabled: document.getElementById('send')?.disabled,
    ...(obs && { frame: obs.frame?.frameId, z: obs.player?.z, revision: obs.revision, inputTick: obs.inputTick }),
  };
};
async function ready(page) {
  await page.waitForFunction(() => {
    const o = window.elsewhereObservation;
    return Boolean(o?.frame?.frameId && Number.isFinite(o?.inputTick) && !document.getElementById('send')?.disabled);
  }, undefined, {timeout: 17_000});
  return page.evaluate(readPublicState);
}

try {
  const stagedGame = await fetch(origin + '/game.mjs');
  assert.ok(stagedGame.ok);
  assert.equal(makeDigest(new Uint8Array(await stagedGame.arrayBuffer())), candidate.jsDigests['/game.mjs']);
  browser = await chromium.launch({channel:'chrome',headless:true});
  const context = await browser.newContext({viewport:{width:1280,height:720},serviceWorkers:'block'});
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method()==='POST' && url.pathname==='/api/model-plan') {
      blockedModelPosts++;
      return route.abort();
    }
    return url.origin === origin ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  let doorwayReceived;
  const doorwayRequested = new Promise(resolve => { doorwayReceived=resolve; });
  let releaseDoorway;
  const doorwayGate = new Promise(resolve => { releaseDoorway=resolve; });
  await page.route('**/doorway.meshbin', async route => {
    doorwayReceived();
    await doorwayGate;
    await route.continue();
  });
  await page.goto(origin,{waitUntil:'commit'});
  await Promise.race([doorwayRequested, new Promise((_,reject)=>setTimeout(()=>reject(Error('Doorway never requested')),12000).unref())]);
  let pending;
  let afterRefresh;
  let afterEarlySend = null;
  let modelSettingsVisibleWhileHeld = false;
  try {
    pending = await page.evaluate(readPublicState);
    const modelSettings = page.locator('#model-settings');
    modelSettingsVisibleWhileHeld = await modelSettings.isVisible();
    if (modelSettingsVisibleWhileHeld) {
      await modelSettings.locator('summary').click();
      const refresh = page.getByRole('button',{name:'刷新模型',exact:true});
      if (await refresh.isVisible() && await refresh.isEnabled()) await refresh.click();
    }
    const lane = page.getByLabel('指令处理');
    const field = page.getByLabel('世界指令',{exact:true});
    const send = page.getByRole('button',{name:'发送',exact:true});
    afterRefresh = await page.evaluate(readPublicState);
    if (await send.isEnabled()) {
      await lane.selectOption('local');
      await field.fill('创造一个小屋');
      await send.click();
      await page.waitForTimeout(200);
      afterEarlySend = await page.evaluate(readPublicState);
    }
    await page.screenshot({path:join(resultDir,'before-asset.png')});
  } finally {
    releaseDoorway();
  }
  const playable = await ready(page);
  await page.screenshot({path:join(resultDir,'ready.png')});
  await page.locator('#world').focus();
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(z => z-window.elsewhereObservation.player.z>.20,playable.z,{timeout:3500});
  } finally {
    await page.keyboard.up('KeyW');
  }
  const motion = await page.evaluate(readPublicState);
  await page.getByLabel('指令处理').selectOption('local');
  await page.getByLabel('世界指令',{exact:true}).fill('造一间小屋');
  await page.getByRole('button',{name:'发送',exact:true}).click();
  await page.waitForFunction(() => window.elsewhereObservation?.revision===1,undefined,{timeout:10000});
  const built = await page.evaluate(readPublicState);
  await page.screenshot({path:join(resultDir,'after-normal-build.png')});
  const readback = {candidate:candidate.gameSha,sdk:candidate.sdkDigest,chrome:browser.version(),
    genuineModelCalls:0,blockedModelPosts,pending,afterRefresh,afterEarlySend,playable,errors,
    modelSettingsVisibleWhileHeld,earlySubmitPossible:afterEarlySend!==null,motion,built};
  await writeFile(join(resultDir,'readback.json'),JSON.stringify(readback,null,2)+'\n');
  if (afterEarlySend!==null || errors.length || blockedModelPosts) process.exitCode=1;
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolveClose=>server.close(resolveClose));
}
