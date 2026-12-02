import type { DoorColor, ModelResult, ModelRoute } from '../../contracts/services/planner.ts';
import { isRecord } from './json.ts';
import { maxGridCandidateBytes, readGridBoxCandidate } from './structure-candidate.ts';

export { isRecord } from './json.ts';
export type {
  DoorColor, ModelCommand, ModelPlanFailure, ModelPlanOptions, ModelPlanResponse, ModelPlanStatus, ModelPlanSuccess,
  ModelResult, ModelRoute,
} from '../../contracts/services/planner.ts';

export const maxModelProtocolBytes = 1_048_576;
export const structureCapability = 'structure-v1';
export const structureMaterial = 'stone';
const encoder = new TextEncoder();

export const doorColors = ['#aa3a2b', '#315ebf', '#307e57', '#cb9129', '#995d39'] as const satisfies readonly DoorColor[];

export function isRoute(value: unknown): value is ModelRoute {
  if (!isRecord(value) || value.kind !== 'codex' || value.provider !== 'openai') return false;
  return [value.model, value.threadId, value.turnId].every(item => typeof item === 'string' && item.length > 0);
}

export function readModelResult(value: unknown, acceptsStructure: boolean): ModelResult | undefined {
  if (!isRecord(value)) return undefined;
  if (value.kind === 'structure') {
    if (!acceptsStructure || Object.keys(value).length !== 3) return undefined;
    return readStructure({ plan: value.plan, modules: value.modules });
  }
  if (value.kind === 'clarification') {
    if (typeof value.message === 'string' && value.message.trim().length > 0 && value.message.length <= 240) {
      return { kind: 'clarification', message: value.message };
    }
    return undefined;
  }
  if (value.kind !== 'command' || !isRecord(value.command)) return undefined;
  const command = value.command;
  if (command.type === 'paint-door' && Object.keys(command).length === 2) {
    const color = doorColors.find(color => color === command.color);
    if (color) return { kind: 'command', command: { type: 'paint-door', color } };
  }
  if (Object.keys(command).length === 1 &&
      (command.type === 'build' || command.type === 'add-floor' || command.type === 'undo')) {
    return { kind: 'command', command: { type: command.type } };
  }
  return undefined;
}

function readStructure(value: unknown): ModelResult | undefined {
  const candidate = readGridBoxCandidate(value);
  if (!candidate.ok || candidate.modules.some(module => module.description.materialId !== structureMaterial)) return undefined;
  return { kind: 'structure', plan: candidate.plan, modules: candidate.modules };
}

/** Interpret the final assistant text without rewriting the text used as provenance. */
export function parseModelOutput(output: string, acceptsStructure = false): ModelResult | undefined {
  const byteLimit = acceptsStructure ? maxGridCandidateBytes : maxModelProtocolBytes;
  if (output.length > byteLimit || encoder.encode(output).byteLength > byteLimit) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || Object.keys(value).length !== (acceptsStructure ? 4 : 3)) return undefined;
  if (acceptsStructure) {
    if (value.action === 'structure' && value.color === null && value.message === null) {
      return readStructure(value.structure);
    }
    if (value.structure !== null) return undefined;
  }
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

export function isModelOutputFor(output: unknown, result: ModelResult, acceptsStructure: boolean): output is string {
  if (typeof output !== 'string') return false;
  const parsed = parseModelOutput(output, acceptsStructure);
  if (!parsed || parsed.kind !== result.kind) return false;
  if (parsed.kind === 'clarification') {
    return result.kind === 'clarification' && parsed.message === result.message;
  }
  if (parsed.kind === 'structure') {
    return result.kind === 'structure' &&
      JSON.stringify(parsed.plan) === JSON.stringify(result.plan) &&
      JSON.stringify(parsed.modules) === JSON.stringify(result.modules);
  }
  return result.kind === 'command' && parsed.command.type === result.command.type &&
    (parsed.command.type !== 'paint-door' ||
      (result.command.type === 'paint-door' && parsed.command.color === result.command.color));
}
