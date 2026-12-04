import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';

const targetRoot = resolve(process.argv[2] ?? process.cwd());
const { createModelPlanHandler } = await import(join(targetRoot, 'server/mimi-sidecar/handler.ts'));
const { readLedgerSummary } = await import(join(targetRoot, 'server/mimi-sidecar/ledger.ts'));

async function makeFakeCodex(root, name) {
  const homeDir = join(root, `${name}-home`);
  const codexHome = join(root, `${name}-codex-home`);
  await mkdir(homeDir, { recursive: true });
  await mkdir(codexHome, { recursive: true });
  const bin = join(root, `${name}-codex.mjs`);
  const turnLog = join(root, `${name}-turns.jsonl`);
  await writeFile(
    bin,
    `#!${process.execPath}\n` +
      `import { appendFileSync } from 'node:fs';\n` +
      `import { createInterface } from 'node:readline';\n` +
      `const turnLog = ${JSON.stringify(turnLog)};\n` +
      `if (process.argv.includes('--version')) { process.stdout.write('codex-cli 0.173.0\\n'); process.exit(0); }\n` +
      `const send = v => process.stdout.write(JSON.stringify(v) + '\\n');\n` +
      `for await (const line of createInterface({ input: process.stdin })) {\n` +
      `  const { id, method, params } = JSON.parse(line);\n` +
      `  if (method === 'initialize') send({ id, result: { userAgent: 'codex-cli/0.173.0 (macos)' } });\n` +
      `  else if (method === 'account/read') send({ id, result: { account: { type: 'chatgpt' } } });\n` +
      `  else if (method === 'thread/start') send({ id, result: { model: params.model, modelProvider: 'openai', cwd: params.cwd, serviceTier: params.serviceTier, approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false }, thread: { id: 't1', ephemeral: true } } });\n` +
      `  else if (method === 'turn/start') {\n` +
      `    appendFileSync(turnLog, JSON.stringify({ requestId: params.clientUserMessageId }) + '\\n');\n` +
      `    send({ id, result: { turn: { id: 'turn-' + params.clientUserMessageId } } });\n` +
      `    send({ method: 'item/completed', params: { threadId: params.threadId, turnId: 'turn-' + params.clientUserMessageId, item: { type: 'agentMessage', phase: 'final_answer', text: JSON.stringify({ action: 'paint-door', color: '#315ebf', message: null }) } } });\n` +
      `    send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'turn-' + params.clientUserMessageId, status: 'completed', model: params.model } } });\n` +
      `  }\n` +
      `}\n`,
    'utf8',
  );
  await chmod(bin, 0o700);
  async function countTurns() {
    try {
      const raw = await readFile(turnLog, 'utf8');
      return raw.trim().split('\n').filter(Boolean).length;
    } catch {
      return 0;
    }
  }
  return { homeDir, codexHome, bin, countTurns };
}

async function postPlan(env, requestId, input = '把门涂成蓝色') {
  const handler = createModelPlanHandler(env);
  const payload = Buffer.from(JSON.stringify({ requestId, input }), 'utf8');
  const req = Readable.from([payload]);
  req.method = 'POST';
  req.url = '/api/model-plan';
  req.headers = { 'content-type': 'application/json' };
  req.socket = { destroyed: false };
  let statusCode = 200;
  const chunks = [];
  const emitter = new EventEmitter();
  const res = Object.assign(emitter, {
    destroyed: false,
    writeHead(status) { statusCode = status; return res; },
    write(chunk) { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')); return true; },
    end(chunk) {
      if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
      emitter.emit('close');
      return res;
    },
  });
  await handler(req, res);
  return { status: statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
}

const work = await realpath(await mkdtemp(join(tmpdir(), 'a6-r3-probe-')));
const results = [];
let failed = 0;

async function runCase(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, pass: true, ...detail });
  } catch (err) {
    failed++;
    results.push({ name, pass: false, error: err instanceof Error ? err.message : String(err) });
  }
}

