import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test, { type TestContext } from 'node:test';
import { PlanningError } from './errors.ts';
import {
  createModelPlanHandler,
  type ModelPlanHandlerDependencies,
  type ModelPlanReceipt,
  type RunModelPlanFn,
} from './handler.ts';
import {
  acquireLedgerSlot,
  DEFAULT_VOXEL_BUDGET_LIMIT,
  HISTORICAL_PRE_K0_CALLS,
  HISTORICAL_RECONCILIATION_PENDING,
  LEDGER_SEED_INTEGRITY_ERROR_CODE,
  markLedgerTurnDispatched,
  MAX_APPROVED_VOXEL_BUDGET_LIMIT,
  readLedgerConfig,
  readLedgerSummary,
  releaseLedgerCall,
  resolveDefaultLedgerPath,
  type LedgerRecord,
} from './ledger.ts';

interface SyntheticFixtureOptions {
  readonly badThreadRoute?: boolean;
  readonly failTurnStart?: boolean;
  readonly turnDelayMs?: number;
}

async function makeSyntheticFixture(t: TestContext, opts: SyntheticFixtureOptions = {}) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'elsewhere-loop-a6-test-')));
  const homeDir = join(dir, 'home');
  const codexHome = join(dir, 'codex-home');
  await mkdir(homeDir, { recursive: true });
  await mkdir(codexHome, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true }));

  const turnLog = join(dir, 'turns.jsonl');
  const bin = join(dir, 'codex-synthetic-fixture.mjs');
  await writeFile(
    bin,
    '#!' + process.execPath + '\n' + `
      import { appendFileSync } from 'node:fs';
      import { createInterface } from 'node:readline';
      import { setTimeout as sleep } from 'node:timers/promises';
      const opts = ${JSON.stringify(opts)};
      const turnLog = ${JSON.stringify(turnLog)};
      const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        if (method === 'initialize') {
          send({ id, result: { userAgent: 'codex-cli/0.173.0 (macos)' } });
        } else if (method === 'account/read') {
          send({ id, result: { account: { type: 'chatgpt' } } });
        } else if (method === 'thread/start') {
          send({
            id,
            result: {
              model: opts.badThreadRoute ? 'unexpected-model' : params.model,
              modelProvider: 'openai',
              cwd: params.cwd,
              serviceTier: params.serviceTier,
              approvalPolicy: 'never',
              sandbox: { type: 'readOnly', networkAccess: false },
              thread: { id: 'loop-a6-thread', ephemeral: true },
            },
          });
        } else if (method === 'turn/start') {
          appendFileSync(turnLog, JSON.stringify({ requestId: params.clientUserMessageId, at: Date.now() }) + '\\n');
          if (opts.turnDelayMs) await sleep(opts.turnDelayMs);
          if (opts.failTurnStart) {
            send({ id, error: { code: -32000, message: 'synthetic turn start failure' } });
            continue;
          }
          const turnId = 'loop-a6-turn-' + params.clientUserMessageId;
          send({ id, result: { turn: { id: turnId } } });
          const text = JSON.stringify({ action: 'paint-door', color: '#cb9129', message: null });
          send({ method: 'item/completed', params: { threadId: params.threadId, turnId, item: { type: 'agentMessage', phase: 'final_answer', text } } });
          send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: turnId, status: 'completed', model: params.model } } });
        }
      }
    `,
    'utf8',
  );
  await chmod(bin, 0o700);

  async function countTurns(): Promise<number> {
    try {
      const raw = await readFile(turnLog, 'utf8');
      return raw.trim().split('\n').filter(Boolean).length;
    } catch {
      return 0;
    }
  }

  return {
    dir,
    homeDir,
    codexHome,
    bin,
    ledgerPath: join(dir, 'voxel-ledger.jsonl'),
    countTurns,
  };
}

