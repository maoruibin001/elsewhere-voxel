import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  createCodexWarmPool,
  loadCodexWireLog,
  redactWireValue,
  replayCodexWireLog,
  runCodexPlan,
} from './codex.ts';
import { readCodexConfig } from './config.ts';

async function createSyntheticCodexServer(
  t: test.TestContext,
  options: {
    readonly serverVersion?: string;
    readonly spawnLogPath: string;
    readonly stallOnInput?: string;
    readonly reasoningPaddingBytes?: number;
  },
) {
  const dir = await mkdtemp(join(tmpdir(), 'elsewhere-warm-codex-probe-'));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });
  const identityDir = join(dir, 'codex-home');
  const binPath = join(dir, 'fake-codex-app-server.mjs');
  await mkdtemp(join(tmpdir(), 'elsewhere-warm-probe-noop-')).then(p => rm(p, { recursive: true, force: true }));
  await import('node:fs/promises').then(fs => fs.mkdir(identityDir, { recursive: true }));

  const script = `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const spawnLog = ${JSON.stringify(options.spawnLogPath)};
const serverVersion = ${JSON.stringify(options.serverVersion ?? 'codex-app-server/0.5.0')};
const stallOnInput = ${JSON.stringify(options.stallOnInput ?? '__STALL__')};
const reasoningPaddingBytes = ${Number(options.reasoningPaddingBytes ?? 0)};
appendFileSync(spawnLog, String(process.pid) + '\\n');

const send = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
let turnSeq = 0;

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const msg = JSON.parse(line);
  const { id, method, params } = msg;
  const respond = result => send({ id, result });

  if (method === 'initialize') {
    respond({
      userAgent: serverVersion,
      protocolVersion: '0.5.0',
      serverInfo: { name: 'synthetic-codex-app-server', version: '0.5.0' },
    });
  } else if (method === 'account/read') {
    respond({
      account: {
        type: 'chatgpt',
        email: 'secret-owner@example.com',
        accessToken: 'sk-super-secret-token-1234567890',
      },
    });
  } else if (method === 'model/list') {
    respond({
      data: [{
        model: 'gpt-6.2-sol',
        displayName: 'Synthetic Sol',
        inputModalities: ['text'],
        supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }],
      }],
    });
  } else if (method === 'thread/start') {
    respond({
      model: params.model,
      modelProvider: 'openai',
      cwd: params.cwd,
      approvalPolicy: 'never',
      sandbox: { type: 'readOnly', networkAccess: false },
      serviceTier: params.serviceTier ?? 'default',
      thread: { id: 'warm-thread-' + (++turnSeq), ephemeral: true },
    });
  } else if (method === 'turn/start') {
    const turnId = 'warm-turn-' + turnSeq;
    const textInput = params.input?.[0]?.text ?? '';
    respond({ turn: { id: turnId, model: params.model, serviceTierForTurn: params.serviceTierForTurn ?? 'default' } });
    if (textInput.includes(stallOnInput)) {
      // Intentionally stall until caller cancels or times out
      continue;
    }
    const payload = JSON.stringify({
      action: 'structure',
      color: null,
      message: null,
      structure: {
        plan: {
          planId: 'warm-crate-' + turnSeq,
          title: '木箱',
          mobility: 'pushable',
          massKg: 24,
          bounds: { min: [-2, 0, -2], max: [2, 4, 2] },
          modules: [{ moduleId: 'crate-body', bounds: { min: [-2, 0, -2], max: [2, 4, 2] }, dependsOn: [] }],
        },
        modules: [{
          moduleId: 'crate-body',
          revision: 1,
          description: { kind: 'grid-box-v1', materialId: 'wood' },
        }],
      },
    });
    send({ method: 'item/started', params: { threadId: params.threadId, turnId, item: { type: 'reasoning' } } });
    if (reasoningPaddingBytes > 0) {
      send({ method: 'item/reasoning/summaryTextDelta', params: { threadId: params.threadId, turnId, delta: 'r'.repeat(reasoningPaddingBytes) } });
    }
    // Stream in 2 chunks to exercise coarse-plan and module-ready streaming
    const split = Math.floor(payload.length / 2);
    send({ method: 'item/agentMessage/delta', params: { threadId: params.threadId, turnId, delta: payload.slice(0, split) } });
    send({ method: 'item/agentMessage/delta', params: { threadId: params.threadId, turnId, delta: payload.slice(split) } });
    send({
      method: 'item/completed',
      params: { threadId: params.threadId, turnId, item: { type: 'agentMessage', phase: 'final_answer', text: payload } },
    });
    send({
      method: 'turn/completed',
      params: { threadId: params.threadId, turnId, turn: { id: turnId, status: 'completed', model: params.model } },
    });
  }
}
`;
  await writeFile(binPath, script, 'utf8');
  await chmod(binPath, 0o755);
  return { dir, identityDir, binPath };
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('WO-4 20-probe cold/warm Codex app-server pool: reuse, A2 version pin, A3 redacted wire log, A4 offline replay, 0 process leaks', async t => {
  const probeRoot = await mkdtemp(join(tmpdir(), 'elsewhere-wo4-probe-'));
  t.after(async () => { await rm(probeRoot, { recursive: true, force: true }); });
  const spawnLogPath = join(probeRoot, 'spawns.log');
  const wireLogPath = join(probeRoot, 'wire.jsonl');

  const { identityDir, binPath } = await createSyntheticCodexServer(t, {
    serverVersion: 'codex-app-server/0.5.0',
    spawnLogPath,
    stallOnInput: 'TRIGGER_STALL',
  });

  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    EW_MIMI_CODEX_HOME: identityDir,
    EW_MIMI_CODEX_BIN: binPath,
    EW_MIMI_MODEL: 'gpt-6.2-sol',
    EW_MIMI_CODEX_VERSION: '0.5.0',
    EW_MIMI_WIRE_LOG_PATH: wireLogPath,
    EW_MIMI_WARM_IDLE_TTL_MS: '60000',
  };
  const config = readCodexConfig(env);
  const pool = createCodexWarmPool();
  t.after(async () => { await pool.close(); });

  const coldLatencies: number[] = [];
  const warmLatencies: number[] = [];

  // Run 20 probes:
  // - Probe 1: cold start
  // - Probes 2..10: 9 warm reuses on the same persistent child
  // - Probe 11: cancelled mid-turn -> kills worker immediately (0 leak)
  // - Probe 12: cold restart after cancel
  // - Probes 13..18: 6 warm reuses
  // - Probe 19: timeout mid-turn -> kills worker immediately (0 leak)
  // - Probe 20: cold recovery after timeout
  for (let i = 1; i <= 20; i++) {
    const reqId = `probe-${i}`;
    if (i === 11) {
      const ac = new AbortController();
      await assert.rejects(
        runCodexPlan(config, reqId, 'TRIGGER_STALL cancel test', env, true, ac.signal, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
          warmPool: pool,
          onTurnDispatch() {
            setTimeout(() => ac.abort(), 20);
          },
        }),
        (err: unknown) => (err as { code?: string })?.code === 'MODEL_PLAN_CANCELLED',
      );
      continue;
    }
    if (i === 19) {
      let dispatched = false;
      await assert.rejects(
        runCodexPlan(config, reqId, 'TRIGGER_STALL timeout test', env, true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
          warmPool: pool,
          onTurnDispatch() { dispatched = true; },
          watchdogOptions: { idleTimeoutMs: 500, maxTotalTimeoutMs: 1_000 },
        }),
        (err: unknown) => (err as { code?: string })?.code === 'MODEL_PLAN_TIMEOUT',
      );
      assert.equal(dispatched, true, 'probe 19 must dispatch turn on warm worker before timing out');
      continue;
    }

    const t0 = performance.now();
    const receipt = await runCodexPlan(
      config, reqId, `造一个可推木箱 #${i}`, env, true,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      { warmPool: pool },
    );
    const dt = performance.now() - t0;
    assert.equal(receipt.result.kind, 'structure');
    if (i === 1 || i === 12 || i === 20) {
      assert.equal(receipt.connectionMode, 'cold', `probe ${i} should be cold start`);
      coldLatencies.push(dt);
    } else {
      assert.equal(receipt.connectionMode, 'warm', `probe ${i} should reuse warm app-server`);
      warmLatencies.push(dt);
    }
  }

  const statsBeforeClose = pool.stats();
  assert.equal(statsBeforeClose.coldStarts, 3, '20 probes with 2 forced evictions (cancel + timeout) should spawn exactly 3 processes');
  assert.equal(statsBeforeClose.warmHits, 17, '17 of 20 probes (including cancel/timeout turns that reused before eviction) should hit warm pool');
  assert.equal(statsBeforeClose.idleWorkers, 1, '1 warm worker kept alive before shutdown');

  // Shutdown pool -> verify 0 live child processes (all 3 spawned PIDs dead!)
  await pool.close();
  const statsAfterClose = pool.stats();
  assert.equal(statsAfterClose.idleWorkers, 0);
  assert.equal(statsAfterClose.activeWorkers, 0);
  assert.equal(statsAfterClose.livePids.length, 0);

  const spawnedPids = (await readFile(spawnLogPath, 'utf8')).trim().split('\n').map(Number);
  assert.equal(spawnedPids.length, 3);
  for (const pid of spawnedPids) {
    assert.equal(isPidAlive(pid), false, `spawned PID ${pid} must be reaped with 0 process leak`);
  }

  // A3: Verify wire log is structured JSONL and strictly redacted (0 leaked tokens/emails/paths)
  const rawWire = await readFile(wireLogPath, 'utf8');
  assert.equal(rawWire.includes('sk-super-secret-token'), false, 'wire log must redact API/access tokens');
  assert.equal(rawWire.includes('secret-owner@example.com'), false, 'wire log must redact account emails');
  assert.equal(rawWire.includes(identityDir), false, 'wire log must redact CODEX_HOME absolute path');
  const wireEntries = loadCodexWireLog(wireLogPath);
  assert.ok(wireEntries.length > 20, 'wire log should record structured tx/rx frames');

  // A4: Offline deterministic replay of probe-1 from wire log (0 spawned processes, 0 paid calls!)
  const probe1Entries = wireEntries.filter(e => e.requestId === 'probe-1');
  let replayedCoarse = false;
  let replayedModules = 0;
  const replayed = await replayCodexWireLog(probe1Entries, config, 'probe-1', '造一个可推木箱 #1', true, {
    onCoarsePlan() { replayedCoarse = true; },
    onModuleReady() { replayedModules++; },
  });
  assert.equal(replayed.connectionMode, 'replay');
  assert.equal(replayed.result.kind, 'structure');
  assert.equal(replayedCoarse, true, 'offline replay must emit streamed coarse plan');
  assert.equal(replayedModules, 1, 'offline replay must emit streamed module-ready');
  // Verify NO new child process was spawned during offline replay!
  const spawnedPidsAfterReplay = (await readFile(spawnLogPath, 'utf8')).trim().split('\n').map(Number);
  assert.equal(spawnedPidsAfterReplay.length, 3, 'A4 offline replay must spawn 0 child processes');

  // Direct redaction unit check
  const redacted = redactWireValue({
    authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456.sig123456',
    note: 'token sk-live-secret99999 at ' + identityDir,
  }, identityDir) as Record<string, string>;
  assert.equal(redacted.authorization, '[REDACTED]');
  assert.ok(!redacted.note.includes('sk-live-secret99999'));
  assert.ok(redacted.note.includes('<CODEX_HOME>'));
});

