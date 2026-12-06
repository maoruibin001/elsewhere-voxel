import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { getModelCatalog, requestModelPlan } from '../../src/command/planner/client.ts';
import { runCodexPlan } from './codex.ts';
import { DEFAULT_CODEX_MODEL, DEFAULT_CODEX_REASONING_EFFORT, DEFAULT_CODEX_SERVICE_TIER, readCodexConfig } from './config.ts';
import { createModelPlanHandler, type ModelPlanHandlerDependencies } from './handler.ts';
import {
  HISTORICAL_PRE_K0_CALLS,
  HISTORICAL_RECONCILIATION_PENDING,
  LEDGER_SEED_INTEGRITY_ERROR_CODE,
  readLedgerSummary,
  type LedgerRecord,
} from './ledger.ts';

const solModel = DEFAULT_CODEX_MODEL;
const altModel = 'gpt-5.4-mini';

interface LoopRouteFixtureOptions {
  readonly mode?: string;
  readonly threadReasoningEffort?: string;
  readonly omitTurnReasoningEffort?: boolean;
  readonly omitTurnServiceTier?: boolean;
  readonly observeLedgerAtTurnStart?: boolean;
  readonly ledgerBudget?: string;
}

async function fakeLoopRouteCodex(t: TestContext, modeOrOptions: string | LoopRouteFixtureOptions = 'ok') {
  const opts: LoopRouteFixtureOptions = typeof modeOrOptions === 'string' ? { mode: modeOrOptions } : modeOrOptions;
  const mode = opts.mode ?? 'ok';
  const identityDirectory = await realpath(await mkdtemp(join(tmpdir(), 'elsewhere-loop-route-')));
  t.after(() => rm(identityDirectory, { recursive: true, force: true }));
  const ledgerPath = join(identityDirectory, 'voxel-ledger.jsonl');
  const binary = join(identityDirectory, 'codex-loop-route-fixture.mjs');
  await writeFile(binary, '#!' + process.execPath + '\n' + `
    import { appendFileSync, existsSync, readFileSync } from 'node:fs';
    import { join } from 'node:path';
    import { createInterface } from 'node:readline';
    import assert from 'node:assert/strict';
    const mode = ${JSON.stringify(mode)};
    const threadReasoningEffort = ${JSON.stringify(opts.threadReasoningEffort ?? null)};
    const omitTurnReasoningEffort = ${JSON.stringify(opts.omitTurnReasoningEffort === true)};
    const omitTurnServiceTier = ${JSON.stringify(opts.omitTurnServiceTier === true)};
    const observeLedgerAtTurnStart = ${JSON.stringify(opts.observeLedgerAtTurnStart === true)};
    const ledgerPath = ${JSON.stringify(ledgerPath)};
    const identity = ${JSON.stringify(identityDirectory)};
    const solModel = ${JSON.stringify(solModel)};
    const altModel = ${JSON.stringify(altModel)};
    const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
    const log = (name, payload) => appendFileSync(join(identity, name), JSON.stringify(payload) + '\\n');

    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      const respond = result => send({ id, result });
      if (method === 'initialize') respond({ userAgent: 'loop-route-fixture' });
      if (method === 'account/read') respond({ account: { type: 'chatgpt', email: 'fixture-only' } });
      if (method === 'model/list') {
        const models = mode === 'sol-missing'
          ? [
              {
                model: altModel,
                displayName: 'Alt Standard',
                inputModalities: ['text'],
                supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }],
                defaultReasoningEffort: 'low',
              },
            ]
          : [
              {
                model: solModel,
                displayName: 'GPT-6.2 Sol',
                inputModalities: ['text', 'image'],
                additionalSpeedTiers: ['fast'],
                supportedReasoningEfforts: [
                  { reasoningEffort: 'low' },
                  { reasoningEffort: 'medium' },
                  { reasoningEffort: 'high' },
                ],
                defaultReasoningEffort: threadReasoningEffort ?? 'medium',
              },
              {
                model: altModel,
                displayName: 'Alt Standard',
                inputModalities: ['text'],
                supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }],
                defaultReasoningEffort: 'low',
              },
            ];
        respond({ data: models, nextCursor: null });
      }
      if (method === 'thread/start') {
        assert.equal(params.allowProviderModelFallback, false);
        log('thread-start.jsonl', { model: params.model, serviceTier: params.serviceTier });
        const echoedModel = mode === 'thread-model-mismatch' ? 'unexpected-fallback-model' : params.model;
        const echoedTier = mode === 'fast-omitted' ? null
          : mode === 'fast-downgraded' ? 'default'
          : mode === 'default-upgraded' ? 'priority'
          : params.serviceTier;
        respond({
          model: echoedModel,
          modelProvider: 'openai',
          serviceTier: echoedTier,
          ...(threadReasoningEffort ? { reasoningEffort: threadReasoningEffort } : {}),
          cwd: params.cwd,
          approvalPolicy: 'never',
          sandbox: { type: 'readOnly', networkAccess: false },
          thread: { id: 'thread-' + params.model, ephemeral: true },
        });
      }
      if (method === 'turn/start') {
        if (observeLedgerAtTurnStart) {
          const records = existsSync(ledgerPath)
            ? readFileSync(ledgerPath, 'utf8').trim().split('\\n').filter(Boolean).map(raw => JSON.parse(raw))
            : [];
          log('observed-ledger-at-turn-start.jsonl', {
            requestId: params.clientUserMessageId,
            threadId: params.threadId,
            records,
          });
        }
        log('turn-start.jsonl', {
          requestId: params.clientUserMessageId,
          model: params.model,
          serviceTierForTurn: params.serviceTierForTurn,
          effort: params.effort,
        });
        const turnId = 'turn-' + params.clientUserMessageId;
        const text = JSON.stringify({ action: 'build', color: null, message: null });
        const startTurnTier = mode === 'turn-start-tier-mismatch' ? 'default'
          : omitTurnServiceTier ? undefined
          : params.serviceTierForTurn;
        respond({
          turn: {
            id: turnId,
            model: params.model,
            ...(startTurnTier !== undefined ? { serviceTierForTurn: startTurnTier } : {}),
            ...(mode === 'turn-start-effort-mismatch' ? { effort: 'high' } : {}),
          },
        });
        send({
          method: 'item/completed',
          params: {
            threadId: params.threadId,
            turnId,
            item: { type: 'agentMessage', phase: 'final_answer', text },
          },
        });
        const completedEffort = mode === 'turn-effort-mismatch' ? 'low'
          : mode === 'turn-completed-ignores-override' ? 'high'
          : omitTurnReasoningEffort ? undefined
          : params.effort;
        const completedTier = mode === 'turn-tier-mismatch' ? 'default'
          : omitTurnServiceTier ? undefined
          : params.serviceTierForTurn;
        send({
          method: 'turn/completed',
          params: {
            threadId: params.threadId,
            turn: {
              id: turnId,
              status: 'completed',
              model: params.model,
              ...(completedTier !== undefined ? { serviceTierForTurn: completedTier } : {}),
              ...(completedEffort !== undefined ? { reasoningEffort: completedEffort } : {}),
            },
          },
        });
      }
    }
  `, 'utf8');
  await chmod(binary, 0o700);
  return {
    EW_MIMI_CODEX_HOME: identityDirectory,
    EW_MIMI_CODEX_BIN: binary,
    EW_MIMI_MODEL: solModel,
    EW_MIMI_ALLOWED_MODELS: 'subscription',
    EW_MIMI_REQUEST_LIMIT: 'subscription',
    EW_MIMI_LEDGER_PATH: ledgerPath,
    ...(opts.ledgerBudget ? { EW_MIMI_LEDGER_BUDGET: opts.ledgerBudget } : {}),
  };
}

