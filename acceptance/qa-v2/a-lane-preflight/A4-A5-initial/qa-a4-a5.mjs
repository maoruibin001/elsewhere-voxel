import { spawn } from 'node:child_process';
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const [scratch, output] = process.argv.slice(2).map(path => resolve(path));
const load = path => import(pathToFileURL(resolve(scratch, path)));
const { buildReplaySchedule, detectReplayAnomalies, parseWireRecording, replayWireStream } =
  await load('server/mimi-sidecar/replay-provider.ts');
const { createModelPlanHandler } = await load('server/mimi-sidecar/handler.ts');
const { requestModelPlan } = await load('src/command/planner/client.ts');
const { mergeTurnTrace, parseSidecarTraceLog, toChromeTraceEvents } =
  await load('tools/metrics/turn-trace.ts');
const round = value => Math.round(value * 100) / 100;
const readback = {};
const write = (name, value) => writeFile(resolve(output, name), JSON.stringify(value, null, 2) + '\n');

const threadId = 'qa-local-thread';
const turnId = 'qa-local-turn';
const finalText = JSON.stringify({action:'paint-door', color:'#315ebf', message:null});
const notification = (method, rest = {}) => ({method, params:{threadId, turnId, ...rest}});
const start = notification('item/started', {item:{type:'reasoning'}});
const delta = notification('item/agentMessage/delta', {delta:finalText});
const final = notification('item/completed', {item:{type:'agentMessage', phase:'final_answer', text:finalText}});
const commentary = notification('item/completed', {item:{type:'agentMessage', phase:'commentary', text:'QA commentary'}});
const completed = {method:'turn/completed', params:{threadId, turn:{id:turnId,status:'completed'}}};