function makeInProcessHandler(env: NodeJS.ProcessEnv, deps?: ModelPlanHandlerDependencies) {
  const handler = createModelPlanHandler(env, deps);
  return {
    async post(requestId: string, input = '把门涂成黄色') {
      const payload = Buffer.from(JSON.stringify({ requestId, input }), 'utf8');
      const req = Readable.from([payload]) as unknown as import('node:http').IncomingMessage;
      req.method = 'POST';
      req.url = '/api/model-plan';
      req.headers = { 'content-type': 'application/json' };
      (req as { socket: { destroyed: boolean } }).socket = { destroyed: false };

      let statusCode = 200;
      const chunks: Buffer[] = [];
      const emitter = new EventEmitter();
      const res = Object.assign(emitter, {
        destroyed: false,
        writeHead(status: number) {
          statusCode = status;
          return res;
        },
        write(chunk: string | Buffer) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
          return true;
        },
        end(chunk?: string | Buffer) {
          if (chunk !== undefined) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
          }
          emitter.emit('close');
          return res;
        },
      }) as unknown as import('node:http').ServerResponse;

      const handled = await handler(req, res);
      assert.equal(handled, true);
      const text = Buffer.concat(chunks).toString('utf8');
      return {
        status: statusCode,
        async json() {
          return JSON.parse(text) as Record<string, unknown>;
        },
      };
    },
  };
}

async function runHandlerWorker(
  env: NodeJS.ProcessEnv,
  requestId: string,
  input = '把门涂成黄色',
): Promise<{ status: number; body: Record<string, unknown> }> {
  const handlerUrl = new URL('./handler.ts', import.meta.url).href;
  const workerDir = await realpath(await mkdtemp(join(tmpdir(), 'elsewhere-loop-a6-worker-')));
  const workerPath = join(workerDir, 'worker.mjs');
  const script = `
    import { EventEmitter } from 'node:events';
    import { Readable } from 'node:stream';
    import { createModelPlanHandler } from ${JSON.stringify(handlerUrl)};
    const handler = createModelPlanHandler(process.env);
    const payload = Buffer.from(JSON.stringify({ requestId: ${JSON.stringify(requestId)}, input: ${JSON.stringify(input)} }), 'utf8');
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
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    process.stdout.write(JSON.stringify({ status: statusCode, body }) + '\\n');
  `;
  await writeFile(workerPath, script, 'utf8');
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [workerPath], {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      child.stdout.on('data', chunk => { out += chunk.toString('utf8'); });
      child.stderr.on('data', chunk => { err += chunk.toString('utf8'); });
      child.once('error', reject);
      child.once('close', code => {
        if (code !== 0) reject(new Error(`worker exited ${code}: ${err}`));
        else resolve(JSON.parse(out.trim()));
      });
    });
  } finally {
    await rm(workerDir, { recursive: true, force: true });
  }
}

test('seeds historical 18 calls tagged pending_reconciliation with boundBudgetCap=1000', async t => {
  const fx = await makeSyntheticFixture(t);
  const summary = readLedgerSummary(fx.ledgerPath);
  assert.equal(summary.budgetLimit, DEFAULT_VOXEL_BUDGET_LIMIT);
  assert.equal(summary.historicalCount, HISTORICAL_PRE_K0_CALLS);
  assert.equal(summary.historicalReconciliationStatus, HISTORICAL_RECONCILIATION_PENDING);
  assert.equal(summary.recordedRealCalls, 0);
  assert.equal(summary.totalRealCalls, 18);
  assert.equal(summary.remainingCalls, 982);

  const lines = (await readFile(fx.ledgerPath, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as LedgerRecord);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.kind, 'historical-seed');
  assert.equal(lines[0]!.boundBudgetCap, 1000);
});

