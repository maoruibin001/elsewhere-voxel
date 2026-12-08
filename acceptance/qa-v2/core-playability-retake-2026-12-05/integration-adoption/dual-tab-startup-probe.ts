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
  const opened = await context.newPage();
  opened.on('pageerror', e => errors.push(['A',e.message]));
  await opened.goto(origin);
  const original = await ready(opened);
  const competing = await context.newPage();
  competing.on('pageerror', e => errors.push(['B',e.message]));
  await competing.goto(origin, {waitUntil:'domcontentloaded'});
  let hintObserved = true;
  try {
    await competing.waitForFunction(() => {
      return /其他游戏页面|被占用|世界正由/.test(
        (document.getElementById('location')?.textContent ?? '') + '\n' + (document.getElementById('messages')?.textContent ?? '')
      );
    },undefined,{timeout:6000});
  } catch {
    hintObserved = false;
  }
  const whileHeld = await competing.evaluate(readPublicState);
  await competing.screenshot({path:join(resultDir,'while-held.png')});
  const beforeOriginalMove = await opened.evaluate(readPublicState);
  await opened.locator('#world').focus();
  await opened.keyboard.down('KeyW');
  try {
    await opened.waitForFunction(z => z - window.elsewhereObservation.player.z > .20,beforeOriginalMove.z,{timeout:2200});
  } finally {
    await opened.keyboard.up('KeyW');
  }
  const originalAfterMove = await opened.evaluate(readPublicState);
  const releasedAt = performance.now();
  await opened.close();
  let autoEntered;
  try {
    await competing.waitForFunction(() => {
      const o = window.elsewhereObservation;
      return Boolean(o?.frame?.frameId && Number.isFinite(o?.inputTick) && !document.getElementById('send')?.disabled);
    },undefined,{timeout:8500});
    autoEntered = await competing.evaluate(readPublicState);
  } catch {
    autoEntered = null;
  }
  const waitedAfterReleaseMs = performance.now()-releasedAt;
  const afterRelease = await competing.evaluate(readPublicState);
  await competing.screenshot({path:join(resultDir,'after-release.png')});
  let manualReload = null;
  if (!autoEntered) {
    await competing.reload();
    manualReload = await ready(competing);
  }
  const readback = {
    candidate:candidate.gameSha,sdk:candidate.sdkDigest,chrome:browser.version(),browserMode:'headless diagnostic',
    genuineModelCalls:0,blockedModelPosts,original,whileHeld,hintObserved,originalAfterMove,
    originalMoveMeters:beforeOriginalMove.z-originalAfterMove.z,
    afterRelease,waitedAfterReleaseMs,autoEntered,manualReload,errors,
    gate:{
      visibleWorldLockOnCanvasWithin1000ms: hintObserved && whileHeld.navigationMs<=1000 && /其他游戏页面|被占用|世界正由/.test(whileHeld.location),
      originalContinuesAndSecondHasNoWritableWorld: originalAfterMove.revision===original.revision && whileHeld.revision===undefined && whileHeld.disabled,
      autoEntersWhenFirstTabCloses:Boolean(autoEntered),
    },
  };
  await writeFile(join(resultDir,'readback.json'),JSON.stringify(readback,null,2)+'\n');
  assert.equal(blockedModelPosts,0);
  assert.deepEqual(errors,[]);
  if (Object.values(readback.gate).some(x=>!x)) process.exitCode=1;
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolveClose=>server.close(resolveClose));
}