test('A2 version pinning rejects mismatched Codex app-server version fail-closed and leaks 0 processes', async t => {
  const probeRoot = await mkdtemp(join(tmpdir(), 'elsewhere-wo4-a2-'));
  t.after(async () => { await rm(probeRoot, { recursive: true, force: true }); });
  const spawnLogPath = join(probeRoot, 'spawns.log');
  const { identityDir, binPath } = await createSyntheticCodexServer(t, {
    serverVersion: 'codex-app-server/0.5.0',
    spawnLogPath,
  });

  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    EW_MIMI_CODEX_HOME: identityDir,
    EW_MIMI_CODEX_BIN: binPath,
    EW_MIMI_MODEL: 'gpt-6.2-sol',
    EW_MIMI_CODEX_VERSION: '9.9.9-pinned',
  };
  const config = readCodexConfig(env);
  const pool = createCodexWarmPool();
  t.after(async () => { await pool.close(); });

  await assert.rejects(
    runCodexPlan(config, 'a2-mismatch', '造一个木箱', env, true, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { warmPool: pool }),
    (err: unknown) => (err as { code?: string })?.code === 'MODEL_PLAN_VERSION_MISMATCH',
  );
  assert.equal(pool.stats().livePids.length, 0);
  const pids = (await readFile(spawnLogPath, 'utf8')).trim().split('\n').map(Number);
  for (const pid of pids) {
    assert.equal(isPidAlive(pid), false, `mismatched version child ${pid} must be killed immediately`);
  }
});