test('R3 blocking counterexamples: unauthorized reconciled seed (valid ISO date AND non-date) are both rejected with 0 extra turns and original file bytes preserved', async t => {
  const fx = await makeSyntheticFixture(t);
  const baseEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: fx.homeDir,
    EW_MIMI_CODEX_HOME: fx.codexHome,
    EW_MIMI_CODEX_BIN: fx.bin,
    EW_MIMI_MODEL: 'gpt-6.2-sol',
    EW_MIMI_LEDGER_PATH: fx.ledgerPath,
    EW_MIMI_LEDGER_BUDGET: '19',
  };

  // Legitimate turn fills budget 19 (18 historical + 1 settled synthetic turn).
  const first = await runHandlerWorker(baseEnv, 'r3-ce-seed-fill');
  assert.equal(first.status, 200);
  assert.equal(await fx.countTurns(), 1);

  const lines = (await readFile(fx.ledgerPath, 'utf8')).trim().split('\n');
  const seedObj = JSON.parse(lines[0]!) as Record<string, unknown>;
  const restLines = lines.slice(1);

  const counterexamples: readonly [string, Record<string, unknown>][] = [
    [
      'reconciled-arbitrary-nonauthoritative-source',
      {
        ...seedObj,
        count: 0,
        reconciliationStatus: 'reconciled',
        reconciledAtIso: '2026-12-05T12:00:00.000Z',
        reconciliationSource: 'self-claimed-nonauthoritative-source',
      },
    ],
    [
      'reconciled-nondate-nonauthoritative-source',
      {
        ...seedObj,
        count: 0,
        reconciliationStatus: 'reconciled',
        reconciledAtIso: 'not-a-valid-date',
        reconciliationSource: 'manual-hand-typed-reason',
      },
    ],
    [
      'reconciled-count-18-unauthorized',
      {
        ...seedObj,
        count: 18,
        reconciliationStatus: 'reconciled',
        reconciledAtIso: '2026-12-05T12:00:00.000Z',
        reconciliationSource: 'account-usage-page-audit',
      },
    ],
    [
      'pending-with-reconciliation-source',
      {
        ...seedObj,
        count: 18,
        reconciliationStatus: HISTORICAL_RECONCILIATION_PENDING,
        reconciledAtIso: null,
        reconciliationSource: 'unsolicited-source',
      },
    ],
  ];

  for (const [label, mutatedSeed] of counterexamples) {
    const badPath = join(fx.dir, `${label}.jsonl`);
    const expectedRaw = [JSON.stringify(mutatedSeed), ...restLines].join('\n') + '\n';
    await writeFile(badPath, expectedRaw, 'utf8');

    const res = await runHandlerWorker({ ...baseEnv, EW_MIMI_LEDGER_PATH: badPath }, `req-${label}`);
    assert.equal(res.status, 503, `${label}: expected HTTP 503`);
    assert.equal(res.body.code, LEDGER_SEED_INTEGRITY_ERROR_CODE, `${label}: expected ${LEDGER_SEED_INTEGRITY_ERROR_CODE}`);
    assert.equal(await readFile(badPath, 'utf8'), expectedRaw, `${label}: file bytes must remain untouched`);
  }

  // Zero additional turns were dispatched beyond the initial setup turn.
  assert.equal(await fx.countTurns(), 1);
});