const realFetch = globalThis.fetch;

async function startSite(t: TestContext, env: NodeJS.ProcessEnv, deps?: ModelPlanHandlerDependencies) {
  const handler = createModelPlanHandler(env, deps);
  const server = createServer(async (req, res) => {
    if (!await handler(req, res)) res.writeHead(404).end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  let closed = false;
  const close = () => closed ? Promise.resolve() : (closed = true, new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  t.after(close);
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const origin = `http://127.0.0.1:${addr.port}`;
  const fetchMock = t.mock.method(globalThis, 'fetch', (url: string | URL, init?: RequestInit) => realFetch(new URL(url, origin), init));
  return { origin, restoreFetch: () => fetchMock.mock.restore(), close };
}

test('config defaults gpt-6.2-sol to medium reasoning effort and priority (Fast) tier unless explicitly overridden', async t => {
  const env = await fakeLoopRouteCodex(t, 'ok');
  const cfg = readCodexConfig(env);
  assert.equal(cfg.model, solModel);
  assert.equal(cfg.defaultReasoningEffort, DEFAULT_CODEX_REASONING_EFFORT);
  assert.equal(cfg.defaultServiceTier, DEFAULT_CODEX_SERVICE_TIER);
  assert.equal(cfg.useSubscriptionCatalog, true);
  assert.equal(cfg.requestLimit, Infinity);

  const explicitDefault = readCodexConfig({ ...env, EW_MIMI_SERVICE_TIER: 'default', EW_MIMI_REASONING_EFFORT: 'high' });
  assert.equal(explicitDefault.defaultReasoningEffort, 'high');
  assert.equal(explicitDefault.defaultServiceTier, undefined);
});

test('synthetic catalog and ordinary client turn verify gpt-6.2-sol / medium / Fast end-to-end and preserve request dedup', async t => {
  const env = await fakeLoopRouteCodex(t, 'ok');
  await startSite(t, env);

  const catalog = await getModelCatalog();
  assert.equal(catalog.ok, true);
  if (!catalog.ok) return;
  assert.equal(catalog.defaultModel, solModel);
  assert.equal(catalog.defaultReasoningEffort, 'medium');
  assert.equal(catalog.defaultServiceTier, 'priority');
  assert.equal(catalog.models.find(m => m.model === solModel)?.supportsFast, true);

  const first = await requestModelPlan('loop-route-sol-1', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.deepEqual(first.route, {
    kind: 'codex',
    provider: 'openai',
    model: solModel,
    threadId: `thread-${solModel}`,
    turnId: 'turn-loop-route-sol-1',
    serviceTier: 'priority',
    requestedReasoningEffort: 'medium',
  });

  // Duplicate requestId with different tier or effort must conflict (409)
  const tierConflict = await requestModelPlan('loop-route-sol-1', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'default',
  });
  assert.equal(tierConflict.ok, false);
  if (!tierConflict.ok) assert.equal(tierConflict.code, 'MODEL_PLAN_REQUEST_CONFLICT');

  const effortConflict = await requestModelPlan('loop-route-sol-1', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'high',
    serviceTier: 'priority',
  });
  assert.equal(effortConflict.ok, false);
  if (!effortConflict.ok) assert.equal(effortConflict.code, 'MODEL_PLAN_REQUEST_CONFLICT');

  const turns = (await readFile(join(env.EW_MIMI_CODEX_HOME, 'turn-start.jsonl'), 'utf8'))
    .trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(turns, [{
    requestId: 'loop-route-sol-1',
    model: solModel,
    serviceTierForTurn: 'priority',
    effort: 'medium',
  }]);
});

test('R1 counterexample: thread/start echoing CLI default high does not block explicit medium/Fast turn override', async t => {
  const env = await fakeLoopRouteCodex(t, {
    mode: 'ok',
    threadReasoningEffort: 'high',
    omitTurnReasoningEffort: true,
  });
  await startSite(t, env);

  const res = await requestModelPlan('r1-high-to-medium', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.deepEqual(res.route, {
    kind: 'codex',
    provider: 'openai',
    model: solModel,
    threadId: `thread-${solModel}`,
    turnId: 'turn-r1-high-to-medium',
    serviceTier: 'priority',
    requestedReasoningEffort: 'medium',
  });
  // Receipt must not fabricate an echoed reasoningEffort field from the request
  assert.equal(Object.hasOwn(res.route, 'reasoningEffort'), false);

  const turns = (await readFile(join(env.EW_MIMI_CODEX_HOME, 'turn-start.jsonl'), 'utf8'))
    .trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(turns, [{
    requestId: 'r1-high-to-medium',
    model: solModel,
    serviceTierForTurn: 'priority',
    effort: 'medium',
  }]);
});

test('explicit non-default reasoning efforts and standard/Fast tiers override thread defaults and record effective tier in ledger', async t => {
  const env = await fakeLoopRouteCodex(t, {
    mode: 'ok',
    threadReasoningEffort: 'high',
  });
  await startSite(t, env);

  const lowStd = await requestModelPlan('r1-explicit-low-default', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'low',
    serviceTier: 'default',
  });
  assert.equal(lowStd.ok, true);
  if (!lowStd.ok) return;
  assert.equal(lowStd.route.serviceTier, undefined);
  assert.equal(lowStd.route.requestedReasoningEffort, 'low');

  const highFast = await requestModelPlan('r1-explicit-high-fast', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'high',
    serviceTier: 'priority',
  });
  assert.equal(highFast.ok, true);
  if (!highFast.ok) return;
  assert.equal(highFast.route.serviceTier, 'priority');
  assert.equal(highFast.route.requestedReasoningEffort, 'high');

  const turns = (await readFile(join(env.EW_MIMI_CODEX_HOME, 'turn-start.jsonl'), 'utf8'))
    .trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(turns, [
    { requestId: 'r1-explicit-low-default', model: solModel, serviceTierForTurn: 'default', effort: 'low' },
    { requestId: 'r1-explicit-high-fast', model: solModel, serviceTierForTurn: 'priority', effort: 'high' },
  ]);

  const records = (await readFile(env.EW_MIMI_LEDGER_PATH, 'utf8'))
    .trim().split('\n').map(line => JSON.parse(line) as LedgerRecord);
  const reserved = records.filter(r => r.kind === 'call-reserved');
  assert.equal(reserved.length, 2);
  assert.equal(reserved[0]!.requestedServiceTier, 'default');
  assert.equal(reserved[0]!.requestedReasoningEffort, 'low');
  assert.equal(reserved[1]!.requestedServiceTier, 'priority');
  assert.equal(reserved[1]!.requestedReasoningEffort, 'high');
});

test('catalog never silently substitutes another model when configured default gpt-6.2-sol is absent', async t => {
  const env = await fakeLoopRouteCodex(t, 'sol-missing');
  await startSite(t, env);

  const catalog = await getModelCatalog();
  assert.equal(catalog.ok, true);
  if (!catalog.ok) return;
  assert.equal(catalog.defaultModel, solModel);
  assert.equal(catalog.defaultServiceTier, undefined);
  assert.equal(catalog.defaultReasoningEffort, undefined);
  assert.equal(catalog.models.some(m => m.model === solModel), false);
});

for (const [mode, serviceTier, expectsTurnDispatch] of [
  ['thread-model-mismatch', 'priority', false],
  ['fast-omitted', 'priority', false],
  ['fast-downgraded', 'priority', false],
  ['default-upgraded', 'default', false],
  ['turn-start-effort-mismatch', 'priority', true],
  ['turn-completed-ignores-override', 'priority', true],
  ['turn-tier-mismatch', 'priority', true],
  ['turn-effort-mismatch', 'priority', true],
] as const) {
  test(`rejects ${mode} with MODEL_PLAN_ROUTE_UNVERIFIED and reconciles ledger accurately`, async t => {
    const env = await fakeLoopRouteCodex(t, {
      mode,
      threadReasoningEffort: 'high',
    });
    await startSite(t, env);

    const res = await requestModelPlan(`neg-${mode}`, '造一间小屋', {
      model: solModel,
      reasoningEffort: 'medium',
      serviceTier,
    });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'MODEL_PLAN_ROUTE_UNVERIFIED');

    const summary = readLedgerSummary(env.EW_MIMI_LEDGER_PATH);
    if (expectsTurnDispatch) {
      assert.equal(summary.recordedRealCalls, 1);
      assert.equal(summary.failedRealCalls, 1);
      assert.equal(summary.unsettledCalls, 0);
    } else {
      assert.equal(summary.recordedRealCalls, 0);
      assert.equal(summary.releasedPreTurnCalls, 1);
      await assert.rejects(readFile(join(env.EW_MIMI_CODEX_HOME, 'turn-start.jsonl')), { code: 'ENOENT' });
    }
  });
}