test('warm pool resets per-turn protocol byte budget across turns (>1 MiB cumulative succeeds on 1 worker)', async t => {
  const probeRoot = await mkdtemp(join(tmpdir(), 'elsewhere-warm-budget-'));
  t.after(async () => { await rm(probeRoot, { recursive: true, force: true }); });
  const spawnLogPath = join(probeRoot, 'spawns.log');
  const { identityDir, binPath } = await createSyntheticCodexServer(t, {
    spawnLogPath,
    reasoningPaddingBytes: 400_000,
  });

  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    EW_MIMI_CODEX_HOME: identityDir,
    EW_MIMI_CODEX_BIN: binPath,
    EW_MIMI_MODEL: 'gpt-6.2-sol',
    EW_MIMI_WARM_IDLE_TTL_MS: '60000',
  };
  const config = readCodexConfig(env);
  const pool = createCodexWarmPool();
  t.after(async () => { await pool.close(); });

  for (let i = 1; i <= 4; i++) {
    const receipt = await runCodexPlan(
      config,
      `budget-turn-${i}`,
      `造一个木箱 #${i}`,
      env,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { warmPool: pool },
    );
    assert.equal(receipt.result.kind, 'structure');
    assert.equal(receipt.connectionMode, i === 1 ? 'cold' : 'warm');
  }
  const stats = pool.stats();
  assert.equal(stats.coldStarts, 1);
  assert.equal(stats.warmHits, 3);
});