const providerCode = [
  'import {createInterface} from "node:readline";',
  'import {setTimeout as wait} from "node:timers/promises";',
  'const send = value => process.stdout.write(JSON.stringify(value) + "\\n");',
  'if (process.argv.includes("--version")) {console.log("codex-cli 0.173.0");process.exit(0);}',
  'for await (const line of createInterface({input:process.stdin})) {',
  'const {id,method,params}=JSON.parse(line);',
  'if(method==="initialize"){await wait(85);send({id,result:{userAgent:"codex-cli/0.173.0",codexHome:"/tmp",platformFamily:"unix",platformOs:"macos"}});}',
  'if(method==="account/read"){await wait(25);send({id,result:{account:{type:"chatgpt"}}});}',
  'if(method==="thread/start"){await wait(25);send({id,result:{model:params.model,modelProvider:"openai",cwd:params.cwd,serviceTier:params.serviceTier,approvalPolicy:"never",sandbox:{type:"readOnly",networkAccess:false},thread:{id:"qa-local-thread",ephemeral:true}}});}',
  'if(method==="turn/start"){await wait(30);send({id,result:{turn:{id:"qa-local-turn"}}});',
  'for(const [ms,packet] of ' + JSON.stringify([[28,start],[38,delta],[45,final],[24,completed]]) + '){await wait(ms);send(packet);}}',
  '}',
].join('\n');
const fixture = resolve(output, 'qa-fake-local-codex.mjs');
await writeFile(fixture, '#!' + process.execPath + '\n' + providerCode + '\n', {mode:0o700});
const identityDir = resolve(output,'empty-fixture-identity');
const wireDir = resolve(output,'wire');
const tracePath = resolve(output,'sidecar-trace.jsonl');
await mkdir(identityDir, {recursive:true});
const handler = createModelPlanHandler({
  EW_MIMI_CODEX_BIN: fixture,
  EW_MIMI_CODEX_PINNED_VERSION:'0.173.0',
  EW_MIMI_CODEX_HOME:identityDir,
  EW_MIMI_MODEL:'gpt-6.2-sol',
  EW_MIMI_WIRE_LOG_DIR:wireDir,
  EW_MIMI_TRACE_LOG_PATH:tracePath,
});
const server = createServer((req,res) => {
  handler(req,res).then(handled => {if (!handled) res.writeHead(404).end();})
    .catch(error => {res.writeHead(500).end(String(error));});
});
await new Promise(done => server.listen(0,'127.0.0.1',done));
const host = 'http://127.0.0.1:' + server.address().port;
const baseFetch = globalThis.fetch;
const input = '把门涂成蓝色';
const traceId = 'qa-a45-real-handler';
const evidence = {requestTraceId:null,responseTraceId:null,stages:[]};
try {
  globalThis.fetch = async (url, init) => {
    evidence.requestTraceId = new Headers(init.headers).get('x-elsewhere-trace-id');
    const response = await baseFetch(new URL(url, host),init);
    evidence.responseTraceId = response.headers.get('x-elsewhere-trace-id');
    return response;
  };
  evidence.clientReply = await requestModelPlan(traceId,input,{
    onPlanStage(event){evidence.stages.push({stage:event.stage,atMs:round(performance.now())});},
  });
  const mismatchedRequest = await baseFetch(host + '/api/model-plan',{
    method:'POST',
    headers:{'content-type':'application/json','x-elsewhere-trace-id':'qa-header-conflict'},
    body:JSON.stringify({requestId:'qa-body-conflict',input}),
  });
  evidence.mismatchedRequest = {status:mismatchedRequest.status,body:await mismatchedRequest.json()};
  globalThis.fetch = async (url, init) => {
    const original = await baseFetch(new URL(url, host), init);
    evidence.responseOriginalBeforeTamper = original.headers.get('x-elsewhere-trace-id');
    const headers = new Headers(original.headers);
    headers.set('x-elsewhere-trace-id','qa-incorrect-response-trace');
    return new Response(original.body,{status:original.status, headers});
  };
  evidence.mismatchedResponse = await requestModelPlan('qa-a45-response-tamper',input,{onPlanStage(){}});
} finally {
  globalThis.fetch = baseFetch;
  server.closeAllConnections();
  await new Promise(done => server.close(done));
}
const wireFile = resolve(wireDir, (await readdir(wireDir)).find(name => name.startsWith(traceId + '-')));
const originalWireText = await readFile(wireFile,'utf8');
const recording = parseWireRecording(originalWireText);
const traceText = await readFile(tracePath,'utf8');
const browserMarks = performance.getEntries().filter(mark => mark.name.startsWith('ew:turn:' + traceId + ':')).map(mark => ({
  name:mark.name,entryType:mark.entryType,startTime:mark.startTime,duration:mark.duration,
}));
const sidecarRecord = parseSidecarTraceLog(traceText,traceId);
const merged = mergeTurnTrace({traceId,browserMarks,sidecarRecord,wireRecording:recording});
const chrome = toChromeTraceEvents(merged);
const headerRow = JSON.parse(originalWireText.trim().split('\n')[0]);
const mixedIdentity = {
  ...recording,
  summary:{...recording.summary,traceId:'unrelated',requestId:'unrelated',receipt:{threadId:'unrelated-thread',turnId:'unrelated-turn'}},
  messages:recording.messages.map(message => ({...message,traceId:'unrelated'})),
};
const mixed = mergeTurnTrace({traceId,browserMarks,sidecarRecord,wireRecording:mixedIdentity});
readback.A5 = {environment:'Node Performance API, real loopback handler, fake stdio subprocess, no game/browser runtime',...evidence,
  browserEntryCount:browserMarks.length,
  wireHeaderTraceId:recording.header.traceId,
  wireSummaryTraceId:recording.summary.traceId,
  wireMessageTraceIds:[...new Set(recording.messages.map(message=>message.traceId))],
  wireTurnClientUserMessageId:recording.messages.find(message => message.method === 'turn/start' && message.direction === 'client->codex')?.message?.params?.clientUserMessageId,
  sidecarTraceId:sidecarRecord.traceId,
  sidecarTurnId:sidecarRecord.turnId, wireTurnId:recording.summary.receipt.turnId,
  chromeOrigins:Object.fromEntries(['browser','sidecar','codex'].map(cat=>[cat, chrome.traceEvents.find(event=>event.cat===cat).ts])),
  actualNodeRequestToFirstCodexMs:round(evidence.stages[0].atMs - browserMarks[0].startTime),
  exportedBrowserToSidecarStartMs:(chrome.traceEvents.find(event=>event.cat==='sidecar').ts - chrome.traceEvents[0].ts) / 1000,
  mergedComplete:merged.complete,
  mixedForeignWireAccepted:mixed.complete,
  mixedTurnId:mixed.codex?.turnId,
};
await write('a5-client-performance-node.json',browserMarks);
await write('a5-merged-output.json',merged);
await write('a5-chrome-trace-node-proxy.json',chrome);

