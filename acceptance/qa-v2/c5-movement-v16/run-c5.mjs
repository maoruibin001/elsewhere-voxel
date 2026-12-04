import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from '/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/node_modules/playwright/index.mjs';

const out = process.argv[2];
const stage = '/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/.runtime-cache/sdk-stage-PmyYDA';
const prereg = '/tmp/elsewhere-v2-c5-pre-registration.J9vGPm';
const sdkPackage = '/Users/maoruibin/extensions/github/elsewhere-voxel/.runtime-cache/engine-local-aca315b7/package/forgeax-engine-0.0.0-dev.aca315b7e93a.tgz';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
const { sdkRoot, modulesRoot } = JSON.parse(await readFile(join(stage, 'mounts.json'), 'utf8'));
const sdkSha = sha(await readFile(sdkPackage));
const maps = ['jsDigests','sdkJsDigests','wasmDigests','packDigests','serverDigests'];
const mismatches = [];
function stageFile(path) {
  if (path.startsWith('/sdk/')) return join(sdkRoot, path.slice(5));
  if (path.startsWith('/modules/')) return join(modulesRoot, path.slice(9));
  return join(stage, path);
}
let digestsChecked = 0;
for (const map of maps) {
  for (const [url, expected] of Object.entries(manifest[map])) {
    const path = stageFile(url);
    try {
      const found = sha(await readFile(path));
      if (found !== expected) mismatches.push({ url, found, expected });
    } catch(error) { mismatches.push({ url, error: error.code }); }
    digestsChecked++;
  }
}
const importMapMatch = sha(await readFile(join(stage,'import-map.json'))) === manifest.importMapDigest;
const stageIdentity = { stage, candidateManifestSha: sha(await readFile(join(stage,'candidate-manifest.json'))), sdkSha,
  gameSha:manifest.gameSha, trackedClean:manifest.trackedClean, engineSha:manifest.engineSha, modelingGitlink:manifest.modelingGitlink,
  preregSha:sha(await readFile(prereg)), digestsChecked, importMapMatch, mismatches, browser:null };
const writeJson = (name,val) => writeFile(join(out,name), JSON.stringify(val,null,2)+'\n');
await writeJson('identity.json',stageIdentity);
if (manifest.gameSha !== 'd85256827169d3d94e91296aeed10276f79b841f' ||
    !manifest.trackedClean || sdkSha !== '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b' ||
    sdkSha !== manifest.sdkDigest || mismatches.length || !importMapMatch) {
  throw new Error('Candidate provenance preflight failed');
}

const qaHome = join(out,'isolated-home');
await mkdir(qaHome,{ recursive:true,mode:0o700 });
const environment = {HOME:qaHome,TMPDIR:out,PATH:'/usr/bin:/bin',EW_PROBE_PORT:'0'};
const child = spawn(process.execPath, [join(stage,'serve.mjs')], {cwd:stage,env:environment,stdio:['ignore','pipe','pipe']});
child.stderr.pipe(createWriteStream(join(out,'server.stderr')));
const lines = createInterface({input:child.stdout});
const failures = [];
let browser;
const scheduled = {F:[[1000,'down','w'],[4000,'up','w']],
  SL:[[750,'down','ShiftLeft'],[1000,'down','w'],[4000,'up','w'],[4250,'up','ShiftLeft']],
  SR:[[750,'down','ShiftRight'],[1000,'down','w'],[4000,'up','w'],[4250,'up','ShiftRight']],
  J:[[1000,'down','Space'],[1083,'up','Space']]};

