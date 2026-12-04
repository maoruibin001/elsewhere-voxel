import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readCodexConfig } from '../../server/mimi-sidecar/config.ts';
import { runCodexPlan } from '../../server/mimi-sidecar/codex.ts';

const MAX_DEV_MIMI_CALLS = 200;
const ledgerPath = resolve('.runtime-cache/mimi-call-ledger.json');
const outDir = resolve('acceptance/mimi-live-evidence');

interface LedgerState {
  totalCallsUsed: number;
  maxCallsAllowed: number;
  history: {
    timestampIso: string;
    requestId: string;
    input: string;
    model: string;
    latencyMs: number;
    ok: boolean;
    resultKind: string;
  }[];
}

function loadLedger(): LedgerState {
  if (!existsSync(ledgerPath)) {
    return { totalCallsUsed: 0, maxCallsAllowed: MAX_DEV_MIMI_CALLS, history: [] };
  }
  return JSON.parse(readFileSync(ledgerPath, 'utf8')) as LedgerState;
}

function saveLedger(state: LedgerState): void {
  mkdirSync(resolve('.runtime-cache'), { recursive: true });
  writeFileSync(ledgerPath, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const ledger = loadLedger();

  let config;
  try {
    config = readCodexConfig(process.env);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const status = {
      configured: false,
      reason: 'MODEL_PLAN_NOT_CONFIGURED',
      message,
      callsUsed: ledger.totalCallsUsed,
      callsRemaining: MAX_DEV_MIMI_CALLS - ledger.totalCallsUsed,
      ownerActionRequired: [
        'export EW_MIMI_CODEX_HOME="/绝对路径/你的授权mimi会话目录"',
        'export EW_MIMI_MODEL="授权的低成本模型ID"',
        'node tools/parity/run-mimi-live-slice.ts',
      ],
    };
    writeFileSync(resolve(outDir, 'preflight-status.json'), JSON.stringify(status, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify(status, null, 2));
    return;
  }

  const turns = [
    { id: '01-route-check-build', input: '创造一个小屋' },
    { id: '02-add-floor', input: '给刚才那间再加一层' },
    { id: '03-paint-door', input: '把门改成蓝色' },
    { id: '04-undo', input: '撤销刚才的操作' },
    { id: '05-clarify-ambiguous', input: '把那边那个东西改一下' },
  ] as const;

  if (ledger.totalCallsUsed + turns.length > MAX_DEV_MIMI_CALLS) {
    throw new Error(`MIMI call cap (${MAX_DEV_MIMI_CALLS}) would be exceeded: used=${ledger.totalCallsUsed}`);
  }

  const results = [];
  for (const turn of turns) {
    const requestId = `live-${turn.id}-${Date.now()}`;
    const t0 = performance.now();
    const controller = new AbortController();
    ledger.totalCallsUsed++;
    const plan = await runCodexPlan(
      config,
      requestId,
      turn.input,
      process.env,
      true,
      controller.signal,
    );
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100;
    const record = {
      timestampIso: new Date().toISOString(),
      requestId,
      input: turn.input,
      route: plan.route,
      result: plan.result,
      rawOutput: plan.rawOutput,
      latencyMs,
    };
    results.push(record);
    ledger.history.push({
      timestampIso: record.timestampIso,
      requestId,
      input: turn.input,
      model: plan.route.model,
      latencyMs,
      ok: true,
      resultKind: plan.result.kind,
    });
    saveLedger(ledger);
    // Stop immediately if step 1 route check fails
    if (turn.id === '01-route-check-build' && plan.route.provider !== 'openai') {
      throw new Error(`Unexpected provider on route check: ${plan.route.provider}`);
    }
  }

  writeFileSync(resolve(outDir, 'live-slice-receipts.json'), JSON.stringify({
    verifiedAtIso: new Date().toISOString(),
    callsUsed: ledger.totalCallsUsed,
    callsRemaining: MAX_DEV_MIMI_CALLS - ledger.totalCallsUsed,
    turns: results,
  }, null, 2) + '\n', 'utf8');
  console.log(`Live slice completed (${results.length} turns). Total budget used: ${ledger.totalCallsUsed}/${MAX_DEV_MIMI_CALLS}`);
}

await main();