test('onTurnDispatch contract records dispatch before turn/start, releases pre-dispatch rejection, and charges post-dispatch failure', async t => {
  const fx = await makeSyntheticFixture(t);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: fx.homeDir,
    EW_MIMI_CODEX_HOME: fx.codexHome,
    EW_MIMI_CODEX_BIN: fx.bin,
    EW_MIMI_MODEL: 'gpt-6.2-sol',
    EW_MIMI_LEDGER_PATH: fx.ledgerPath,
    EW_MIMI_LEDGER_BUDGET: '19',
  };

  // 1. Rejection BEFORE onTurnDispatch releases slot and leaves remainingCalls=1.
  let preTurnCalls = 0;
  const preRejectRun: RunModelPlanFn = async () => {
    preTurnCalls += 1;
    throw new PlanningError('MODEL_PLAN_ROUTE_UNVERIFIED', 502, 'pre-turn route mismatch');
  };
  const preSite = makeInProcessHandler(env, { runPlan: preRejectRun });
  const preRes = await preSite.post('dispatch-pre-reject');
  assert.equal(preRes.status, 502);
  assert.equal((await preRes.json()).code, 'MODEL_PLAN_ROUTE_UNVERIFIED');
  assert.equal(preTurnCalls, 1);
  const afterPre = readLedgerSummary(fx.ledgerPath, 19);
  assert.equal(afterPre.recordedRealCalls, 0);
  assert.equal(afterPre.releasedPreTurnCalls, 1);
  assert.equal(afterPre.remainingCalls, 1);

  // 2. Failure AFTER onTurnDispatch charges slot (recordedRealCalls=1, unsettled=0, remaining=0).
  const ledgerDuringDispatch: LedgerRecord['kind'][] = [];
  const postFailRun: RunModelPlanFn = async (_cfg, _reqId, _input, _env, _fmt, _sig, _img, _q, _m, _w, _tp, _s, _fw, runOptions) => {
    await runOptions?.onTurnDispatch?.();
    const lines = (await readFile(fx.ledgerPath, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as LedgerRecord);
    ledgerDuringDispatch.push(...lines.map(r => r.kind));
    throw new PlanningError('MODEL_PLAN_PROVIDER_FAILED', 502, 'turn failed after dispatch');
  };
  const postSite = makeInProcessHandler(env, { runPlan: postFailRun });
  const postRes = await postSite.post('dispatch-post-fail');
  assert.equal(postRes.status, 502);
  assert.equal((await postRes.json()).code, 'MODEL_PLAN_PROVIDER_FAILED');
  assert.equal(ledgerDuringDispatch.includes('call-reserved'), true);
  assert.equal(ledgerDuringDispatch.includes('call-turn-dispatched'), true);

  const afterPost = readLedgerSummary(fx.ledgerPath, 19);
  assert.equal(afterPost.recordedRealCalls, 1);
  assert.equal(afterPost.failedRealCalls, 1);
  assert.equal(afterPost.unsettledCalls, 0);
  assert.equal(afterPost.remainingCalls, 0);

  // 3. Restarted handler with a new ID gets 429; re-submitting failed ID does NOT open a second turn.
  let extraInvocations = 0;
  const noopRun: RunModelPlanFn = async () => {
    extraInvocations += 1;
    throw new Error('should not run');
  };
  const restarted = makeInProcessHandler(env, { runPlan: noopRun });
  const retryFailed = await restarted.post('dispatch-post-fail');
  assert.equal(retryFailed.status, 502);
  const newReq = await restarted.post('dispatch-after-exhausted');
  assert.equal(newReq.status, 429);
  assert.equal((await newReq.json()).code, 'MODEL_PLAN_BUDGET_EXHAUSTED');
  assert.equal(extraInvocations, 0);
});

test('ordinary startup without ledger env vars persists counts across concurrent processes and restarts', async t => {
  const fx = await makeSyntheticFixture(t, { turnDelayMs: 40 });
  const ordinaryEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: fx.homeDir,
    EW_MIMI_CODEX_HOME: fx.codexHome,
    EW_MIMI_CODEX_BIN: fx.bin,
    EW_MIMI_MODEL: 'gpt-6.2-sol',
  };
  const expectedDefaultLedger = resolveDefaultLedgerPath(fx.codexHome, ordinaryEnv);
  assert.equal(readLedgerConfig(ordinaryEnv, fx.codexHome).ledgerPath, expectedDefaultLedger);

  const [p1, p2] = await Promise.all([
    runHandlerWorker(ordinaryEnv, 'ordinary-proc-1'),
    runHandlerWorker(ordinaryEnv, 'ordinary-proc-2'),
  ]);
  assert.equal(p1.status, 200);
  assert.equal(p2.status, 200);
  assert.equal(await fx.countTurns(), 2);

  const summary = readLedgerSummary(expectedDefaultLedger);
  assert.equal(summary.historicalCount, 18);
  assert.equal(summary.historicalReconciliationStatus, HISTORICAL_RECONCILIATION_PENDING);
  assert.equal(summary.recordedRealCalls, 2);
  assert.equal(summary.totalRealCalls, 20);
  assert.equal(summary.remainingCalls, 980);
});

