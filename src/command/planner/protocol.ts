import type { DoorColor, ModelResult, ModelRoute } from '../../contracts/services/planner.ts';

export type {
  DoorColor, ModelCommand, ModelPlanFailure, ModelPlanResponse, ModelPlanStatus, ModelPlanSuccess,
  ModelResult, ModelRoute,
} from '../../contracts/services/planner.ts';

export const maxModelProtocolBytes = 1_048_576;
const encoder = new TextEncoder();

export const doorColors = ['#aa3a2b', '#315ebf', '#307e57', '#cb9129', '#995d39'] as const satisfies readonly DoorColor[];

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isRoute(value: unknown): value is ModelRoute {
  if (!isRecord(value) || value.kind !== 'codex' || value.provider !== 'openai') return false;
  return [value.model, value.threadId, value.turnId].every(item => typeof item === 'string' && item.length > 0);
}

export function isModelResult(value: unknown): value is ModelResult {
  if (!isRecord(value)) return false;
  if (value.kind === 'clarification') {
    return typeof value.message === 'string' && value.message.trim().length > 0 && value.message.length <= 240;
  }
  if (value.kind !== 'command' || !isRecord(value.command)) return false;
  const command = value.command;
  return command.type === 'paint-door'
    ? Object.keys(command).length === 2 && doorColors.some(color => color === command.color)
    : Object.keys(command).length === 1 && ['build', 'add-floor', 'undo'].some(type => type === command.type);
}

/** Interpret the final assistant text without rewriting the text used as provenance. */
export function parseModelOutput(output: string): ModelResult | undefined {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || Object.keys(value).length !== 3) return undefined;
  if (value.action === 'clarify' && value.color === null && typeof value.message === 'string' &&
      value.message.trim().length > 0 && value.message.length <= 240) {
    return { kind: 'clarification', message: value.message.trim() };
  }
  if (value.message !== null) return undefined;
  if (value.action === 'paint-door') {
    const color = doorColors.find(item => item === value.color);
    if (color) return { kind: 'command', command: { type: 'paint-door', color } };
  }
  if ((value.action === 'build' || value.action === 'add-floor' || value.action === 'undo') && value.color === null) {
    return { kind: 'command', command: { type: value.action } };
  }
  return undefined;
}

export function isModelOutputFor(output: unknown, result: ModelResult): output is string {
  if (typeof output !== 'string' || output.length > maxModelProtocolBytes ||
      encoder.encode(output).byteLength > maxModelProtocolBytes) return false;
  const parsed = parseModelOutput(output);
  if (!parsed) return false;
  if (parsed.kind === 'clarification') {
    return result.kind === 'clarification' && parsed.message === result.message;
  }
  return result.kind === 'command' && parsed.command.type === result.command.type &&
    (parsed.command.type !== 'paint-door' ||
      (result.command.type === 'paint-door' && parsed.command.color === result.command.color));
}
