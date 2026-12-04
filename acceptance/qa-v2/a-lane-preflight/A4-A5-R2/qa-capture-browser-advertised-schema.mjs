#!/usr/bin/env node
/**
 * Official-stage ordinary-browser-entry Chrome trace capture tool for K0-A5 R2.
 *
 * Uses the fixed product stage server (`<stage>/serve.mjs` -> `createStageServer`),
 * which rewrites `@@IMPORTS@@`, mounts `/sdk/` and `/modules/`, and serves `/api/model-plan`
 * wired to the isolated synthetic/replay Codex fixture (0 real model calls).
 *
 * Interacts ONLY with the ordinary composer `#command` (accessible label「世界指令」)
 * and `#send` submit button — never falling back to unrelated inputs.
 *
 * Usage:
 *   node tools/metrics/capture-browser-turn-trace.mjs \
 *     --stage <official-stage-dir> \
 *     --out <isolated-output-dir> \
 *     [--prompt "把门涂成蓝色"] \
 *     [--codex-bin <synthetic-or-replay-bin>] \
 *     [--replay-file <wire.jsonl>]
 */
import { chmod, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseWireRecording } from '../../server/mimi-sidecar/replay-provider.ts';
import { mergeTurnTrace, parseSidecarTraceLog, toChromeTraceEvents } from './turn-trace.ts';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith('--')) {
      args[key.slice(2)] = argv[i + 1];
      i++;
    }
  }
  return args;
}

async function createDefaultSyntheticCodex(outDir) {
  const bin = join(outDir, 'synthetic-codex-browser-fixture.mjs');
  await writeFile(
    bin,
    '#!' + process.execPath + '\n' + `
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
if (process.argv.includes('--version')) {
  process.stdout.write('codex-cli 0.173.0\\n');
  process.exit(0);
}
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') {
    await wait(20);
    send({ id, result: { userAgent: 'codex-cli/0.173.0', codexHome: '/tmp', platformFamily: 'unix', platformOs: 'macos' } });
  } else if (method === 'account/read') {
    await wait(10);
    send({ id, result: { account: { type: 'chatgpt' } } });
  } else if (method === 'thread/start') {
    await wait(10);
    send({
      id,
      result: {
        model: params.model,
        modelProvider: 'openai',
        cwd: params.cwd,
        serviceTier: params.serviceTier,
        approvalPolicy: 'never',
        sandbox: { type: 'readOnly', networkAccess: false },
        thread: { id: 'browser-qa-thread', ephemeral: true },
      },
    });
  } else if (method === 'turn/start') {
    await wait(15);
    send({ id, result: { turn: { id: 'browser-qa-turn', serviceTier: params.serviceTier ?? 'default' } } });
    await wait(20);
    send({ method: 'item/started', params: { threadId: params.threadId, turnId: 'browser-qa-turn', item: { type: 'reasoning' } } });
    const text = JSON.stringify({ action: 'paint-door', color: '#315ebf', message: null, structure: null, query: null, water: null });
    await wait(25);
    send({ method: 'item/agentMessage/delta', params: { threadId: params.threadId, turnId: 'browser-qa-turn', delta: text } });
    await wait(20);
    send({ method: 'item/completed', params: { threadId: params.threadId, turnId: 'browser-qa-turn', item: { type: 'agentMessage', phase: 'final_answer', text } } });
    await wait(15);
    send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'browser-qa-turn', status: 'completed', model: params.model, serviceTier: params.serviceTier ?? 'default' } } });
  }
}
`,
    'utf8',
  );
  await chmod(bin, 0o700);
  return bin;
}

const opts = parseArgs(process.argv.slice(2));
const stageDir = resolve(opts.stage || opts.dist || 'stage');
const outDir = resolve(opts.out || '.runtime-cache/browser-turn-trace-out');
const promptText = opts.prompt || '把门涂成蓝色';
await mkdir(outDir, { recursive: true });

const servePath = join(stageDir, 'serve.mjs');
const mountsPath = join(stageDir, 'mounts.json');
await stat(servePath);
await stat(mountsPath);

const identityDir = join(outDir, 'empty-codex-home');
const wireDir = join(outDir, 'wire');
const sidecarTracePath = join(outDir, 'sidecar-trace.jsonl');
const ledgerPath = join(outDir, 'ledger.jsonl');
await mkdir(identityDir, { recursive: true });
await mkdir(wireDir, { recursive: true });

const codexBin = opts['codex-bin'] ? resolve(opts['codex-bin']) : await createDefaultSyntheticCodex(outDir);
Object.assign(process.env, {
  EW_MIMI_CODEX_HOME: identityDir,
  EW_MIMI_CODEX_BIN: codexBin,
  EW_MIMI_MODEL: 'gpt-6.2-sol',
  EW_MIMI_CODEX_PINNED_VERSION: '0.173.0',
  EW_MIMI_WIRE_LOG_DIR: wireDir,
  EW_MIMI_TRACE_LOG_PATH: sidecarTracePath,
  EW_MIMI_LEDGER_PATH: ledgerPath,
  ...(opts['replay-file'] ? { EW_MIMI_REPLAY_FILE: resolve(opts['replay-file']) } : {}),
});

const { createStageServer } = await import(pathToFileURL(servePath).href);
const server = await createStageServer(stageDir);
await new Promise(done => server.listen(0, '127.0.0.1', done));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

