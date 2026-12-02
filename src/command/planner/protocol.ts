import type { DoorColor, ModelResult, ModelRoute } from '../../contracts/services/planner.ts';

export type {
  DoorColor, ModelCommand, ModelPlanFailure, ModelPlanResponse, ModelPlanStatus, ModelPlanSuccess,
  ModelResult, ModelRoute,
} from '../../contracts/services/planner.ts';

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