const candidateCli = resolve(scratch,'tools/metrics/replay-codex-bin.ts');
const lowOutput = ({seq,method,tMs,direction,message}) => ({seq,method,tMs,direction,id:message.id});
const originalTurnRequest = recording.messages.find(row=>row.direction==='client->codex' && row.method==='turn/start');
const originalTurnResponse = recording.serverMessages.find(row=>row.message.id===originalTurnRequest.message.id);
const originalInitRequest = recording.messages.find(row=>row.direction==='client->codex' && row.method==='initialize');
const originalInitResponse = recording.serverMessages.find(row=>row.message.id===originalInitRequest.message.id);
const packets = recording.serverMessages.map(row=>row.message);
const base = buildReplaySchedule(recording);
const fast = buildReplaySchedule(recording,{speedMultiplier:2});
const slow = buildReplaySchedule(recording,{speedMultiplier:0.5});
const truncateCount = buildReplaySchedule(recording,{truncateAfterCount:3});
const truncateBefore = buildReplaySchedule(recording,{truncateBeforeMethod:'turn/completed'});
const finalIndex = base.findIndex(row=>row.packet.method==='item/completed');
const terminalIndex = base.findIndex(row=>row.packet.method==='turn/completed');
const reorder = buildReplaySchedule(recording,{reorder:{swapIndices:[finalIndex,terminalIndex]}});
const delayIndex = base.findIndex(row=>row.packet.method==='item/agentMessage/delta');
const delayInjection = buildReplaySchedule(recording,{lateDelay:{index:delayIndex,extraDelayMs:67}});
const postTerminal = buildReplaySchedule(recording,{
  latePostTerminal:{delayMs:61,packet:notification('item/agentMessage/delta',{delta:'late fixture'})},
});
async function sample(schedule) {
  const list = [];
  for await (const event of replayWireStream(schedule)) {
    list.push({sourceSeq:event.sourceSeq,expectedMs:event.scheduledOffsetMs,actualMs:event.actualOffsetMs,method:event.packet.method});
  }
  return list;
}
const run1 = await sample(base);
const run2 = await sample(base);
const maxRepeatDriftMs=Math.max(...run1.map((event,i)=>Math.abs(event.actualMs-run2[i].actualMs)));
const maxTargetDeviationMs=Math.max(...[...run1,...run2].map(event=>Math.abs(event.expectedMs-event.actualMs)));
const rawRequest = (id, method, params = {}) => ({id,method,params});
const rawSteps = [
  rawRequest(101,'initialize'),
  rawRequest(102,'account/read'),
  rawRequest(103,'thread/start',{cwd:'/tmp/qa-only-original-cwd-overridden'}),
  rawRequest(104,'turn/start',{threadId}),
];
const finalStep = rawSteps.at(-1);
const originalOffsetsFromTurnSend = recording.serverMessages.filter(row=>row.tMs>=originalTurnResponse.tMs).map(row=>({
  ...lowOutput(row), relativeMs:round(row.tMs-originalTurnRequest.tMs),
}));

async function rawCli(name, options={}, steps=rawSteps, requestWaits={}) {
  const child = spawn(process.execPath,[candidateCli],{
    cwd:scratch,stdio:['pipe','pipe','pipe'],env:{
      EW_MIMI_REPLAY_FILE:wireFile,EW_MIMI_REPLAY_OPTIONS:JSON.stringify(options),
    },
  });
  let err='';
  child.stderr.on('data', chunk=>err+=chunk);
  const finished = new Promise(done=>child.once('close', (code, signal)=>done({code, signal})));
  const events=[], sent=[];
  let current=0;
  const startedAt = performance.now();
  const failSafe = setTimeout(()=>child.kill(),3500);
  const send = req => {
    sent.push({id:req.id,method:req.method,timeMs:round(performance.now()-startedAt)});
    child.stdin.write(JSON.stringify(req)+'\n');
  };
  send(steps[current]);
  const idle = setTimeout(()=>{if (!child.stdin.destroyed) child.stdin.end();},1800);
  try {
    for await(const line of createInterface({input:child.stdout})) {
      const packet=JSON.parse(line);
      events.push({timeMs:round(performance.now()-startedAt),packet});
      if (packet.id === steps[current]?.id && current < steps.length-1) {
        current += 1;
        if(requestWaits[steps[current].method]) await wait(requestWaits[steps[current].method]);
        send(steps[current]);
      }
      if (packet.method==='turn/completed' && !options.latePostTerminal) child.stdin.end();
      if (options.latePostTerminal && packet.params?.delta === 'late fixture') child.stdin.end();
      if ((options.truncateAfterCount || options.truncateBeforeMethod) && sent.some(row=>row.id===finalStep.id)
          && packet.method==='item/completed') child.stdin.end();
    }
  } finally {
    clearTimeout(idle);
    clearTimeout(failSafe);
    if (!child.stdin.destroyed) child.stdin.end();
  }
  const exit = await finished;
  const first = sent.find(row=>row.method==='turn/start');
  const turnResponseIndex = first === undefined ? -1 : events.findIndex(row=>row.packet.id===first.id && row.packet.result?.turn?.id);
  return {name,options,sent,events,
    relativeTurnEvents:turnResponseIndex < 0 ? [] : events.slice(turnResponseIndex).map(row=>({
      method:row.packet.method,id:row.packet.id,relativeMs:round(row.timeMs-first.timeMs),
    })),
    exit,stderr:err};
}