test('cross-process budget race (19 cap), concurrent same-ID idempotency, restart replay, and 409 conflict', async t => {
  const fx = await makeSyntheticFixture(t, { turnDelayMs: 60 });
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: fx.homeDir,
    EW_MIMI_CODEX_HOME: fx.codexHome,
    EW_MIMI_CODEX_BIN: fx.bin,
    EW_MIMI_MODEL: 'gpt-6.2-sol',
    EW_MIMI_LEDGER_PATH: fx.ledgerPath,
    EW_MIMI_LEDGER_BUDGET: '19',
  };

  // Same ID across two concurrent processes -> 1 turn, both 200 with identical receipt.
  const [c1, c2] = await Promise.all([
    runHandlerWorker(env, 'idem-shared-1', '把门涂成黄色'),
    runHandlerWorker(env, 'idem-shared-1', '把门涂成黄色'),
  ]);
  assert.equal(c1.status, 200);
  assert.equal(c2.status, 200);
  assert.deepEqual(c2.body, c1.body);
  assert.equal(await fx.countTurns(), 1);

  // Restarted process with same ID replays cached 200 even when remainingCalls=0.
  const replay = await runHandlerWorker(env, 'idem-shared-1', '把门涂成黄色');
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.body, c1.body);
  assert.equal(await fx.countTurns(), 1);

  // Same ID with different payload -> 409 conflict, 0 extra turns.
  const conflict = await runHandlerWorker(env, 'idem-shared-1', '把门涂成蓝色');
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, 'MODEL_PLAN_REQUEST_CONFLICT');

  // Distinct ID after cap reached -> 429 exhausted, 0 extra turns.
  const exhausted = await runHandlerWorker(env, 'distinct-after-cap', '把门涂成黄色');
  assert.equal(exhausted.status, 429);
  assert.equal(exhausted.body.code, 'MODEL_PLAN_BUDGET_EXHAUSTED');
  assert.equal(await fx.countTurns(), 1);
});

test('pre-dispatch vs post-dispatch SIGKILL crash recovery preserves fail-closed accounting', async t => {
  const fxPre = await makeSyntheticFixture(t);
  const ledgerUrl = new URL('./ledger.ts', import.meta.url).href;
  const preCrashScript = join(fxPre.dir, 'crash-pre.mjs');
  await writeFile(
    preCrashScript,
    `import { acquireLedgerSlot } from ${JSON.stringify(ledgerUrl)};
     const res = acquireLedgerSlot(${JSON.stringify(fxPre.ledgerPath)}, 19, {
       requestId: 'crash-pre-1',
       requestFingerprint: 'fp-pre-1',
       model: 'gpt-6.2-sol',
       requestedServiceTier: 'default',
     });
     if (res.kind !== 'reserved') process.exit(2);
     process.kill(process.pid, 'SIGKILL');
    `,
    'utf8',
  );
  await new Promise<void>(resolve => {
    const child = spawn(process.execPath, [preCrashScript], { stdio: 'ignore' });
    child.once('close', () => resolve());
  });
  const preSummary = readLedgerSummary(fxPre.ledgerPath, 19);
  assert.equal(preSummary.recordedRealCalls, 0);
  assert.equal(preSummary.pendingReservations, 0);
  assert.equal(preSummary.releasedPreTurnCalls, 1);
  assert.equal(preSummary.remainingCalls, 1);

  const fxPost = await makeSyntheticFixture(t);
  const postCrashScript = join(fxPost.dir, 'crash-post.mjs');
  await writeFile(
    postCrashScript,
    `import { acquireLedgerSlot, markLedgerTurnDispatched } from ${JSON.stringify(ledgerUrl)};
     const res = acquireLedgerSlot(${JSON.stringify(fxPost.ledgerPath)}, 19, {
       requestId: 'crash-post-1',
       requestFingerprint: 'fp-post-1',
       model: 'gpt-6.2-sol',
       requestedServiceTier: 'default',
     });
     if (res.kind !== 'reserved') process.exit(2);
     markLedgerTurnDispatched(${JSON.stringify(fxPost.ledgerPath)}, res.reservation.entryId, 'crash-post-1', 'thread-post');
     process.kill(process.pid, 'SIGKILL');
    `,
    'utf8',
  );
  await new Promise<void>(resolve => {
    const child = spawn(process.execPath, [postCrashScript], { stdio: 'ignore' });
    child.once('close', () => resolve());
  });
  const postSummary = readLedgerSummary(fxPost.ledgerPath, 19);
  assert.equal(postSummary.recordedRealCalls, 1);
  assert.equal(postSummary.unsettledCalls, 1);
  assert.equal(postSummary.remainingCalls, 0);
});

