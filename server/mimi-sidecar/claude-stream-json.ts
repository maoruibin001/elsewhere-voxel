import type { LggModule, LggPlan } from '../../src/contracts/command.ts';
import { isRecord, parseModelOutput, type ModelResult, type ModelWireFormat } from '../../src/command/planner/protocol.ts';
import { readGridBoxCandidate } from '../../src/command/planner/structure-candidate.ts';

export interface ClaudeStreamProgress {
  readonly stage: 'init' | 'plan-bounds' | 'module' | 'completed';
  readonly sessionId?: string;
  readonly model?: string;
  readonly plan?: LggPlan;
  readonly module?: LggModule;
  readonly finalResult?: ModelResult;
  readonly rawOutput?: string;
}

/**
 * Parses Claude Code `--output-format stream-json` NDJSON lines (`AI-04` & `BL-02`),
 * emitting incremental `plan` coarse bounds and `module` fragments before the final composite turn result.
 */
export function parseClaudeStreamJsonLines(
  ndjsonLines: readonly string[],
  format: ModelWireFormat = true,
): readonly ClaudeStreamProgress[] {
  const events: ClaudeStreamProgress[] = [];
  let sessionId = 'claude-session';
  let model = 'claude-sonnet-4';
  const collectedModules: LggModule[] = [];
  let latestPlan: LggPlan | undefined;

  for (const rawLine of ndjsonLines) {
    const line = rawLine.trim();
    if (!line) continue;
    let packet: unknown;
    try {
      packet = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(packet)) continue;

    if (packet.type === 'system' && packet.subtype === 'init') {
      if (typeof packet.session_id === 'string') sessionId = packet.session_id;
      if (typeof packet.model === 'string') model = packet.model;
      events.push({ stage: 'init', sessionId, model });
      continue;
    }

    if (packet.type === 'assistant' && isRecord(packet.message) && Array.isArray(packet.message.content)) {
      for (const block of packet.message.content) {
        if (!isRecord(block)) continue;
        if (block.type === 'tool_use' && block.name === 'plan' && isRecord(block.input)) {
          const candidate = readGridBoxCandidate({
            plan: block.input,
            modules: Array.isArray((block.input as Record<string, unknown>).modules)
              ? ((block.input as Record<string, unknown>).modules as Record<string, unknown>[]).map((m) => ({
                  moduleId: m.moduleId,
                  revision: 1,
                  description: { kind: 'grid-box-v1', materialId: 'stone' },
                }))
              : [],
          });
          if (candidate.ok) {
            latestPlan = candidate.plan;
            events.push({ stage: 'plan-bounds', sessionId, model, plan: candidate.plan });
          }
        } else if (block.type === 'tool_use' && block.name === 'module' && isRecord(block.input) && latestPlan) {
          const modCandidate = block.input as unknown as LggModule;
          if (typeof modCandidate.moduleId === 'string') {
            collectedModules.push(modCandidate);
            events.push({ stage: 'module', sessionId, model, module: modCandidate });
          }
        }
      }
      continue;
    }

    if (packet.type === 'result' && typeof packet.result === 'string') {
      const parsed = parseModelOutput(packet.result, format);
      if (parsed) {
        events.push({ stage: 'completed', sessionId, model, finalResult: parsed, rawOutput: packet.result });
      } else if (latestPlan && collectedModules.length > 0) {
        const check = readGridBoxCandidate({ plan: latestPlan, modules: collectedModules });
        if (check.ok) {
          const synth: ModelResult = { kind: 'structure', plan: check.plan, modules: check.modules };
          events.push({ stage: 'completed', sessionId, model, finalResult: synth, rawOutput: packet.result });
        }
      }
    }
  }
  return events;
}

/** Next-message model selection & warm session pool (`AI-04`, §3.2). */
export function createWarmSessionSelector(initialModel: string) {
  let activeModel = initialModel;
  let stagedNextModel: string | null = null;
  const warmThreads = new Map<string, { readonly threadId: string; turns: number }>();

  return {
    stageModelForNextTurn(nextModel: string): void {
      stagedNextModel = nextModel;
    },
    beginTurn(): { readonly model: string; readonly threadId: string; readonly warmHit: boolean } {
      if (stagedNextModel !== null) {
        activeModel = stagedNextModel;
        stagedNextModel = null;
      }
      const existing = warmThreads.get(activeModel);
      if (existing) {
        existing.turns++;
        return { model: activeModel, threadId: existing.threadId, warmHit: true };
      }
      const threadId = `warm-${activeModel}-${warmThreads.size + 1}`;
      warmThreads.set(activeModel, { threadId, turns: 1 });
      return { model: activeModel, threadId, warmHit: false };
    },
    currentModel(): string {
      return activeModel;
    },
  };
}
