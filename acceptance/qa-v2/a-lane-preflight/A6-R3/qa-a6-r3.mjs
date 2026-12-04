import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { chmod, mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [candidate, dest, fixedSchema] = process.argv.slice(2).map(path => resolve(path));
const privateRoot = resolve(dest,'fixture-runs');
await mkdir(privateRoot,{recursive:true});
const moduleURL = path => pathToFileURL(resolve(candidate,path)).href;
const {readCodexConfig} = await import(moduleURL('server/mimi-sidecar/config.ts'));
const {readLedgerSummary} = await import(moduleURL('server/mimi-sidecar/ledger.ts'));
const sidecar = moduleURL('server/mimi-sidecar/handler.ts');
const readback = {};
const workers = new Set();
const markCase = async (name, outcome) => {
  readback[name]=outcome;
  await writeFile(resolve(dest,'independent-readback.json'),JSON.stringify(readback,null,2)+'\n');
};
async function rows(path) {
  try {return (await readFile(path,'utf8')).trim().split('\n').filter(Boolean).map(row=>JSON.parse(row));}
  catch (error) {if(error.code==='ENOENT')return [];throw error;}
}
async function fixture(name, mode='ordinary', {implicit=false,limit='19'}={}) {
  const dir=resolve(privateRoot,name), identity=resolve(dir,'identity');
  await mkdir(identity,{recursive:true});
  const bin=resolve(dir,'fake-provider.mjs');
  const journal=resolve(dir,'provider-events.jsonl');
  const configEnv={
    HOME:dir,TMPDIR:dir,PATH:'/usr/bin:/bin',
    EW_MIMI_CODEX_HOME:identity,EW_MIMI_CODEX_BIN:bin,
    EW_MIMI_MODEL:'gpt-6.2-sol',EW_MIMI_CODEX_SCHEMA_ARCHIVE:fixedSchema,
    EW_MIMI_WIRE_LOG_DIR:resolve(dir,'wire'),
    ...(implicit?{}:{EW_MIMI_LEDGER_PATH:resolve(dir,'ledger.jsonl'),EW_MIMI_LEDGER_BUDGET:limit}),
  };
  await writeFile(bin,'#!'+process.execPath+'\n');
  await chmod(bin,0o700);
  let ledgerPath=configEnv.EW_MIMI_LEDGER_PATH;
  if(implicit) ledgerPath=readCodexConfig(configEnv).ledgerPath;
  const settings={mode,journal,ledgerPath};
  // Only synthesized records and no network use.
  const lines=[
    'import {appendFileSync,readFileSync} from "node:fs";',
    'import {createInterface} from "node:readline";',
    'import {setTimeout as wait} from "node:timers/promises";',
    'const {mode,journal,ledgerPath}='+JSON.stringify(settings)+';',
    'const log=event=>appendFileSync(journal,JSON.stringify({pid:process.pid,...event})+"\\n");',
    'log({event:process.argv.includes("--version")?"version-probe":"app-server-start"});',
    'if(process.argv.includes("--version")){console.log("codex-cli 0.173.0");process.exit(0);}',
    'const send=packet=>process.stdout.write(JSON.stringify(packet)+"\\n");',
    'function state(){try{return readFileSync(ledgerPath,"utf8").trim().split("\\n").filter(Boolean).map(x=>JSON.parse(x)).map(({kind,requestId,entryId})=>({kind,requestId,entryId}));}catch{return [];}}',
    'for await(const line of createInterface({input:process.stdin})){',
    'const {id,method,params}=JSON.parse(line);',
    'log({event:"rpc",method,requestId:params?.clientUserMessageId??null,ledgerAtRead:state()});',
    'if(method==="initialize"){send({id,result:{userAgent:"codex-cli/0.173.0",codexHome:"/tmp",platformFamily:"unix",platformOs:"macos"}});}',
    'if(method==="account/read"){send({id,result:{account:{type:"chatgpt"}}});}',
    'if(method==="thread/start"){',
    'if(mode==="pause-before-dispatch")continue;',
    'if(mode==="thread-denied"){send({id,result:{model:"fixture-denied"}});continue;}',
    'send({id,result:{model:params.model,modelProvider:"openai",cwd:params.cwd,serviceTier:params.serviceTier,approvalPolicy:"never",sandbox:{type:"readOnly",networkAccess:false},thread:{id:"qa-synthetic-thread",ephemeral:true}}});',
    '}',
    'if(method==="turn/start"){',
    'if(mode==="pause-after-dispatch")continue;',
    'send({id,result:{turn:{id:"qa-synthetic-turn"}}});',
    'await wait(150);',
    'const text=JSON.stringify({action:"paint-door",color:"#315ebf",message:null});',
    'if(mode!=="failed-turn")send({method:"item/completed",params:{threadId:params.threadId,turnId:"qa-synthetic-turn",item:{type:"agentMessage",phase:"final_answer",text}}});',
    'send({method:"turn/completed",params:{threadId:params.threadId,turn:{id:"qa-synthetic-turn",status:mode==="failed-turn"?"failed":"completed"}}});',
    '}',
    '}',
  ];
  await writeFile(bin,'#!'+process.execPath+'\n'+lines.join('\n')+'\n');
  return {dir,bin,mode,configEnv,ledgerPath,journal,budget:implicit?1000:Number(limit)};
}
async function start(fx, overrides={}) {
  const workerBody=[
    'import { createServer } from "node:http";',
    'import { createModelPlanHandler } from '+JSON.stringify(sidecar)+';',
    'const handler=createModelPlanHandler(process.env);',
    'const server=createServer((req,res)=>handler(req,res).then(ok=>{if(!ok)res.writeHead(404).end();}).catch(err=>{console.error(err);res.writeHead(500).end();}));',
    'server.listen(0,"127.0.0.1",()=>console.log(JSON.stringify({port:server.address().port,pid:process.pid})));',
  ].join('\n');
  const child=spawn(process.execPath,['--input-type=module','-e',workerBody],{
    env:{...fx.configEnv,...overrides},stdio:['ignore','pipe','pipe'],
  });
  const closed=new Promise(finish=>child.once('close',(code,signal)=>finish({code,signal})));
  let stderr='';
  child.stderr.on('data',chunk=>stderr+=chunk);
  workers.add(child);
  const ready=await Promise.race([
    new Promise(done=>createInterface({input:child.stdout}).once('line',line=>done(JSON.parse(line)))),
    closed.then(result=>{throw Error('Fixture HTTP process closed before listen: '+JSON.stringify(result)+stderr);}),
  ]);
  return {
    pid:ready.pid,
    async stop(signal='SIGTERM'){
      if(child.exitCode===null && !child.signalCode)child.kill(signal);
      const result=await closed;workers.delete(child);
      return {...result,stderr};
    },
    async post(requestId,input='把门涂成蓝色'){
      try{
        const response=await fetch('http://127.0.0.1:'+ready.port+'/api/model-plan',{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId,input}),
          signal:AbortSignal.timeout(8000),
        });
        return {status:response.status,body:await response.json()};
      }catch(error){return {networkError:String(error)};}
    },
  };
}
async function providerTurns(fx) {return (await rows(fx.journal)).filter(row=>row.method==='turn/start');}
async function waitForEvent(fx,method){
  const deadline=performance.now()+5000;
  while(performance.now()<deadline){
    const seen=(await rows(fx.journal)).find(row=>row.method===method);
    if(seen)return seen;
    await wait(20);
  }
  throw Error('No provider event '+method);
}
async function perform(name, invoke) {
  try{await invoke();}
  catch(error){
    await markCase(name,{...readback[name],error:String(error),stack:error.stack});
    process.exitCode=1;
  }
}
try{
  await perform('ordinary-restart-fingerprint',async()=>{
    const fx=await fixture('ordinary-restart','ordinary',{implicit:true});
    const a=await start(fx);
    const first=await a.post('normal-turn');
    const immediate=await a.post('normal-turn');
    const firstPid=a.pid;
    await a.stop();
    const b=await start(fx);
    const reopened=await b.post('normal-turn');
    const conflict=await b.post('normal-turn','改变同一 ID 对应的内容');
    const restartedPid=b.pid;
    await b.stop();
    const atTurns=await providerTurns(fx);
    const ledger=await rows(fx.ledgerPath);
    const summary=readLedgerSummary(fx.ledgerPath,1000);
    await markCase('ordinary-restart-fingerprint',{first,immediate,reopened,conflict,atTurns,ledger,summary,firstPid,restartedPid,derivedPath:fx.ledgerPath});
    assert.equal(first.status,200);
    assert.equal(first.body.ok,true);
    assert.deepEqual(reopened,first);
    assert.deepEqual(immediate,first);
    assert.notEqual(firstPid,restartedPid);
    assert.equal(conflict.status,409);
    assert.equal(conflict.body.code,'MODEL_PLAN_REQUEST_CONFLICT');
    assert.equal(atTurns.length,1);
    assert.deepEqual(atTurns[0].ledgerAtRead.map(row=>row.kind),['historical-seed','call-reserved','call-turn-dispatched']);
    const seeds=ledger.filter(row=>row.kind==='historical-seed');
    assert.equal(seeds.length,1);
    assert.equal(seeds[0].count,18);
    assert.equal(seeds[0].reconciliationStatus,'pending_reconciliation');
    assert.equal(summary.recordedRealCalls,1);
    assert.equal(summary.historicalCount,18);
    assert.equal(summary.remainingCalls,981);
  });

  for(const sameId of [false,true]){
    const name=sameId?'race-same-fingerprint':'race-different-ids';
    await perform(name,async()=>{
      const fx=await fixture(name);
      const [a,b]=await Promise.all([start(fx),start(fx)]);
      const responses=await Promise.all([a.post('racing-a'),b.post(sameId?'racing-a':'racing-b')]);
      await Promise.all([a.stop(),b.stop()]);
      const c=await start(fx);
      const next=await c.post('racing-over-budget');
      await c.stop();
      const turns=await providerTurns(fx);
      const summary=readLedgerSummary(fx.ledgerPath,19);
      await markCase(name,{responses,next,turns,summary});
      assert.deepEqual(responses.map(row=>row.status).sort(),sameId?[200,200]:[200,429]);
      if(sameId)assert.deepEqual(responses[0],responses[1]);
      assert.equal(next.status,429);
      assert.equal(turns.length,1);
      assert.equal(summary.recordedRealCalls,1);
      assert.equal(summary.remainingCalls,0);
    });
  }

  for(const after of [false,true]){
    const name=after?'kill-after-provider-turn-read':'kill-before-dispatch';
    await perform(name,async()=>{
      const fx=await fixture(name,after?'pause-after-dispatch':'pause-before-dispatch');
      const a=await start(fx);
      const opening=a.post('crash-active');
      const event=await waitForEvent(fx,after?'turn/start':'thread/start');
      const whileLive=readLedgerSummary(fx.ledgerPath,19);
      const liveLedger=await rows(fx.ledgerPath);
      const killed=await a.stop('SIGKILL');
      const openingResult=await opening;
      const beforeRecovery=await rows(fx.ledgerPath);
      const afterReadback=readLedgerSummary(fx.ledgerPath,19);
      const recoveredLedger=await rows(fx.ledgerPath);
      const resumed=await fixture(name+'-resume');
      const b=await start(resumed,{EW_MIMI_LEDGER_PATH:fx.ledgerPath});
      const restart=await b.post('crash-active');
      const next=await b.post('post-crash-new-id');
      await b.stop();
      const firstEvents=await rows(fx.journal);
      const retryEvents=await rows(resumed.journal);
      const allFixtureTurns=[...firstEvents,...retryEvents].filter(row=>row.method==='turn/start');
      await markCase(name,{ownerPid:a.pid,killed,openingResult,event,whileLive,liveLedger,beforeRecovery,afterReadback,recoveredLedger,restart,next,allFixtureTurns});
      assert.equal(killed.signal,'SIGKILL');
      assert.equal(liveLedger.find(row=>row.kind==='call-reserved')?.pid,a.pid);
      assert.equal(beforeRecovery.some(row=>row.kind==='call-turn-dispatched'),after);
      assert.equal(whileLive.pendingReservations,after?0:1);
      assert.equal(afterReadback.recordedRealCalls,after?1:0);
      assert.equal(afterReadback.unsettledCalls,after?1:0);
      assert.equal(afterReadback.remainingCalls,after?0:1);
      assert.equal(recoveredLedger.some(row=>row.kind==='call-released' && row.reason==='pre-turn-process-crashed'),!after);
      assert.equal(restart.status,after?502:200);
      assert.equal(next.status,429);
      assert.equal(allFixtureTurns.length,1);
    });
  }

  for(const [name,mode] of [['before-provider-rejection','thread-denied'],['after-provider-rejection','failed-turn']]){
    await perform(name,async()=>{
      const fx=await fixture(name,mode);
      const a=await start(fx);
      const response=await a.post('deliberate-denial');
      await a.stop();
      const after=mode==='failed-turn';
      const summary=readLedgerSummary(fx.ledgerPath,19);
      const turns=await providerTurns(fx);
      await markCase(name,{response,summary,turns,ledger:await rows(fx.ledgerPath)});
      assert.equal(response.status,502);
      assert.equal(response.body.code,after?'MODEL_PLAN_PROVIDER_FAILED':'MODEL_PLAN_ROUTE_UNVERIFIED');
      assert.equal(summary.recordedRealCalls,after?1:0);
      assert.equal(summary.failedRealCalls,after?1:0);
      assert.equal(summary.releasedPreTurnCalls,after?0:1);
      assert.equal(summary.remainingCalls,after?0:1);
      assert.equal(turns.length,after?1:0);
    });
  }

  for(const name of ['malformed-json','unknown-kind','file-in-place-of-parent','hard-cap-1000','too-high-1001']){
    await perform(name,async()=>{
      const fx=await fixture(name,'ordinary',{limit:name==='too-high-1001'?'1001':name==='hard-cap-1000'?'1000':'19'});
      let config={};
      if(name==='malformed-json')await writeFile(fx.ledgerPath,'{"kind":broken');
      if(name==='unknown-kind')await writeFile(fx.ledgerPath,'{"kind":"future-record"}\n');
      if(name==='file-in-place-of-parent'){
        const bad=resolve(fx.dir,'a-file');
        await writeFile(bad,'fixture block');
        config={EW_MIMI_LEDGER_PATH:resolve(bad,'ledger.jsonl')};
      }
      const worker=await start(fx,config);
      const response=await worker.post('ledger-cap-or-invalid');
      await worker.stop();
      const turns=await providerTurns(fx);
      await markCase(name,{response,turns,events:await rows(fx.journal)});
      assert.equal(response.status,name==='hard-cap-1000'?200:503);
      assert.equal(response.body.code,name==='hard-cap-1000'?undefined:name==='too-high-1001'?'MODEL_PLAN_BAD_CONFIG':'MODEL_PLAN_LEDGER_ERROR');
      assert.equal(turns.length,name==='hard-cap-1000'?1:0);
    });
  }

  await perform('nonempty-ledger-lost-historical-seed',async()=>{
    const fx=await fixture('nonempty-ledger-lost-historical-seed');
    const a=await start(fx);
    const first=await a.post('legit-at-limit');
    await a.stop();
    assert.equal(first.status,200);
    const prior=await rows(fx.ledgerPath);
    const before=readLedgerSummary(fx.ledgerPath,19);
    const withoutHistorical=prior.filter(row=>row.kind!=='historical-seed');
    await rename(fx.ledgerPath,fx.ledgerPath+'.preserved-before-damage');
    await writeFile(fx.ledgerPath,withoutHistorical.map(row=>JSON.stringify(row)).join('\n')+'\n');
    const b=await start(fx);
    const subsequent=await b.post('should-not-open-another-turn');
    await b.stop();
    let post=null;
    try { post=readLedgerSummary(fx.ledgerPath,19); }
    catch(error){ post={status:error.status,code:error.code}; }
    const turns=await providerTurns(fx);
    const probes=(await rows(fx.journal)).filter(row=>row.event==='version-probe' || row.event==='app-server-start');
    await markCase('nonempty-ledger-lost-historical-seed',{first,before,corruptInput:withoutHistorical,subsequent,post,turns,providerProcessLaunches:probes.length});
    assert.equal(subsequent.status,503);
    assert.equal(subsequent.body.code,'MODEL_PLAN_LEDGER_SEED_INVALID');
    assert.equal(turns.length,1);
    assert.equal(probes.length,2);
    assert.deepEqual(post,{status:503,code:'MODEL_PLAN_LEDGER_SEED_INVALID'});
  });

  const seed = readback['ordinary-restart-fingerprint'].ledger[0];
  const chargeRows = readback['ordinary-restart-fingerprint'].ledger.slice(1);
  assert.equal(seed.kind,'historical-seed');
  assert.equal(seed.boundBudgetCap,1000);
  const historyBadCases=[
    {label:'duplicate-seed',records:[seed,seed,...chargeRows]},
    {label:'misordered-seed',records:[chargeRows[0],seed,...chargeRows.slice(1)]},
    {label:'wrong-pending-count',records:[{...seed,count:0},...chargeRows]},
    {label:'wrong-cap-binding',records:[{...seed,boundBudgetCap:19},...chargeRows]},
    {label:'wrong-migration-source',records:[{...seed,source:'qa-not-the-migration-source'},...chargeRows]},
    {label:'wrong-seed-schema',records:[{...seed,schemaVersion:'qa-unsupported'},...chargeRows]},
    {label:'missing-seed-default-ledger-configuration',records:chargeRows,implicit:true},
    {label:'reconciled-missing-audit-source',records:[{...seed,count:0,reconciliationStatus:'reconciled',reconciledAtIso:'2026-12-05T00:00:00.000Z'},...chargeRows]},
    {label:'reconciled-arbitrary-nonauthoritative-source',records:[{...seed,count:0,reconciliationStatus:'reconciled',reconciledAtIso:'2026-12-05T00:00:00.000Z',reconciliationSource:'qa-synthetic-unverified-label'},...chargeRows]},
    {label:'reconciled-nondate-nonauthoritative-source',records:[{...seed,count:0,reconciliationStatus:'reconciled',reconciledAtIso:'qa-not-a-timestamp',reconciliationSource:'qa-synthetic-unverified-label'},...chargeRows]},
  ];
  for (const entry of historyBadCases) {
    await perform(entry.label,async()=>{
      const fx=await fixture(entry.label,'ordinary',{implicit:entry.implicit});
      await mkdir(dirname(fx.ledgerPath),{recursive:true});
      await writeFile(fx.ledgerPath,entry.records.map(row=>JSON.stringify(row)).join('\n')+'\n');
      const before=await readFile(fx.ledgerPath,'utf8');
      const worker=await start(fx);
      const response=await worker.post('seed-gate-negative');
      await worker.stop();
      const events=await rows(fx.journal);
      const after=await readFile(fx.ledgerPath,'utf8');
      let summaryValue=null,summaryError=null;
      try { summaryValue=readLedgerSummary(fx.ledgerPath,fx.budget); }
      catch(error){summaryError={status:error.status,code:error.code};}
      await markCase(entry.label,{response,events,providerAttempts:events.length,turns:events.filter(event=>event.method==='turn/start'),bytewiseUnmutated:before===after,summaryValue,summaryError,implicit:!!entry.implicit});
      assert.equal(response.status,503);
      assert.equal(response.body.code,'MODEL_PLAN_LEDGER_SEED_INVALID');
      assert.equal(events.length,0);
      assert.equal(after,before);
      assert.deepEqual(summaryError,{status:503,code:'MODEL_PLAN_LEDGER_SEED_INVALID'});
    });
  }

  for(const legacy of [false,true]){
    const label=legacy?'valid-legacy-v1-without-cap-field':'brand-new-zero-byte-ledger';
    await perform(label,async()=>{
      const fx=await fixture(label);
      const {boundBudgetCap,...legacySeed}=seed;
      await writeFile(fx.ledgerPath,legacy?JSON.stringify(legacySeed)+'\n':'');
      const initial=await start(fx);
      const first=await initial.post('valid-next-id');
      await initial.stop();
      const reopened=await start(fx);
      const replay=await reopened.post('valid-next-id');
      const newOverCap=await reopened.post('one-too-many');
      await reopened.stop();
      const ledger=await rows(fx.ledgerPath);
      const summary=readLedgerSummary(fx.ledgerPath,19);
      const turns=await providerTurns(fx);
      await markCase(label,{first,replay,newOverCap,ledger,summary,turns});
      assert.equal(first.status,200);
      assert.deepEqual(replay,first);
      assert.equal(newOverCap.status,429);
      assert.equal(turns.length,1);
      const history=ledger.filter(row=>row.kind==='historical-seed');
      assert.equal(history.length,1);
      assert.equal(history[0].count,18);
      assert.equal(history[0].boundBudgetCap,legacy?undefined:1000);
    });
  }
} finally {
  for(const worker of workers)worker.kill('SIGTERM');
}
console.log(JSON.stringify(Object.fromEntries(Object.entries(readback).map(([name,data])=>[name,{pass:!data.error,error:data.error??null}])),null,2));