test('missing seed, legacy v1 seed compatibility, corruption, unwritable path, and 1001 cap fail-closed', async t => {
  const fx = await makeSyntheticFixture(t);
  const baseEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: fx.homeDir,
    EW_MIMI_CODEX_HOME: fx.codexHome,
    EW_MIMI_CODEX_BIN: fx.bin,
    EW_MIMI_MODEL: 'gpt-6.2-sol',
    EW_MIMI_LEDGER_PATH: fx.ledgerPath,
    EW_MIMI_LEDGER_BUDGET: '19',
  };
  const first = await runHandlerWorker(baseEnv, 'seed-check-base');
  assert.equal(first.status, 200);
  const lines = (await readFile(fx.ledgerPath, 'utf8')).trim().split('\n');
  const seedObj = JSON.parse(lines[0]!) as Record<string, unknown>;
  const rest = lines.slice(1);

  // Deleted seed on non-empty ledger -> 503 MODEL_PLAN_LEDGER_SEED_INVALID.
  const noSeedPath = join(fx.dir, 'missing-seed.jsonl');
  const noSeedRaw = rest.join('\n') + '\n';
  await writeFile(noSeedPath, noSeedRaw, 'utf8');
  const noSeedRes = await runHandlerWorker({ ...baseEnv, EW_MIMI_LEDGER_PATH: noSeedPath }, 'after-no-seed');
  assert.equal(noSeedRes.status, 503);
  assert.equal(noSeedRes.body.code, LEDGER_SEED_INTEGRITY_ERROR_CODE);
  assert.equal(await readFile(noSeedPath, 'utf8'), noSeedRaw);

  // Valid legacy v1 seed (no boundBudgetCap) -> accepted without rewriting.
  const legacySeed = { ...seedObj };
  delete legacySeed.boundBudgetCap;
  const legacyPath = join(fx.dir, 'legacy-v1.jsonl');
  const legacyRaw = [JSON.stringify(legacySeed), ...rest].join('\n') + '\n';
  await writeFile(legacyPath, legacyRaw, 'utf8');
  const legacySummary = readLedgerSummary(legacyPath, 19);
  assert.equal(legacySummary.historicalCount, 18);
  assert.equal(legacySummary.remainingCalls, 0);
  assert.equal(await readFile(legacyPath, 'utf8'), legacyRaw);

  // Unknown record kind -> 503 MODEL_PLAN_LEDGER_ERROR.
  const unknownKindPath = join(fx.dir, 'unknown-kind.jsonl');
  await writeFile(unknownKindPath, JSON.stringify({ kind: 'future-unknown', count: 1 }) + '\n', 'utf8');
  const unknownRes = await runHandlerWorker({ ...baseEnv, EW_MIMI_LEDGER_PATH: unknownKindPath }, 'after-unknown');
  assert.equal(unknownRes.status, 503);
  assert.equal(unknownRes.body.code, 'MODEL_PLAN_LEDGER_ERROR');

  // Unwritable parent path -> 503 MODEL_PLAN_LEDGER_ERROR.
  const blocker = join(fx.dir, 'blocker-file');
  await writeFile(blocker, 'x', 'utf8');
  const blockedRes = await runHandlerWorker({ ...baseEnv, EW_MIMI_LEDGER_PATH: join(blocker, 'ledger.jsonl') }, 'after-blocked');
  assert.equal(blockedRes.status, 503);
  assert.equal(blockedRes.body.code, 'MODEL_PLAN_LEDGER_ERROR');

  // 1001 hard cap & invalid budgets fail closed; 1000 allowed.
  assert.equal(MAX_APPROVED_VOXEL_BUDGET_LIMIT, 1000);
  for (const bad of ['1001', '10000', '0', '-1', '', 'abc']) {
    assert.throws(
      () => readLedgerConfig({ EW_MIMI_LEDGER_BUDGET: bad }, fx.codexHome),
      { code: 'MODEL_PLAN_BAD_CONFIG', status: 503 },
    );
  }
  assert.equal(readLedgerConfig({ EW_MIMI_LEDGER_BUDGET: '1000' }, fx.codexHome).ledgerBudgetLimit, 1000);
  assert.equal(await fx.countTurns(), 1);
});