try {
  // Prepare a real 19-limit ledger with 1 completed synthetic turn (remainingCalls=0)
  const fx = await makeFakeCodex(work, 'base');
  const baseLedger = join(work, 'base-ledger.jsonl');
  const baseEnv = {
    PATH: process.env.PATH,
    HOME: fx.homeDir,
    EW_MIMI_CODEX_HOME: fx.codexHome,
    EW_MIMI_CODEX_BIN: fx.bin,
    EW_MIMI_MODEL: 'gpt-6.2-sol',
    EW_MIMI_LEDGER_PATH: baseLedger,
    EW_MIMI_LEDGER_BUDGET: '19',
  };
  const first = await postPlan(baseEnv, 'legit-at-limit');
  assert.equal(first.status, 200);
  assert.equal(await fx.countTurns(), 1);
  const baseLines = (await readFile(baseLedger, 'utf8')).trim().split('\n');
  assert.equal(JSON.parse(baseLines[0]).kind, 'historical-seed');

  // 1. Missing historical seed on non-empty ledger (the exact QA-A6-R3 counterexample)
  await runCase('ce1-missing-seed-nonempty-ledger', async () => {
    const fx1 = await makeFakeCodex(work, 'ce1');
    const ledger = join(work, 'ce1-missing-seed.jsonl');
    await writeFile(ledger, baseLines.slice(1).join('\n') + '\n', 'utf8');
    const env = { ...baseEnv, HOME: fx1.homeDir, EW_MIMI_CODEX_HOME: fx1.codexHome, EW_MIMI_CODEX_BIN: fx1.bin, EW_MIMI_LEDGER_PATH: ledger };
    const res = await postPlan(env, 'new-after-lost-seed');
    const turns = await fx1.countTurns();
    assert.equal(res.status, 503, `expected 503 got ${res.status} (${JSON.stringify(res.body)})`);
    assert.equal(res.body.code, 'MODEL_PLAN_LEDGER_SEED_INVALID');
    assert.equal(turns, 0);
    assert.throws(() => readLedgerSummary(ledger, 19), { code: 'MODEL_PLAN_LEDGER_SEED_INVALID', status: 503 });
    return { status: res.status, code: res.body.code, turns };
  });

  // 2. Duplicate historical seed
  await runCase('ce2-duplicate-seed', async () => {
    const fx2 = await makeFakeCodex(work, 'ce2');
    const ledger = join(work, 'ce2-dup-seed.jsonl');
    await writeFile(ledger, [baseLines[0], baseLines[0], ...baseLines.slice(1)].join('\n') + '\n', 'utf8');
    const env = { ...baseEnv, HOME: fx2.homeDir, EW_MIMI_CODEX_HOME: fx2.codexHome, EW_MIMI_CODEX_BIN: fx2.bin, EW_MIMI_LEDGER_PATH: ledger };
    const res = await postPlan(env, 'new-dup-seed');
    const turns = await fx2.countTurns();
    assert.equal(res.status, 503, `expected 503 got ${res.status}`);
    assert.equal(res.body.code, 'MODEL_PLAN_LEDGER_SEED_INVALID');
    assert.equal(turns, 0);
    return { status: res.status, code: res.body.code, turns };
  });

  // 3. Out-of-order historical seed (placed after call-reserved)
  await runCase('ce3-out-of-order-seed', async () => {
    const fx3 = await makeFakeCodex(work, 'ce3');
    const ledger = join(work, 'ce3-ooo-seed.jsonl');
    await writeFile(ledger, [baseLines[1], baseLines[0], ...baseLines.slice(2)].join('\n') + '\n', 'utf8');
    const env = { ...baseEnv, HOME: fx3.homeDir, EW_MIMI_CODEX_HOME: fx3.codexHome, EW_MIMI_CODEX_BIN: fx3.bin, EW_MIMI_LEDGER_PATH: ledger };
    const res = await postPlan(env, 'new-ooo-seed');
    const turns = await fx3.countTurns();
    assert.equal(res.status, 503, `expected 503 got ${res.status}`);
    assert.equal(res.body.code, 'MODEL_PLAN_LEDGER_SEED_INVALID');
    assert.equal(turns, 0);
    return { status: res.status, code: res.body.code, turns };
  });

  // 4. Bound config mismatch: tampered historical count (0 instead of 18 while pending_reconciliation)
  await runCase('ce4-tampered-seed-count-mismatch', async () => {
    const fx4 = await makeFakeCodex(work, 'ce4');
    const ledger = join(work, 'ce4-bad-count.jsonl');
    const badSeed = { ...JSON.parse(baseLines[0]), count: 0 };
    await writeFile(ledger, [JSON.stringify(badSeed), ...baseLines.slice(1)].join('\n') + '\n', 'utf8');
    const env = { ...baseEnv, HOME: fx4.homeDir, EW_MIMI_CODEX_HOME: fx4.codexHome, EW_MIMI_CODEX_BIN: fx4.bin, EW_MIMI_LEDGER_PATH: ledger };
    const res = await postPlan(env, 'new-bad-count');
    const turns = await fx4.countTurns();
    assert.equal(res.status, 503, `expected 503 got ${res.status}`);
    assert.equal(res.body.code, 'MODEL_PLAN_LEDGER_SEED_INVALID');
    assert.equal(turns, 0);
    return { status: res.status, code: res.body.code, turns };
  });

  // 5. Unverified reconciled seed (missing reconciliationSource / reconciledAtIso)
  await runCase('ce5-unverified-reconciled-seed', async () => {
    const fx5 = await makeFakeCodex(work, 'ce5');
    const ledger = join(work, 'ce5-unverified-reconciled.jsonl');
    const badSeed = { ...JSON.parse(baseLines[0]), count: 0, reconciliationStatus: 'reconciled', reconciledAtIso: null };
    await writeFile(ledger, [JSON.stringify(badSeed), ...baseLines.slice(1)].join('\n') + '\n', 'utf8');
    const env = { ...baseEnv, HOME: fx5.homeDir, EW_MIMI_CODEX_HOME: fx5.codexHome, EW_MIMI_CODEX_BIN: fx5.bin, EW_MIMI_LEDGER_PATH: ledger };
    const res = await postPlan(env, 'new-unverified-reconciled');
    const turns = await fx5.countTurns();
    assert.equal(res.status, 503, `expected 503 got ${res.status}`);
    assert.equal(res.body.code, 'MODEL_PLAN_LEDGER_SEED_INVALID');
    assert.equal(turns, 0);
    return { status: res.status, code: res.body.code, turns };
  });
} finally {
  await rm(work, { recursive: true, force: true });
}

console.log(JSON.stringify({ targetRoot, failed, results }, null, 2));
process.exit(failed === 0 ? 0 : 1);