let browser;
try {
  // Preflight: verify official stage server rewrites @@IMPORTS@@ and serves real #command composer.
  const rootHtml = await (await fetch(baseUrl)).text();
  if (rootHtml.includes('@@IMPORTS@@')) {
    throw new Error('Stage root HTML still contains unrewritten @@IMPORTS@@.');
  }
  if (!rootHtml.includes('<input id="command"')) {
    throw new Error('Stage root HTML does not contain ordinary composer <input id="command">.');
  }

  const { chromium } = await import('playwright');
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--use-gl=angle'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const logs = [];
  page.on('pageerror', err => logs.push({ type: 'pageerror', message: err.message }));
  page.on('console', msg => { if (msg.type() === 'error' || msg.type() === 'warning') logs.push({ type: msg.type(), message: msg.text() }); });
  try {
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => typeof window.elsewhereTurnTraceSnapshot === 'function', { timeout: 30_000 });

  // Strictly target the ordinary composer `#command` (accessible name「世界指令」) and `#send`.
  const commandInput = page.locator('#command');
  const sendButton = page.locator('#send');
  await commandInput.waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => {
    const input = document.getElementById('command');
    const btn = document.getElementById('send');
    return Boolean(input && !input.disabled && btn && !btn.disabled);
  }, { timeout: 30_000 });

  // Ordinary route controls only. Seed a real house before painting a real target.
  const scene = page.locator('#scene-settings-toggle');
  const advanced = page.locator('#model-settings > summary');
  const lane = page.locator('#command-route');
  await scene.click();
  await advanced.click();
  await lane.selectOption('local');
  await scene.click();
  await commandInput.fill('创造一个小屋');
  await sendButton.click();
  await page.locator('#messages').getByText(/小屋 1已经建好/).waitFor({state:'visible',timeout:10000});
  await scene.click();
  if (!(await lane.isVisible())) await advanced.click();
  await lane.selectOption('codex');
  await scene.click();
  const networkReply = page.waitForResponse(res => res.url().endsWith('/api/model-plan') && res.request().method() === 'POST');
  await commandInput.fill(promptText);
  await sendButton.click();
  const reply = await networkReply;
  const traceId = await reply.headerValue('x-elsewhere-trace-id');
  if (!traceId) throw new Error('missing ordinary HTTP trace header');
  await page.waitForFunction(id => window.elsewhereTurnTraceSnapshot(id)?.marks?.some(m => m.name === 'ew:turn:' + id + ':finalized'), traceId, {timeout:30000});
  const httpRecord = {traceId,status:reply.status(),body:await reply.text(),requestJson:reply.request().postDataJSON()};
  await writeFile(join(outDir,'ordinary-http.json'),JSON.stringify(httpRecord,null,2)+'\n');
  const snapshot = await page.evaluate(id => window.elsewhereTurnTraceSnapshot(id), traceId);

  const sidecarRecord = parseSidecarTraceLog(await readFile(sidecarTracePath, 'utf8'), traceId);
  const wireFiles = (await readdir(wireDir)).filter(f => f.startsWith(`${traceId}-`) && f.endsWith('.wire.jsonl'));
  const wireRecording = wireFiles.length > 0
    ? parseWireRecording(await readFile(join(wireDir, wireFiles[0]), 'utf8'))
    : undefined;

  const merged = mergeTurnTrace({
    traceId,
    browserMarks: snapshot.marks,
    browserTimeOriginEpochMs: snapshot.timeOriginEpochMs ?? undefined,
    sidecarRecord,
    wireRecording,
  });
  const chrome = toChromeTraceEvents(merged);

  await writeFile(join(outDir, 'browser-turn-trace.snapshot.json'), JSON.stringify(snapshot, null, 2) + '\n');
  await writeFile(join(outDir, 'browser-turn-trace.merged.json'), JSON.stringify(merged, null, 2) + '\n');
  await writeFile(join(outDir, 'browser-turn-trace.chrome.json'), JSON.stringify(chrome, null, 2) + '\n');

  console.log(JSON.stringify({
    stageDir,
    traceId,
    complete: merged.complete,
    linkedSegments: merged.linkedSegments,
    clockAlignment: merged.clockAlignment,
    diagnostics: merged.diagnostics,
    browserMarkCount: snapshot.marks.length,
    chromeEventCount: chrome.traceEvents.length,
    outDir,
  }, null, 2));

  if (!merged.complete || !merged.clockAlignment.synchronized) {
    process.exitCode = 1;
  }
  } finally {
    const obs = await page.evaluate(() => ({
      body: document.body.innerText.slice(0, 1600), gpu: Boolean(navigator.gpu),
      renderer: document.getElementById('world')?.dataset,
      visibleInputEnabled: !document.getElementById('command')?.disabled,
    })).catch(err => ({error: err.message}));
    await writeFile(join(outDir, 'qa-diagnostic-page.json'), JSON.stringify({version: browser.version(), obs, logs}, null, 2) + '\n');
    await page.screenshot({path:join(outDir,'qa-diagnostic-page.png')}).catch(() => undefined);
  }
} finally {
  if (browser) await browser.close();
  server.closeAllConnections();
  await new Promise(done => server.close(done));
}
