import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import type { ModelReasoningEffort } from '../../src/contracts/services/planner.ts';
import { isModelId, isModelReasoningEffort } from '../../src/command/planner/protocol.ts';
import { PlanningError } from './errors.ts';

export const DEFAULT_CODEX_MODEL = 'gpt-6.2-sol';
export const DEFAULT_CODEX_REASONING_EFFORT: ModelReasoningEffort = 'medium';
export const DEFAULT_CODEX_SERVICE_TIER = 'priority' as const;
export const DEFAULT_CODEX_CLIENT_VERSION = '0.5';
export const DEFAULT_WARM_IDLE_TTL_MS = 120_000;
const versionPinPattern = /^[A-Za-z0-9._/@+-]{1,64}$/;

export interface CodexConfig {
  binary: string;
  identityDirectory: string;
  model: string;
  requestLimit: number;
  approvedModels: ReadonlySet<string>;
  verifyCatalog: boolean;
  useSubscriptionCatalog: boolean;
  defaultReasoningEffort?: ModelReasoningEffort;
  defaultServiceTier?: 'priority';
  /** A2: Optional pinned Codex CLI / app-server protocol version enforced at handshake. */
  pinnedCodexVersion?: string;
  /** A3: Optional absolute JSONL path for structured, redacted wire logging. */
  wireLogPath?: string;
  /** A4: Optional absolute JSONL path for offline deterministic wire replay (0 spawned processes). */
  wireReplayPath?: string;
  /** Keep-alive idle TTL in ms for warm app-server workers (0 disables warm reuse). */
  warmIdleTtlMs?: number;
}

export function readCodexConfig(env: NodeJS.ProcessEnv): CodexConfig {
  const identity = env.EW_MIMI_CODEX_HOME?.trim();
  const model = env.EW_MIMI_MODEL?.trim();
  const binary = env.EW_MIMI_CODEX_BIN?.trim();
  const approved = env.EW_MIMI_ALLOWED_MODELS;
  const limit = env.EW_MIMI_REQUEST_LIMIT ?? '200';
  const useSubscriptionCatalog = approved === 'subscription';
  const rawReasoningEffort = env.EW_MIMI_REASONING_EFFORT;
  const rawServiceTier = env.EW_MIMI_SERVICE_TIER;
  const pinnedCodexVersion = env.EW_MIMI_CODEX_VERSION?.trim() || undefined;
  const wireLogPath = env.EW_MIMI_WIRE_LOG_PATH?.trim() || undefined;
  const wireReplayPath = env.EW_MIMI_WIRE_REPLAY_PATH?.trim() || undefined;
  const rawWarmIdleTtl = env.EW_MIMI_WARM_IDLE_TTL_MS?.trim();
  if (!identity || !model) {
    throw new PlanningError('MODEL_PLAN_NOT_CONFIGURED', 503, '真实模型尚未配置。');
  }
  const defaultReasoningEffort = rawReasoningEffort ?? (model === DEFAULT_CODEX_MODEL ? DEFAULT_CODEX_REASONING_EFFORT : undefined);
  const serviceTier = rawServiceTier ?? (model === DEFAULT_CODEX_MODEL ? DEFAULT_CODEX_SERVICE_TIER : undefined);
  const selected = approved === undefined || useSubscriptionCatalog ? [model] : approved.split(',').map(value => value.trim());
  const approvedModels = new Set(selected);
  const warmIdleTtlMs = rawWarmIdleTtl === undefined || rawWarmIdleTtl === ''
    ? DEFAULT_WARM_IDLE_TTL_MS
    : (/^\d{1,7}$/.test(rawWarmIdleTtl) ? Number(rawWarmIdleTtl) : NaN);
  if (!isAbsolute(identity) || (binary && !isAbsolute(binary)) || !isModelId(model) || selected.length > 16 ||
      !approvedModels.has(model) || !selected.every(isModelId) || approvedModels.size !== selected.length ||
      (defaultReasoningEffort !== undefined && !isModelReasoningEffort(defaultReasoningEffort)) ||
      (serviceTier !== undefined && serviceTier !== 'default' && serviceTier !== 'priority') ||
      (pinnedCodexVersion !== undefined && !versionPinPattern.test(pinnedCodexVersion)) ||
      (wireLogPath !== undefined && !isAbsolute(wireLogPath)) ||
      (wireReplayPath !== undefined && !isAbsolute(wireReplayPath)) ||
      !Number.isSafeInteger(warmIdleTtlMs) || warmIdleTtlMs < 0 ||
      (limit !== 'subscription' && (!/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > 200))) {
    throw new PlanningError('MODEL_PLAN_BAD_CONFIG', 503, '真实模型配置无效。');
  }

  let directory: string;
  try {
    directory = realpathSync(identity);
    if (!statSync(directory).isDirectory()) throw new Error();
  } catch {
    throw new PlanningError('MODEL_PLAN_BAD_CONFIG', 503, '找不到配置的 MIMI 会话目录。');
  }
  const choices = binary ? [binary] : (env.PATH ?? '').split(delimiter).filter(isAbsolute).map(dir => join(dir, 'codex'));
  for (const filename of choices) {
    try {
      accessSync(filename, constants.X_OK);
      if (statSync(filename).isFile()) {
        return {
          binary: filename,
          identityDirectory: directory,
          model,
          requestLimit: limit === 'subscription' ? Infinity : Number(limit),
          approvedModels,
          verifyCatalog: approved !== undefined,
          useSubscriptionCatalog,
          defaultReasoningEffort,
          defaultServiceTier: serviceTier === 'priority' ? 'priority' : undefined,
          ...(pinnedCodexVersion !== undefined && { pinnedCodexVersion }),
          ...(wireLogPath !== undefined && { wireLogPath }),
          ...(wireReplayPath !== undefined && { wireReplayPath }),
          warmIdleTtlMs,
        };
      }
    } catch {}
  }
  throw new PlanningError('MODEL_PLAN_CLI_UNAVAILABLE', 503, '找不到配置的 Codex 程序。');
}
