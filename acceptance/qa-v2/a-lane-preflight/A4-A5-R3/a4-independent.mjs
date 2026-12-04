import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.argv[2]);
const proof = join(root, 'proof');
const source = join(root, 'candidate');
const stage = resolve(process.argv[3]);
const file = join(proof, 'source-fixture.wire.jsonl');
const runner = join(source, 'tools/metrics/replay-codex-bin.ts');
const identity = join(proof, 'local-empty-identity');
await mkdir(identity, { recursive: true });
const importFrom = path => import(pathToFileURL(path));
const api = await importFrom(join(source, 'server/mimi-sidecar/replay-provider.ts'));
const { readCodexConfig } = await importFrom(join(source, 'server/mimi-sidecar/config.ts'));
const { assertCodexCliVersion } = await importFrom(join(source, 'server/mimi-sidecar/version-guard.ts'));
const options = (options, recording = file) => ({
  EW_MIMI_REPLAY_FILE: recording,
  EW_MIMI_REPLAY_OPTIONS: JSON.stringify(options),
});
const readback = {
  root,
  candidate: 'V16 d85256827169d3d94e91296aeed10276f79b841f + frozen A2R3 A3R1 A6R2 A4R3 A5R3 stack',
  network: 'Official fixed stage server bound to ephemeral loopback; absolute local replay executable; no real provider',
};
const sha = buffer => createHash('sha256').update(buffer).digest('hex');
const wrapper = join(proof, 'isolated-replay-wrapper');
const wrapperCalls = join(proof, 'isolated-wrapper-calls.txt');
await writeFile(wrapperCalls, '');
await writeFile(wrapper, '#!/bin/sh\nprintf "%s\\n" "$1" >> ' + JSON.stringify(wrapperCalls) +
  '\nexec ' + JSON.stringify(process.execPath) + ' ' + JSON.stringify(runner) + ' "$@"\n', { mode: 0o700 });