test('live pendingReservations blocks concurrent budget exhaustion until released', async t => {
  const fx = await makeSyntheticFixture(t);
  const acquired = acquireLedgerSlot(fx.ledgerPath, 19, {
    requestId: 'pending-live-1',
    requestFingerprint: 'fp-pending-live-1',
    model: 'gpt-6.2-sol',
    requestedServiceTier: 'default',
  });
  assert.equal(acquired.kind, 'reserved');
  const during = readLedgerSummary(fx.ledgerPath, 19);
  assert.equal(during.recordedRealCalls, 0);
  assert.equal(during.pendingReservations, 1);
  assert.equal(during.remainingCalls, 0);

  releaseLedgerCall(fx.ledgerPath, acquired.reservation.entryId, 'pending-live-1', { reason: 'pre-turn-test-release' });
  const after = readLedgerSummary(fx.ledgerPath, 19);
  assert.equal(after.pendingReservations, 0);
  assert.equal(after.releasedPreTurnCalls, 1);
  assert.equal(after.remainingCalls, 1);
});

test('onTurnDispatch happy path persists dispatch and settled cachedReceipt for restart replay', async t => {
  const fx = await makeSyntheticFixture(t);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: fx.homeDir,
    EW_MIMI_CODEX_HOME: fx.codexHome,
    EW_MIMI_CODEX_BIN: fx.bin,
    EW_MIMI_MODEL: 'gpt-6.2-sol',
    EW_MIMI_LEDGER_PATH: fx.ledgerPath,
    EW_MIMI_LEDGER_BUDGET: '19',
  };
  let dispatches = 0;
  const fakeReceipt: ModelPlanReceipt = {
    route: { kind: 'codex', provider: 'openai', model: 'gpt-6.2-sol', threadId: 't-happy', turnId: 'turn-happy' },
    result: { kind: 'command', command: { type: 'paint-door', color: '#cb9129' } },
    rawOutput: '{"action":"paint-door","color":"#cb9129","message":null}',
  };
  const runPlan: RunModelPlanFn = async (_cfg, _reqId, _input, _env, _fmt, _sig, _img, _q, _m, _w, _tp, _s, _fw, runOptions) => {
    await runOptions?.onTurnDispatch?.();
    dispatches += 1;
    return fakeReceipt;
  };
  const site1 = makeInProcessHandler(env, { runPlan });
  const res1 = await site1.post('happy-dispatch-1');
  assert.equal(res1.status, 200);
  assert.equal(dispatches, 1);

  const site2 = makeInProcessHandler(env, { runPlan });
  const res2 = await site2.post('happy-dispatch-1');
  assert.equal(res2.status, 200);
  assert.deepEqual(await res2.json(), await res1.json());
  assert.equal(dispatches, 1);
});
