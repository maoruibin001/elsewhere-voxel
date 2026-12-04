import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = resolve(process.argv[2]);
const proof = join(root, 'proof');
const module = path => import(pathToFileURL(join(root, path)));
const { parseWireRecording } = await module('candidate-r1/server/mimi-sidecar/replay-provider.ts');
const { parseSidecarTraceLog, mergeTurnTrace } = await module('candidate-r1/tools/metrics/turn-trace.ts');
const { requestModelPlan } = await module('candidate-r1/src/command/planner/client.ts');
const read = name => readFile(join(proof, name), 'utf8');
const wireRecording = parseWireRecording(await read('source-fixture.wire.jsonl'));
const traceId = wireRecording.header.traceId;
const sidecarRecord = parseSidecarTraceLog(await read('source-sidecar-trace.jsonl'), traceId);
const browserMarks = JSON.parse(await read('source-client-marks-node.json'));
const browserTimeOriginEpochMs = Date.parse(sidecarRecord.receivedAtIso) - 20 - browserMarks[0].startTime;
const base = { traceId, sidecarRecord, wireRecording, browserMarks, browserTimeOriginEpochMs };
const mixed = structuredClone(wireRecording);
mixed.summary.traceId = 'qa-unrelated';
mixed.summary.requestId = 'qa-unrelated';
mixed.summary.receipt.turnId = 'qa-unrelated-turn';
mixed.messages.forEach(row => { row.traceId = 'qa-unrelated'; });
const mixedInner = structuredClone(wireRecording);
for (const row of mixedInner.messages) {
  if (row.message?.params?.turnId) row.message.params.turnId = 'qa-unrelated-turn';
  if (row.message?.params?.threadId) row.message.params.threadId = 'qa-unrelated-thread';
  if (row.message?.params?.turn?.id) row.message.params.turn.id = 'qa-unrelated-turn';
  if (row.message?.result?.turn?.id) row.message.result.turn.id = 'qa-unrelated-turn';
  if (row.message?.result?.thread?.id) row.message.result.thread.id = 'qa-unrelated-thread';
}
const idStripped = structuredClone(wireRecording);
delete idStripped.summary.receipt.turnId;
delete idStripped.summary.receipt.threadId;
const orphanTerminal = structuredClone(wireRecording);
orphanTerminal.messages = orphanTerminal.messages.filter(row => row.method !== 'turn/completed');
orphanTerminal.serverMessages = orphanTerminal.serverMessages.filter(row => row.method !== 'turn/completed');
const readback = {
  environment: 'Reprocessed historical local-synthetic wire and genuine Node client performance marks. Browser epoch injected for merger-only fixtures. No browser or real model.',
  cases: Object.fromEntries(Object.entries({
    control: base,
    originalMixedOuterTrace: { ...base, wireRecording: mixed },
    nestedForeignTurn: { ...base, wireRecording: mixedInner },
    strippedWireIds: { ...base, wireRecording: idStripped },
    missingWireTerminal: { ...base, wireRecording: orphanTerminal },
    onlyClientRequestStart: { ...base, browserMarks: browserMarks.filter(mark => mark.name.endsWith(':client-request-start')) },
    missingBrowserAnchor: { ...base, browserTimeOriginEpochMs: undefined },
    contradictoryWallClocks: { ...base, browserTimeOriginEpochMs: browserTimeOriginEpochMs + 30000 },
    explicitPersistenceFailure: { ...base, sidecarRecord: { ...sidecarRecord, traceWriteFailed: true } },
  }).map(([key, input]) => [key, mergeTurnTrace(input)])),
};
const stage = join(root, 'stage-a5-r1');
const identity = join(proof, 'local-empty-identity');
const impossible = join(proof, 'trace-parent-is-file');
await writeFile(impossible, 'test fixture');
Object.assign(process.env,{
  EW_MIMI_CODEX_HOME:identity, EW_MIMI_CODEX_BIN:join(proof,'isolated-replay-wrapper'),
  EW_MIMI_CODEX_PINNED_VERSION:'0.173.0', EW_MIMI_MODEL:'gpt-6.2-sol',
  EW_MIMI_LEDGER_PATH:join(proof,'a5-isolated-ledger.jsonl'), EW_MIMI_REPLAY_FILE:join(proof,'source-fixture.wire.jsonl'),
  EW_MIMI_TRACE_LOG_PATH:join(impossible,'trace.jsonl'),
});
const { createStageServer } = await module('stage-a5-r1/serve.mjs');
const server = await createStageServer(stage);
const oldFetch = globalThis.fetch;
try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const poster = (reqId, headers) => oldFetch(origin + '/api/model-plan', {
    method: 'POST', headers: { origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ requestId: reqId, input: '把门涂成蓝色' }),
  });
  const raw = async response => ({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  readback.stage = {
    origin,
    officialRewritesImportMap: !(await (await oldFetch(origin + '/')).text()).includes('@@IMPORTS@@'),
    genuineFrontEndHtml: (await readFile(join(stage, 'index.html'), 'utf8')).includes('<input id="command"'),
    plain: await raw(await poster('qa-a5-plain', { 'X-Elsewhere-Trace-Id': 'qa-a5-plain' })),
    stream: await raw(await poster('qa-a5-stream', { 'X-Elsewhere-Trace-Id': 'qa-a5-stream', Accept: 'application/x-ndjson' })),
  };
  readback.client = {};
  for (const variant of ['intact', 'wrong', 'missing']) {
    const id = 'qa-a5-client-' + variant;
    globalThis.fetch = async (url, init) => {
      const headers = new Headers(init.headers);
      headers.set('origin', origin);
      headers.set('sec-fetch-site', 'same-origin');
      const response = await oldFetch(new URL(url, origin), { ...init, headers });
      const result = new Headers(response.headers);
      if (variant === 'wrong') result.set('X-Elsewhere-Trace-Id', 'qa-foreign-response');
      if (variant === 'missing') result.delete('X-Elsewhere-Trace-Id');
      return new Response(response.body,{ status: response.status, headers: result });
    };
    const reply = await requestModelPlan(id, '把门涂成蓝色', { onPlanStage() {} });
    readback.client[variant] = { reply, marks: performance.getEntries().filter(mark => mark.name.startsWith('ew:turn:' + id + ':')).map(mark => mark.toJSON()) };
  }
} finally {
  globalThis.fetch = oldFetch;
  server.closeAllConnections();
  await new Promise(done => server.close(done));
}
await writeFile(join(proof, 'a5-independent.json'), JSON.stringify(readback,null,2) + '\n');
console.log(JSON.stringify({
  cases: Object.fromEntries(Object.entries(readback.cases).map(([key, value]) => [key, {
    complete:value.complete,synchronized:value.clockAlignment.synchronized,uncertaintyMs:value.clockAlignment.uncertaintyMs,
    permittedTiming:value.clockAlignment.crossSegmentTimingAllowed, diagnostic:value.diagnostics.map(x => x.code),
  }])),
  stage:readback.stage,
  client: Object.fromEntries(Object.entries(readback.client).map(([key,value]) => [key, value.reply.code])),
},null,2));
