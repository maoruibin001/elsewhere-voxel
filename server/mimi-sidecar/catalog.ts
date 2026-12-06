import type { ModelReasoningEffort } from '../../src/contracts/services/planner.ts';
import { isModelId, isModelReasoningEffort, isRecord } from '../../src/command/planner/protocol.ts';
import { PlanningError } from './errors.ts';

type Rpc = (method: string, params: object) => Promise<Record<string, unknown>>;

export interface CodexModel {
  readonly model: string;
  readonly label: string;
  readonly supportsImages: boolean | undefined;
  readonly supportsText: boolean;
  readonly supportsLowEffort: boolean;
  readonly supportsFast: boolean;
  readonly supportedReasoningEfforts?: readonly ModelReasoningEffort[];
  readonly defaultReasoningEffort?: ModelReasoningEffort;
}

function unreadableCatalog() {
  return new PlanningError('MODEL_PLAN_CATALOG_UNAVAILABLE', 502, '无法读取当前 Codex 模型目录。');
}

export function unavailableModel() {
  return new PlanningError('MODEL_PLAN_MODEL_UNAVAILABLE', 422, '所选模型在当前 Codex 会话中不可用，请重新打开模型设置。');
}

export function unapprovedModel() {
  return new PlanningError('MODEL_PLAN_MODEL_NOT_APPROVED', 403, '所选模型不在当前宿主批准的列表中。');
}

function supportsFastTier(item: Record<string, unknown>): boolean {
  const fromServiceTiers = Array.isArray(item.serviceTiers) && item.serviceTiers.some(tier =>
    (typeof tier === 'string' && (tier === 'priority' || tier === 'fast')) ||
    (isRecord(tier) && (tier.id === 'priority' || tier.id === 'fast')),
  );
  const fromSpeedTiers = Array.isArray(item.additionalSpeedTiers) && item.additionalSpeedTiers.some(tier =>
    tier === 'fast' || tier === 'priority',
  );
  return fromServiceTiers || fromSpeedTiers;
}

/** Codex can paginate the catalog. Keep only exact matches for this host. */
export async function readCodexModels(rpc: Rpc, approved?: ReadonlySet<string>): Promise<ReadonlyMap<string, CodexModel>> {
  const models = new Map<string, CodexModel>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  for (let index = 0; index < 10; index++) {
    const { data, nextCursor } = await rpc('model/list', { modelProvider: 'openai', limit: 100, cursor, includeHidden: false });
    if (!Array.isArray(data) || data.length > 100) throw unreadableCatalog();
    for (const item of data) {
      if (!isRecord(item) || !isModelId(item.model) || (approved && !approved.has(item.model)) || item.hidden === true) continue;
      if (models.has(item.model)) throw unreadableCatalog();
      const label = typeof item.displayName === 'string' ? item.displayName.trim() : '';
      const modalities = Array.isArray(item.inputModalities) ? item.inputModalities : undefined;
      const efforts = Array.isArray(item.supportedReasoningEfforts) ? item.supportedReasoningEfforts : undefined;
      const supportedReasoningEfforts = efforts && Array.from(new Set(efforts
        .map(option => isRecord(option) ? option.reasoningEffort : undefined)
        .filter(isModelReasoningEffort)));
      const defaultReasoningEffort = isModelReasoningEffort(item.defaultReasoningEffort) &&
        supportedReasoningEfforts?.includes(item.defaultReasoningEffort) ? item.defaultReasoningEffort : undefined;
      models.set(item.model, {
        model: item.model,
        label: label && label.length <= 80 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(label) ? label : item.model,
        supportsImages: modalities?.includes('image'),
        supportsFast: supportsFastTier(item),
        supportedReasoningEfforts,
        defaultReasoningEffort,
        supportsText: !modalities || modalities.includes('text'),
        supportsLowEffort: !efforts || efforts.some(option => isRecord(option) && option.reasoningEffort === 'low'),
      });
    }
    if (models.size === approved?.size || nextCursor === undefined || nextCursor === null || nextCursor === '') return models;
    if (typeof nextCursor !== 'string' || nextCursor.length > 1024 || seenCursors.has(nextCursor)) throw unreadableCatalog();
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
  throw unreadableCatalog();
}