async function captureTrial(group, trial, address) {
  const context = await browser.newContext({ viewport:{ width:1104,height:654 },deviceScaleFactor:1 });
  const requests = {blockedExternal:[], modelPosts:[]};
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== address) {
      requests.blockedExternal.push({origin:url.origin, pathname:url.pathname, method:req.method()});
      return route.abort('blockedbyclient');
    }
    if (url.pathname === '/api/model-plan' && req.method() !== 'GET') {
      requests.modelPosts.push({pathname:url.pathname, method:req.method()});
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  const page = await context.newPage();
  const label = group+'-'+trial;
  const issues = { errors:[], console:[], failedRequests:[] };
  const raw = { label, group, trial, address, browser:browser.version(), keyboard:scheduled[group], commands:[], requests, issues, diagnostics:null };
  page.on('pageerror', error => issues.errors.push(error.message));
  page.on('console', message => { if (['error','warning'].includes(message.type())) issues.console.push({type:message.type(),text:message.text()}); });
  page.on('requestfailed', request => issues.failedRequests.push({url:request.url(),error:request.failure()?.errorText}));
  try {
    await page.goto(address+'/',{waitUntil:'domcontentloaded',timeout:15_000});
    await page.waitForFunction(() => {
      const o = window.elsewhereObservation;
      return window.elsewhereInputLog && o?.runtime === 'fixed-60hz' && o?.viewMode === 'player' &&
        document.querySelector('#location')?.textContent === '在草原';
    },null,{timeout:16_000});
    await page.locator('#world').click({position:{x:350,y:250},timeout:3000});
    await wait(280);
    raw.start = await page.evaluate(() => {
      const obs = window.elsewhereObservation;
      const adapterHint = Boolean(navigator.gpu);
      return { now:performance.now(), wall:Date.now(), focus:document.hasFocus(),visibility:document.visibilityState,
        canvasFocused:document.activeElement?.id === 'world', location:document.querySelector('#location')?.textContent,
        save:document.querySelector('#save-status')?.textContent, adapterHint, observation:obs,
        inputBaseline:window.elsewhereInputLog().initialCamera };
    });
    await page.screenshot({path:join(out,label+'-start.png'),timeout:5000});
    if (!raw.start.focus || !raw.start.canvasFocused || raw.start.visibility !== 'visible' ||
        raw.start.observation.renderError || !raw.start.observation.humanoid.grounded ||
        raw.start.observation.revision !== 0 || raw.start.observation.structures.length) {
      throw new Error('Ordinary prairie anchor precondition not met');
    }
    await wait(180);
    await page.evaluate(() => {
      const startTime = performance.now();
      const frames = [];
      const keys = [];
      const states = [];
      let enabled = true;
      const recordKey = event => {
        if (!enabled) return;
        const log = window.elsewhereInputLog?.();
        keys.push({at:performance.now(),timestamp:event.timeStamp,event:event.type,key:event.key,code:event.code,
          location:event.location, shift:event.shiftKey, trusted:event.isTrusted, repeat:event.repeat,
          target:event.target?.id, latestInputTick:log?.samples?.at(-1)?.simTick, focus:document.hasFocus()});
      };
      for(const kind of ['keydown','keyup']) window.addEventListener(kind,recordKey,{capture:true,passive:true});
      for(const kind of ['blur','focus','visibilitychange']) window.addEventListener(kind,
        () => states.push({at:performance.now(),kind,focused:document.hasFocus(),visibility:document.visibilityState}),{passive:true});
      const readFrame = time => {
        if (!enabled) return;
        const o = window.elsewhereObservation;
        const frame = o?.frame;
        frames.push({time, readAt:performance.now(), obsTick:o?.inputTick, sceneTick:o?.tick, renderedFrameId:frame?.frameId,
          x:o?.player?.x,y:o?.player?.y,z:o?.player?.z,grounded:o?.humanoid?.grounded,
          verticalSpeed:o?.humanoid?.verticalSpeed,yaw:o?.humanoid?.characterYaw,
          view:o?.viewMode,renderError:o?.renderError,blocked:o?.physicsInteraction?.lastMoveBlocked,
          support:o?.physicsInteraction?.lastSupportEntityId,
          focus:document.hasFocus(),visibility:document.visibilityState});
        requestAnimationFrame(readFrame);
      };
      requestAnimationFrame(readFrame);
      window.__c5ObserverStop = () => {
        enabled = false;
        return { startTime, stoppedAt:performance.now(), frames, keys, states, input:window.elsewhereInputLog(),
          end:window.elsewhereObservation };
      };
    });
    const started = performance.now();
    for (const [plannedMs, method, key] of scheduled[group]) {
      await wait(Math.max(0,plannedMs-(performance.now()-started)));
      const callAt = performance.now()-started;
      await page.keyboard[method](key);
      raw.commands.push({plannedMs,method,key,callAt,finishedAt:performance.now()-started});
    }
    await wait(Math.max(0,(group==='J'?3000:5000)-(performance.now()-started)));
    raw.diagnostics = await page.evaluate(() => window.__c5ObserverStop());
    raw.endStatus = await page.locator('#location').textContent();
    await page.screenshot({path:join(out,label+'-end.png'),timeout:5000});
  } catch(error) {
    raw.failure = {name:error.name,message:error.message};
    raw.last = await page.evaluate(() => ({
      body:document.body?.innerText.slice(0,1200),navigatorGpu:Boolean(navigator.gpu),focused:document.hasFocus(),
      visibility:document.visibilityState,observation:window.elsewhereObservation??null
    })).catch(()=>null);
    if (!raw.diagnostics) raw.diagnostics = await page.evaluate(() => window.__c5ObserverStop?.()).catch(()=>null);
    await page.screenshot({path:join(out,label+'-failure.png'),timeout:3000}).catch(()=>{});
  } finally {
    await writeJson(label+'.json',raw);
    await context.close();
  }
  console.log(JSON.stringify({label,failure:raw.failure,frames:raw.diagnostics?.frames?.length,keys:raw.diagnostics?.keys,
    last:raw.diagnostics?.end?.player, start:raw.start?.observation?.player, errors:issues.errors, postCount:requests.modelPosts.length}));
  return raw;
}

try {
  const [portLine] = await Promise.race([once(lines,'line'),wait(6000).then(()=>{throw new Error('Stage listener timeout');})]);
  const port = Number(portLine);
  if (!Number.isSafeInteger(port) || port<10000 || port===29354) throw new Error('Unexpected or forbidden stage listener port');
  const address = 'http://127.0.0.1:'+port;
  const served = await fetch(address+'/candidate-manifest.json');
  if (served.status!==200 || sha(Buffer.from(await served.arrayBuffer()))!==stageIdentity.candidateManifestSha) throw new Error('Served identity mismatch');
  browser = await chromium.launch({ channel:'chrome', headless:true, env:environment, timeout:12_000 });
  stageIdentity.browser=browser.version();
  stageIdentity.address=address;
  stageIdentity.pid=child.pid;
  stageIdentity.headless=true;
  await writeJson('identity.json',stageIdentity);
  for (let trial=1;trial<=3;trial++) {
    for (const group of ['F','J','SL','SR']) {
      const result = await captureTrial(group,trial,address);
      if (result.failure) {
        failures.push({ trial,group,failure:result.failure });
        if (!result.start || !result.diagnostics) throw new Error('This headless runtime did not provide valid ordinary controls');
      }
    }
  }
  if (failures.length) process.exitCode=1;
} catch(error) {
  failures.push({fatal:true,name:error.name,message:error.message});
  process.exitCode=1;
  console.error(error.message);
} finally {
  if (browser) await browser.close();
  child.kill();
  await writeJson('exit.json',{exitCode:process.exitCode??0,failures});
}
