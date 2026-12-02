export const doorColors = ['#aa3a2b', '#315ebf', '#307e57', '#cb9129', '#995d39'] as const;
export type DoorColor = typeof doorColors[number];
export type ModelCommand =
  | { type: 'build' | 'add-floor' | 'undo' }
  | { type: 'paint-door'; color: DoorColor };
export type ModelResult =
  | { kind: 'command'; command: ModelCommand }
  | { kind: 'clarification'; message: string };
export interface ModelRoute {
  kind: 'codex';
  provider: 'openai';
  model: string;
  threadId: string;
  turnId: string;
}
export interface ModelPlanSuccess {
  ok: true;
  requestId: string;
  route: ModelRoute;
  result: ModelResult;
}
export interface ModelPlanFailure {
  ok: false;
  requestId?: string;
  code: string;
  message: string;
}
export type ModelPlanResponse = ModelPlanSuccess | ModelPlanFailure;
export interface ModelPlanStatus {
  configured: boolean;
  model?: string;
  provider?: 'openai';
  code?: string;
}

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