test('rejects unsupported Fast or unsupported reasoningEffort before turn/start and releases ledger slot', async t => {
  const env = await fakeLoopRouteCodex(t, 'ok');
  await startSite(t, env);

  const noFast = await requestModelPlan('neg-no-fast', '造一间小屋', {
    model: altModel,
    reasoningEffort: 'low',
    serviceTier: 'priority',
  });
  assert.equal(noFast.ok, false);
  if (!noFast.ok) assert.equal(noFast.code, 'MODEL_PLAN_FAST_UNSUPPORTED');

  const badEffort = await requestModelPlan('neg-bad-effort', '造一间小屋', {
    model: altModel,
    reasoningEffort: 'high',
    serviceTier: 'default',
  });
  assert.equal(badEffort.ok, false);
  if (!badEffort.ok) assert.equal(badEffort.code, 'MODEL_PLAN_REASONING_UNSUPPORTED');

  await assert.rejects(readFile(join(env.EW_MIMI_CODEX_HOME, 'turn-start.jsonl')), { code: 'ENOENT' });
  const summary = readLedgerSummary(env.EW_MIMI_LEDGER_PATH);
  assert.equal(summary.recordedRealCalls, 0);
  assert.equal(summary.releasedPreTurnCalls, 2);
});

test('synthetic app-server observes persisted call-turn-dispatched externally on turn/start and restart preserves replay and 409 conflicts', async t => {
  const env = await fakeLoopRouteCodex(t, {
    mode: 'ok',
    threadReasoningEffort: 'high',
    observeLedgerAtTurnStart: true,
    ledgerBudget: '19',
  });

  // First process: executes 1 real turn (budget 19 = 18 historical + 1 real)
  const site1 = await startSite(t, env);
  const first = await requestModelPlan('a6-route-external-1', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;

  // Verify what the external synthetic app-server read from disk the moment turn/start arrived
  const observed = (await readFile(join(env.EW_MIMI_CODEX_HOME, 'observed-ledger-at-turn-start.jsonl'), 'utf8'))
    .trim().split('\n').map(line => JSON.parse(line) as {
      requestId: string;
      threadId: string;
      records: LedgerRecord[];
    });
  assert.equal(observed.length, 1);
  const snapshot = observed[0]!;
  assert.equal(snapshot.requestId, 'a6-route-external-1');
  const seed = snapshot.records.find(r => r.kind === 'historical-seed');
  const reserved = snapshot.records.find(r => r.kind === 'call-reserved' && r.requestId === 'a6-route-external-1');
  const dispatched = snapshot.records.find(r => r.kind === 'call-turn-dispatched' && r.requestId === 'a6-route-external-1');
  assert.ok(seed && seed.kind === 'historical-seed');
  assert.equal(seed.count, HISTORICAL_PRE_K0_CALLS);
  assert.equal(seed.reconciliationStatus, HISTORICAL_RECONCILIATION_PENDING);
  assert.ok(reserved && reserved.kind === 'call-reserved');
  assert.equal(reserved.requestedServiceTier, 'priority');
  assert.equal(reserved.requestedReasoningEffort, 'medium');
  assert.ok(dispatched && dispatched.kind === 'call-turn-dispatched');
  assert.equal(dispatched.entryId, reserved.entryId);
  assert.equal(dispatched.threadId, snapshot.threadId);

  // Simulated restart: close first site and start a brand new handler instance against the same persistent ledger
  site1.restoreFetch();
  await site1.close();
  await startSite(t, env);

  // 1. Exact same requestId + route replays cached 200 even at 0 remaining budget
  const replayed = await requestModelPlan('a6-route-external-1', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.deepEqual(replayed, first);

  // 2. Same requestId with different effort across restart -> 409 conflict
  const restartEffortConflict = await requestModelPlan('a6-route-external-1', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'high',
    serviceTier: 'priority',
  });
  assert.equal(restartEffortConflict.ok, false);
  if (!restartEffortConflict.ok) assert.equal(restartEffortConflict.code, 'MODEL_PLAN_REQUEST_CONFLICT');

  // 3. Same requestId with different tier across restart -> 409 conflict
  const restartTierConflict = await requestModelPlan('a6-route-external-1', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'default',
  });
  assert.equal(restartTierConflict.ok, false);
  if (!restartTierConflict.ok) assert.equal(restartTierConflict.code, 'MODEL_PLAN_REQUEST_CONFLICT');

  // 4. New requestId after budget cap (18 pending + 1 real = 19) -> 429 exhausted, 0 extra turn/start
  const exhausted = await requestModelPlan('a6-route-after-cap', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.equal(exhausted.ok, false);
  if (!exhausted.ok) assert.equal(exhausted.code, 'MODEL_PLAN_BUDGET_EXHAUSTED');

  // Confirm strictly 1 turn/start across both processes
  const turns = (await readFile(join(env.EW_MIMI_CODEX_HOME, 'turn-start.jsonl'), 'utf8'))
    .trim().split('\n').filter(Boolean);
  assert.equal(turns.length, 1);

  const summary = readLedgerSummary(env.EW_MIMI_LEDGER_PATH, 19);
  assert.equal(summary.historicalCount, 18);
  assert.equal(summary.historicalReconciliationStatus, HISTORICAL_RECONCILIATION_PENDING);
  assert.equal(summary.recordedRealCalls, 1);
  assert.equal(summary.totalRealCalls, 19);
  assert.equal(summary.remainingCalls, 0);
});

test('ledger rejection (corrupt historical seed or unwritable path) results in 0 turn/start and preserves bad file bytes', async t => {
  const envCorrupt = await fakeLoopRouteCodex(t, 'ok');
  const badSeedRaw = JSON.stringify({
    kind: 'historical-seed',
    schemaVersion: 'k0-ledger-v1',
    count: 0,
    reconciliationStatus: 'reconciled',
    source: 'historical-pre-k0',
    note: 'tampered',
    recordedAtIso: '2026-12-06T00:00:00.000Z',
    reconciledAtIso: '2026-12-06T01:00:00.000Z',
    boundBudgetCap: 1000,
  }) + '\n';
  await writeFile(envCorrupt.EW_MIMI_LEDGER_PATH, badSeedRaw, 'utf8');
  const corruptSite = await startSite(t, envCorrupt);

  const corruptRes = await requestModelPlan('a6-corrupt-seed', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.equal(corruptRes.ok, false);
  if (!corruptRes.ok) assert.equal(corruptRes.code, LEDGER_SEED_INTEGRITY_ERROR_CODE);
  assert.equal(await readFile(envCorrupt.EW_MIMI_LEDGER_PATH, 'utf8'), badSeedRaw);
  await assert.rejects(readFile(join(envCorrupt.EW_MIMI_CODEX_HOME, 'turn-start.jsonl')), { code: 'ENOENT' });
  corruptSite.restoreFetch();
  await corruptSite.close();

  const envBlocked = await fakeLoopRouteCodex(t, 'ok');
  const blockerFile = join(envBlocked.EW_MIMI_CODEX_HOME, 'not-a-directory');
  await writeFile(blockerFile, 'blocker', 'utf8');
  await startSite(t, { ...envBlocked, EW_MIMI_LEDGER_PATH: join(blockerFile, 'ledger.jsonl') });

  const blockedRes = await requestModelPlan('a6-unwritable-path', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.equal(blockedRes.ok, false);
  if (!blockedRes.ok) assert.equal(blockedRes.code, 'MODEL_PLAN_LEDGER_ERROR');
  await assert.rejects(readFile(join(envBlocked.EW_MIMI_CODEX_HOME, 'turn-start.jsonl')), { code: 'ENOENT' });
});

test('A6 onTurnDispatch hook awaits strictly before turn/start and blocks dispatch on failure', async t => {
  const env = await fakeLoopRouteCodex(t, { mode: 'ok', threadReasoningEffort: 'high' });
  const config = readCodexConfig(env);
  const events: string[] = [];

  const receipt = await runCodexPlan(
    config, 'a6-hook-ok', '造一间小屋', env, false, undefined, undefined, undefined, solModel,
    undefined, undefined, undefined, undefined,
    {
      serviceTier: 'priority',
      reasoningEffort: 'medium',
      async onTurnDispatch(threadId) {
        events.push(`before-turn-start:${threadId}`);
        // Verify turn/start has NOT been sent yet while onTurnDispatch is running
        await assert.rejects(readFile(join(env.EW_MIMI_CODEX_HOME, 'turn-start.jsonl')), { code: 'ENOENT' });
      },
    },
  );
  assert.deepEqual(events, [`before-turn-start:thread-${solModel}`]);
  assert.equal(receipt.route.serviceTier, 'priority');
  assert.equal(receipt.route.requestedReasoningEffort, 'medium');

  const envFail = await fakeLoopRouteCodex(t, 'ok');
  const configFail = readCodexConfig(envFail);
  const boom = new Error('A6_LEDGER_RESERVE_FAILED');
  await assert.rejects(
    runCodexPlan(
      configFail, 'a6-hook-fail', '造一间小屋', envFail, false, undefined, undefined, undefined, solModel,
      undefined, undefined, undefined, undefined,
      {
        serviceTier: 'priority',
        reasoningEffort: 'medium',
        async onTurnDispatch() {
          throw boom;
        },
      },
    ),
    err => err === boom,
  );
  await assert.rejects(readFile(join(envFail.EW_MIMI_CODEX_HOME, 'turn-start.jsonl')), { code: 'ENOENT' });
});

test('R2 sync failure: degraded ledgerPath after handler registration returns 503 with 0 turn/start, clears active, and recovers on retry', async t => {
  const env = await fakeLoopRouteCodex(t, { mode: 'ok', threadReasoningEffort: 'high', ledgerBudget: '19' });
  const dynamicLedger = { ledgerPath: env.EW_MIMI_LEDGER_PATH, ledgerBudgetLimit: 19 };
  await startSite(t, env, { readLedgerConfig: () => dynamicLedger });

  // Degrade ledgerPath after handler creation so assertValidLedgerPath throws synchronously before first await
  dynamicLedger.ledgerPath = 'relative/degraded-ledger.jsonl';
  const failedHttp = await fetch('/api/model-plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requestId: 'r2-sync-degraded-1',
      input: '造一间小屋',
      model: solModel,
      reasoningEffort: 'medium',
      serviceTier: 'priority',
    }),
  });
  assert.equal(failedHttp.status, 503);
  const failedBody = await failedHttp.json() as { ok: boolean; code?: string; requestId?: string };
  assert.equal(failedBody.ok, false);
  assert.equal(failedBody.code, 'MODEL_PLAN_LEDGER_ERROR');
  assert.equal(failedBody.requestId, 'r2-sync-degraded-1');
  await assert.rejects(readFile(join(env.EW_MIMI_CODEX_HOME, 'turn-start.jsonl')), { code: 'ENOENT' });

  // Restore ledgerPath: active must not be leaked and the same requestId can succeed cleanly
  dynamicLedger.ledgerPath = env.EW_MIMI_LEDGER_PATH;
  const recovered = await requestModelPlan('r2-sync-degraded-1', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.equal(recovered.ok, true);
  if (!recovered.ok) return;
  assert.equal(recovered.route.model, solModel);
  assert.equal(recovered.route.serviceTier, 'priority');
  assert.equal(recovered.route.requestedReasoningEffort, 'medium');

  const turns = (await readFile(join(env.EW_MIMI_CODEX_HOME, 'turn-start.jsonl'), 'utf8'))
    .trim().split('\n').filter(Boolean);
  assert.equal(turns.length, 1);
});

test('R2 ledger serviceTier boundary: thread Fast echo never fabricates verifiedTurnServiceTier, actual turn echo is recorded, and mismatched turn tier is rejected', async t => {
  // 1. Negative: thread/start echoes priority (and CLI default high), turn/start & turn/completed omit serviceTier
  const envNoTurnTier = await fakeLoopRouteCodex(t, {
    mode: 'ok',
    threadReasoningEffort: 'high',
    omitTurnReasoningEffort: true,
    omitTurnServiceTier: true,
  });
  const site1 = await startSite(t, envNoTurnTier);
  const noTurnEcho = await requestModelPlan('r2-no-turn-tier-echo', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.equal(noTurnEcho.ok, true);
  if (!noTurnEcho.ok) return;
  assert.equal(noTurnEcho.route.serviceTier, 'priority');
  assert.equal(noTurnEcho.route.requestedReasoningEffort, 'medium');
  assert.equal(Object.hasOwn(noTurnEcho.route, 'reasoningEffort'), false);

  const recordsNoTurn = (await readFile(envNoTurnTier.EW_MIMI_LEDGER_PATH, 'utf8'))
    .trim().split('\n').map(line => JSON.parse(line) as LedgerRecord);
  const reserved1 = recordsNoTurn.find(r => r.kind === 'call-reserved' && r.requestId === 'r2-no-turn-tier-echo');
  assert.ok(reserved1 && reserved1.kind === 'call-reserved');
  const settled1 = recordsNoTurn.find(r => r.kind === 'call-settled' && r.entryId === reserved1.entryId);
  assert.equal(reserved1.requestedServiceTier, 'priority');
  assert.equal(reserved1.requestedReasoningEffort, 'medium');
  assert.ok(settled1 && settled1.kind === 'call-settled');
  assert.equal(settled1.verifiedThreadServiceTier, 'priority');
  assert.equal(Object.hasOwn(settled1, 'verifiedTurnServiceTier'), false);
  site1.restoreFetch();
  await site1.close();

  // 2. Positive: turn/start & turn/completed actually echo serviceTierForTurn: priority
  const envWithTurnTier = await fakeLoopRouteCodex(t, {
    mode: 'ok',
    threadReasoningEffort: 'high',
    omitTurnServiceTier: false,
  });
  const site2 = await startSite(t, envWithTurnTier);
  const withTurnEcho = await requestModelPlan('r2-with-turn-tier-echo', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.equal(withTurnEcho.ok, true);
  const recordsWithTurn = (await readFile(envWithTurnTier.EW_MIMI_LEDGER_PATH, 'utf8'))
    .trim().split('\n').map(line => JSON.parse(line) as LedgerRecord);
  const reserved2 = recordsWithTurn.find(r => r.kind === 'call-reserved' && r.requestId === 'r2-with-turn-tier-echo');
  assert.ok(reserved2 && reserved2.kind === 'call-reserved');
  const settled2 = recordsWithTurn.find(r => r.kind === 'call-settled' && r.entryId === reserved2.entryId);
  assert.ok(settled2 && settled2.kind === 'call-settled');
  assert.equal(settled2.verifiedThreadServiceTier, 'priority');
  assert.equal(settled2.verifiedTurnServiceTier, 'priority');
  site2.restoreFetch();
  await site2.close();

  // 3. Mismatched turn/start serviceTierForTurn is still strictly rejected
  const envMismatch = await fakeLoopRouteCodex(t, {
    mode: 'turn-start-tier-mismatch',
    threadReasoningEffort: 'high',
  });
  await startSite(t, envMismatch);
  const mismatched = await requestModelPlan('r2-turn-start-tier-mismatch', '造一间小屋', {
    model: solModel,
    reasoningEffort: 'medium',
    serviceTier: 'priority',
  });
  assert.equal(mismatched.ok, false);
  if (!mismatched.ok) assert.equal(mismatched.code, 'MODEL_PLAN_ROUTE_UNVERIFIED');
});