const localEnv = {
  PATH: '/usr/bin:/bin',
  TMPDIR: proof,
  EW_MIMI_CODEX_HOME: identity,
  EW_MIMI_CODEX_BIN: wrapper,
  EW_MIMI_CODEX_PINNED_VERSION: '0.173.0',
  EW_MIMI_MODEL: 'gpt-6.2-sol',
  EW_MIMI_LEDGER_PATH: join(proof, 'isolated-ledger.jsonl'),
  ...options({ speedMultiplier: 1 }),
};
const run = (args, input = '', env = options({ speedMultiplier: 0 })) => {
  const { status, signal, stdout, stderr, error } = spawnSync(process.execPath, [runner, ...args], {
    input,
    encoding: 'utf8',
    env,
    timeout: 3500,
  });
  return { status, signal, stdout, stderr, ...(error ? { spawnError: String(error) } : {}) };
};
const lines = packets => packets.map(value => JSON.stringify(value)).join('\n') + '\n';
const messages = reply => reply.stdout.trim().split('\n').filter(Boolean).map(JSON.parse);
const wireText = await readFile(file, 'utf8');
const recording = api.parseWireRecording(wireText);
const packets = recording.serverMessages.map(row => row.message);
const expected = { threadId: recording.summary.receipt.threadId, turnId: recording.summary.receipt.turnId };
const finalIndex = packets.findIndex(row => row.method === 'item/completed');
const doneIndex = packets.findIndex(row => row.method === 'turn/completed');
const mutate = (index, change) => packets.map((packet, position) => {
  const cloned = structuredClone(packet);
  if (position === index) change(cloned);
  return cloned;
});
readback.fixture = { sha256: sha(wireText), expected, finalIndex, doneIndex };
readback.sem = Object.fromEntries(Object.entries({
  valid: packets,
  commentary: mutate(finalIndex, packet => { packet.params.item.phase = 'commentary'; }),
  foreignFinal: mutate(finalIndex, packet => { packet.params.turnId = 'qa-other-turn'; }),
  missingTurnOnFinal: mutate(finalIndex, packet => { delete packet.params.turnId; }),
  missingThreadOnFinal: mutate(finalIndex, packet => { delete packet.params.threadId; }),
  terminalFailed: mutate(doneIndex, packet => { packet.params.turn.status = 'failed'; }),
  missingThreadOnTerminal: mutate(doneIndex, packet => { delete packet.params.threadId; }),
  missingTurnOnTerminal: mutate(doneIndex, packet => { delete packet.params.turn.id; }),
  foreignTerminal: mutate(doneIndex, packet => { packet.params.turn.id = 'qa-other-turn'; }),
  duplicateTerminal: [...packets, packets[doneIndex]],
  reorderedTerminal: packets.toSpliced(finalIndex, 2, packets[doneIndex], packets[finalIndex]),
}).map(([name, sample]) => [name, api.detectReplayAnomalies(sample, expected)]));
const sample = async schedule => {
  const seen = [];
  for await (const event of api.replayWireStream(schedule)) {
    seen.push({ sourceSeq: event.sourceSeq, method: event.packet.method, expected: event.scheduledOffsetMs, actual: event.actualOffsetMs });
  }
  return seen;
};
const baseline = api.buildReplaySchedule(recording);
const lateDelta = packets.findIndex(packet => packet.method === 'item/agentMessage/delta');
const localStageA = await sample(baseline);
const localStageB = await sample(baseline);
const fast = api.buildReplaySchedule(recording, { speedMultiplier: 2 });
const slow = api.buildReplaySchedule(recording, { speedMultiplier: 0.5 });
const injectedDelay = api.buildReplaySchedule(recording, { lateDelay: { index: lateDelta, extraDelayMs: 67 } });
const injectedLate = api.buildReplaySchedule(recording, { latePostTerminal: { delayMs: 61, packet: packets[lateDelta] } });
const truncated = api.buildReplaySchedule(recording, { truncateBeforeMethod: 'turn/completed' });
readback.scheduler = {
  maxima: {
    driftMs: Math.max(...localStageA.map((item, index) => Math.abs(item.actual - localStageB[index].actual))),
    fastRoundingErrorMs: Math.max(...fast.map((item, index) => Math.abs(item.scheduledOffsetMs - baseline[index].scheduledOffsetMs / 2))),
    slowRoundingErrorMs: Math.max(...slow.map((item, index) => Math.abs(item.scheduledOffsetMs - baseline[index].scheduledOffsetMs * 2))),
  },
  scheduleDuration: baseline.at(-1).scheduledOffsetMs,
  delaysMs: injectedDelay.map((item, index) => item.scheduledOffsetMs - baseline[index].scheduledOffsetMs),
  lateOffsetMs: injectedLate.at(-1).scheduledOffsetMs - baseline.at(-1).scheduledOffsetMs,
  lateDiagnostics: api.detectReplayAnomalies(injectedLate.map(item => item.packet), expected),
  truncatedDiagnostics: api.detectReplayAnomalies(truncated.map(item => item.packet), expected),
  localStageA,
  localStageB,
};
const init = { id: 201, method: 'initialize' };
const mismatched = { id: 202, method: 'thread/start', params: { cwd: root } };
const correct = { id: 203, method: 'account/read' };
const methodMissing = { id: 204 };
readback.cli = {
  unsetVersion: run(['--version'], '', {}),
  version: run(['--version']),
  mistimed: run([], lines([init, mismatched, correct])),
  methodMissing: run([], lines([init, methodMissing])),
};
const orphanPath = join(proof, 'local-missing-request.wire.jsonl');
await writeFile(orphanPath, wireText.trim().split('\n').filter(line => {
  const item = JSON.parse(line);
  return !(item.direction === 'client->codex' && item.method === 'account/read');
}).join('\n') + '\n');
readback.cli.orphanReply = run([], lines([init, mismatched]), options({ speedMultiplier: 0 }, orphanPath));
const validConfig = readCodexConfig(localEnv);
readback.guard = {
  validatedReplayVariables: Object.keys(validConfig.replay),
  actual: await assertCodexCliVersion(validConfig.pinnedCodexVersion, validConfig.binary, localEnv, undefined, validConfig.replay),
};
readback.configuration = Object.fromEntries(Object.entries({
  wrongShape: { ...localEnv, ...options({ reorder: {} }) },
  badSpeed: { ...localEnv, ...options({ speedMultiplier: -1 }) },
  orphanWire: { ...localEnv, ...options({ speedMultiplier: 0 }, orphanPath) },
}).map(([key, env]) => {
  try { return [key, { accepted: !!readCodexConfig(env).replay }]; }
  catch (error) { return [key, { accepted: false, code: error.code, status: error.status }]; }
}));
readback.guardCalls = (await readFile(wrapperCalls, 'utf8')).trim().split('\n').filter(Boolean);
await writeFile(wrapperCalls, '');
for (const [key, value] of Object.entries(localEnv)) process.env[key] = value;
const { createStageServer } = await importFrom(join(stage, 'serve.mjs'));
const server = await createStageServer(stage);
try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const fetchRaw = async (path, init) => {
    const response = await fetch(origin + path, { ...init, signal: AbortSignal.timeout(3500) });
    const body = await response.text();
    return { status: response.status, headers: Object.fromEntries(response.headers), body };
  };
  const game = await fetchRaw('/game.mjs');
  const status = await fetchRaw('/api/model-plan/status');
  const normal = await fetchRaw('/api/model-plan', {
    method: 'POST',
    headers: { origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'qa-a4-r3-ordinary-plan', input: '把门涂成蓝色' }),
  });
  const collectStream = async requestId => {
    const response = await fetch(origin + '/api/model-plan', {
      method: 'POST',
      headers: { origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', accept: 'application/x-ndjson' },
      signal: AbortSignal.timeout(3500),
      body: JSON.stringify({ requestId, input: '把门涂成蓝色' }),
    });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const events = [];
    let remainder = '';
    let firstStageTime;
    let body = '';
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      const timestamp = performance.now();
      const chunk = decoder.decode(value,{stream:true});
      body += chunk;
      remainder += chunk;
      let newline;
      while ((newline=remainder.indexOf('\n'))>=0) {
        const line=remainder.slice(0,newline);
        remainder=remainder.slice(newline+1);
        if (!line) continue;
        const packet = JSON.parse(line);
        if (firstStageTime === undefined && packet.kind === 'plan-stage') firstStageTime = timestamp;
        events.push({
          name: packet.event?.stage ?? packet.kind,
          timestamp,
          sinceFirstStageMs: firstStageTime === undefined ? null : timestamp-firstStageTime,
          status: packet.status,
          trace: packet.requestId ?? packet.body?.requestId,
        });
      }
    }
    return {status:response.status, headers:Object.fromEntries(response.headers), body, events};
  };
  const streamed = await collectStream('qa-a4-r3-ordinary-stream-1');
  const repeat = await collectStream('qa-a4-r3-ordinary-stream-2');
  const stageDrift = streamed.events.map((item,index)=>({
    one:item.name,two:repeat.events[index]?.name,absoluteDriftMs:typeof item.sinceFirstStageMs==='number' && typeof repeat.events[index]?.sinceFirstStageMs==='number' ? Math.abs(item.sinceFirstStageMs-repeat.events[index].sinceFirstStageMs) : null,
  }));
  readback.normalSidecarRepeat = { repeat, stageDrift };
  readback.stage = { origin, sameStageSourceSha: sha(game.body), gameStatus: game.status, status, normal, streamed,
    wrapperCalls: (await readFile(wrapperCalls, 'utf8')).trim().split('\n').filter(Boolean),
  };
} finally {
  server.closeAllConnections();
  await new Promise(done => server.close(done));
}
readback.observations = {
  initialWrongMethodNowRejected: messages(readback.cli.mistimed).find(packet => packet.id === 202)?.error?.data?.kind === 'replay-rpc-method-mismatch',
  correctMethodAfterMismatchStillProducesAccount: !!messages(readback.cli.mistimed).find(packet => packet.id === 203)?.result?.account,
  idWithoutMethodReceivesAccount: !!messages(readback.cli.methodMissing).find(packet => packet.id === 204)?.result?.account,
  orphanResponseServedAsWrongMethod: !!messages(readback.cli.orphanReply).find(packet => packet.id === 202)?.result?.account,
};
await writeFile(join(proof, 'a4-independent.json'), JSON.stringify(readback, null, 2) + '\n');
assert.equal(readback.cli.version.status, 0);
assert.equal(readback.observations.initialWrongMethodNowRejected, true);
assert.equal(readback.observations.correctMethodAfterMismatchStillProducesAccount, true);
assert.equal(readback.observations.idWithoutMethodReceivesAccount,false);
assert.equal(readback.observations.orphanResponseServedAsWrongMethod,false);
assert.equal(readback.configuration.wrongShape.accepted,false);
assert.equal(readback.configuration.orphanWire.accepted,false);
assert.equal(readback.stage.normal.status,200);
assert.equal(JSON.parse(readback.stage.normal.body).ok,true);
for (const run of [readback.stage.streamed,readback.normalSidecarRepeat.repeat]) {
  assert.equal(run.status,200);
  assert.ok(run.events.some(event => event.name==='reasoning'));
  assert.ok(run.events.some(event => event.name==='drafting'));
  assert.equal(run.events.at(-1).status,200);
}
assert.ok(readback.normalSidecarRepeat.stageDrift.every(item => item.one===item.two));
console.log(JSON.stringify({
  candidate: readback.candidate, schedulerMaxima: readback.scheduler.maxima,
  semanticKinds: Object.fromEntries(Object.entries(readback.sem).map(([k, v]) => [k, v.map(x => x.kind)])),
  guard: readback.guard, guardCalls: readback.guardCalls, configuration: readback.configuration,
  stage: readback.stage, observations: readback.observations,
}, null, 2));