const stdio1=await rawCli('recorded-speed-1');
const stdio2=await rawCli('recorded-speed-2');
const stdioFast=await rawCli('twice-speed',{speedMultiplier:2});
const stdioSlow=await rawCli('half-speed',{speedMultiplier:0.5});
const stdioLate=await rawCli('late-after-final',{latePostTerminal:{delayMs:61,packet:notification('item/agentMessage/delta',{delta:'late fixture'})}});
const wrongRequest=await rawCli('mismatched-rpc-method',{speedMultiplier:0},[
  rawRequest(201,'initialize'),rawRequest(202,'thread/start',{cwd:'/tmp/qa-only-wrong-order'}),
  rawRequest(203,'account/read'),rawRequest(204,'turn/start',{threadId}),
]);
const shiftedCapture = {...recording,serverMessages:recording.serverMessages.map((row,i)=>i===0?row:{...row,tMs:row.tMs+200})};
const firstSourceRequestBoundaryMs=round(originalInitResponse.tMs-originalInitRequest.tMs);
const timingRows = originalOffsetsFromTurnSend.map((expected,i)=>({
  method:expected.method ?? 'turn/start-response',
  originalMs:expected.relativeMs,
  stdio1Ms:stdio1.relativeTurnEvents[i]?.relativeMs,
  stdio2Ms:stdio2.relativeTurnEvents[i]?.relativeMs,
  stdioFastMs:stdioFast.relativeTurnEvents[i]?.relativeMs,
  stdioSlowMs:stdioSlow.relativeTurnEvents[i]?.relativeMs,
}));
readback.A4={
  fixture:'independent local source wire, no real calls',
  originalWireHeader:headerRow,
  oneFrameThresholdMs:1000/60,
  originalInitRequestGapMs:firstSourceRequestBoundaryMs,
  schedulerFirstServerOffsetMs:base[0].scheduledOffsetMs,
  sourceTimes:recording.messages.map(lowOutput),
  pureScheduler:{maxRepeatDriftMs:round(maxRepeatDriftMs),maxTargetDeviationMs:round(maxTargetDeviationMs),run1,run2,
    rawIntervalVerified:base.every((row,i)=>Math.abs(row.scheduledOffsetMs-(recording.serverMessages[i].tMs-recording.serverMessages[0].tMs))<0.02),
    fastOffsetsVerified:fast.every((row,i)=>Math.abs(row.scheduledOffsetMs-base[i].scheduledOffsetMs/2)<0.02),
    slowOffsetsVerified:slow.every((row,i)=>Math.abs(row.scheduledOffsetMs-base[i].scheduledOffsetMs*2)<0.02),
    truncateCountResult:truncateCount.length,truncateBeforeMethodDiagnostics:detectReplayAnomalies(truncateBefore.map(row=>row.packet)),
    reorderDiagnostics:detectReplayAnomalies(reorder.map(row=>row.packet)),
    delayedOffsetsShift:delayInjection.map((row,i)=>round(row.scheduledOffsetMs-base[i].scheduledOffsetMs)),
    lateOffsetMs:round(postTerminal.at(-1).scheduledOffsetMs-base.at(-1).scheduledOffsetMs),
    lateDiagnostics:detectReplayAnomalies(postTerminal.map(row=>row.packet)),
    ordinaryDiagnostics:detectReplayAnomalies(packets),
    commentaryOnlyWronglyAccepted:detectReplayAnomalies([commentary,completed]).length===0,
    unrelatedTurnFinalWronglyAccepted:detectReplayAnomalies([{...final,params:{...final.params,turnId:'qa-unrelated-turn'}},completed]).length===0,
    failedTerminalWronglyAccepted:detectReplayAnomalies([final,{...completed,params:{...completed.params,turn:{id:turnId,status:'failed'}}}]).length===0,
    artificialLongSourceStallRetained:buildReplaySchedule(shiftedCapture)[1].scheduledOffsetMs-base[1].scheduledOffsetMs,
  },
  stdio:{timingRows,stdio1,stdio2,stdioFast,stdioSlow,stdioLate,wrongRequest},
};
await write('qa-readback.json',readback);
console.log(JSON.stringify({a4:{originalInitGapMs:firstSourceRequestBoundaryMs,pureLargestDeltaMs:round(maxRepeatDriftMs),pureMaxSourceDeviationMs:round(maxTargetDeviationMs),timingRows},a5:readback.A5},null,2));
