import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from '/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/node_modules/playwright/index.mjs';
const output=process.argv[2];
const stage='/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/.runtime-cache/sdk-stage-PmyYDA';
const sha=data=>createHash('sha256').update(data).digest('hex');
const manifest=await readFile(join(stage,'candidate-manifest.json'));
if(sha(manifest)!=='fbba8e431b138213beabb0696f127f6cb6a3587270ba9ee8c17b3bbc1c9438ac') throw new Error('V16 manifest identity changed');
for(const f of ['game.mjs','scene.mjs','index.html']) {
 const expected=JSON.parse(manifest).jsDigests['/'+f];
 if(expected && sha(await readFile(join(stage,f)))!==expected) throw new Error(f+' identity changed');
}
const home=join(output,'isolated-home');
await mkdir(home,{mode:0o700});
const env={HOME:home,PATH:'/usr/bin:/bin',EW_PROBE_PORT:'0'};
const sidecar=spawn(process.execPath,[join(stage,'serve.mjs')],{cwd:stage,env,stdio:['ignore','pipe','pipe']});
const stdout=createInterface({input:sidecar.stdout});
const json=(name,data)=>writeFile(join(output,name+'.json'),JSON.stringify(data,null,2)+'\n');
const failed=[];
let browser, address;
async function useContext(name, action) {
 const context=await browser.newContext({ viewport:{width:1420,height:1070},acceptDownloads:true });
 const events={errors:[], warnings:[], modelPosts:[],blockedExternal:[]};
 await context.route('**/*',route=>{
  const req=route.request();
  const u=new URL(req.url());
  if(u.origin!==address){events.blockedExternal.push(u.origin);return route.abort('blockedbyclient');}
  if(u.pathname==='/api/model-plan'&&req.method()==='POST'){events.modelPosts.push(u.pathname);return route.abort('blockedbyclient');}
  return route.continue();
 });
 const page=await context.newPage();
 page.on('pageerror',e=>events.errors.push(e.message));
 page.on('console',m=>{if(['error','warning'].includes(m.type())) events.warnings.push(m.text());});
 page.setDefaultTimeout(4500);
 const stepData=[];
 const screenshot=(id)=>page.screenshot({path:join(output,name+'-'+id+'.png'),timeout:6000});
 async function capture(id,which,snap=true) {
  const view=await page.evaluate(which=>{
    const o=window.elsewhereObservation;
    const loc=id=>document.querySelector('#'+id)?.textContent;
    const hud=document.querySelector('.world-hud');
    const rc=which==='rc'?window.elsewhereRobocraftView?.():null;
    const arena=which==='arena'?window.elsewhereArenaView?.():null;
    return {atMs:performance.now(),label:loc('level-title'),location:loc('location'),save:loc('save-status'),
       level:o?.level,player:o?.player,revision:o?.revision,frame:o?.frame,inputTick:o?.inputTick,renderError:o?.renderError,
       hud:{clean:document.body.classList.contains('hud-clean-recording'),display:hud?getComputedStyle(hud).display:null,
          visibility:hud?getComputedStyle(hud).visibility:null},
       panel:{rc:loc('rc-status'),wb:loc('wb-status'),arena:loc('arena-status')},rc,arena};
  },which);
  stepData.push({id,...view});
  if(snap) await screenshot(id);
  return view;
 }
 async function enter(prefix) {
  await page.locator('#scene-settings-toggle').click();
  const select=page.locator('#level-choice');
  const options=await select.locator('option').evaluateAll(nodes=>nodes.map(n=>[n.value,n.text]));
  stepData.push({id:'normal-level-menu', options});
  const match=options.find(([value])=>value.startsWith(prefix));
  if(!match) throw new Error('Level option not visible for '+prefix);
  await select.selectOption(match[0]);
  await page.waitForFunction(value=> {
   const o=window.elsewhereObservation;
   return o?.level?.level?.id===value&&!!o?.player;
  },prefix.split('@')[0],{timeout:10000});
  if(await page.locator('#scene-settings').evaluate(el=>el.matches(':popover-open'))) await page.locator('#scene-settings-toggle').click();
  return match;
 }
 async function key(code,ms) {
  await page.locator('#world').click({position:{x:330,y:200}});
  await page.keyboard.down(code);
  await wait(ms);
  await page.keyboard.up(code);
 }
 try {
  await page.goto(address+'/',{waitUntil:'domcontentloaded',timeout:15000});
  await page.waitForFunction(()=>window.elsewhereObservation?.runtime==='fixed-60hz'&&document.querySelector('#location').textContent==='在草原',null,{timeout:16000});
  await action({page,stepData,capture,enter,key});
 } catch(error) {
  failed.push({name,condition:error.message});
  stepData.push({id:'FAILURE',reason:error.message,body:(await page.locator('body').innerText().catch(()=>'' )).slice(0,1600)});
  await screenshot('failure').catch(()=>{});
 } finally {
  await json(name,{steps:stepData,events,origin:address});
  await context.close();
  console.log(name+': '+stepData.map(e=>e.id).join(','));
 }
}
try {
 const [portstr]=await Promise.race([once(stdout,'line'), wait(5500).then(()=>{throw new Error('listener timeout')})]);
 const port=Number(portstr);
 if(!Number.isInteger(port)||port<10000||port===29354) throw new Error('Unexpected port');
 address='http://127.0.0.1:'+port;
 if(sha(Buffer.from(await (await fetch(address+'/candidate-manifest.json')).arrayBuffer()))!==sha(manifest)) throw new Error('Served manifest differs');
 browser=await chromium.launch({channel:'chrome',headless:true,env,timeout:12000});
 await json('identity',{stage,candidate:JSON.parse(manifest).gameSha,sdk:JSON.parse(manifest).sdkDigest,manifestSha:sha(manifest),address,browser:browser.version(),pid:sidecar.pid});
 await useContext('RC-04',async({page,stepData,capture,enter,key})=>{
  await enter('robocraft-proving-ground@1/');
  await capture('01-default','rc');
  const select=page.locator('#rc-preset');
  const options=await select.locator('option').evaluateAll(nodes=>nodes.map(n=>({id:n.value,label:n.text})));
  stepData.push({id:'preset-options',options});
  for(const [i,option] of options.entries()) {
   await select.selectOption(option.id);
   await page.locator('#rc-spawn').click();
   await capture('02-spawn-'+i,'rc',i===0||i===options.length-1);
   if(i===0){
    await key('e',180);
    await capture('03-key-E-observation','rc');
   }
   await page.locator('#rc-board').click();
   await capture('04-board-'+i,'rc',i===0||i===options.length-1);
   if(i===0||i===options.length-1){
    await key('w',700);
    await capture('05-key-W-after-board-'+i,'rc');
   }
   await page.locator('#rc-dismount').click();
   await capture('06-dismount-'+i,'rc',i===0);
  }
  await page.reload({waitUntil:'domcontentloaded',timeout:10000});
  await page.waitForFunction(()=>window.elsewhereObservation?.runtime==='fixed-60hz',null,{timeout:12000});
  await enter('robocraft-proving-ground@1/');
  await capture('07-reopen-same-slot','rc');
 });
 await useContext('WB-08',async({page,stepData,capture,enter,key})=>{
  await enter('flood-town@1/');
  const before=await capture('01-before','wb');
  await page.locator('#wb-record-start').click();
  const during=await capture('02-during','wb');
  await key('w',1000);
  await page.locator('#wb-preset-storm').click();
  await wait(2750);
  await key('d',650);
  const end=await capture('03-end-before-stop','wb');
  await page.locator('#wb-record-stop').click();
  const webm=page.locator('#wb-webm-download');
  const log=page.locator('#wb-jsonl-download');
  await webm.waitFor({state:'visible',timeout:7000});
  await log.waitFor({state:'visible',timeout:7000});
  await capture('04-after','wb');
  for(const [link, filename] of [[webm,'recording.webm'],[log,'actions.jsonl']]) {
   const [download]=await Promise.all([page.waitForEvent('download',{timeout:8000}),link.click()]);
   await download.saveAs(join(output,filename));
   stepData.push({id:'normal-download',filename,originalName:download.suggestedFilename(),failure:await download.failure()});
  }
  stepData.push({id:'approxRecordWallMs',durationBetweenReadbacks:end.atMs-during.atMs,beforeRev:before.revision});
 });
} catch(error) { failed.push({name:'fatal',condition:error.message}); console.error(error); }
finally {
 if(browser) await browser.close();
 sidecar.kill();
 await json('exit',{failed, exitCode:failed.length?1:0});
 if(failed.length) process.exitCode=1;
}
