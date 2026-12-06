import type { LggModule, LggPlan } from '../../contracts/command.ts';
import type { ModelPlanOptions, ModelReasoningEffort } from '../../contracts/services/planner.ts';
import type { Aabb } from '../../contracts/world.ts';
import { isRecord } from './json.ts';
import {
  allowedOpenCreationMaterials, isModelId, isModelReasoningEffort,
} from './protocol.ts';
import { maxGridCandidateBytes, readLggCoarsePlan, readLggModule } from './structure-candidate.ts';

const maxStreamBufferChars = 131_072;
const axes = [0, 1, 2] as const;

export type ModelPlanStageEvent =
  | {
      readonly stage: 'turn-started';
      readonly model: string;
      readonly serviceTier?: 'priority';
      readonly requestedReasoningEffort?: ModelReasoningEffort;
    }
  | { readonly stage: 'reasoning' }
  | { readonly stage: 'drafting' };

export interface ModelPlanStreamOptions extends ModelPlanOptions {
  readonly onPlanStage?: (event: ModelPlanStageEvent) => void;
  readonly onCoarsePlan?: (plan: LggPlan) => void;
  readonly onModuleReady?: (module: LggModule) => void;
}

export type TemplatePreviewExpander = (
  templateValue: unknown,
  allowedMaterials: ReadonlySet<string>,
) => { readonly plan: LggPlan; readonly modules: readonly LggModule[] } | undefined;

export interface StructureStreamParserOptions {
  readonly allowTemplatePreview?: boolean;
  readonly allowedMaterials?: ReadonlySet<string>;
  readonly expandTemplate?: TemplatePreviewExpander;
  readonly onCoarsePlan?: (plan: LggPlan) => void;
  readonly onModuleReady?: (module: LggModule) => void;
}

export interface StructureStreamParser {
  push(delta: string): void;
  readonly coarsePlan: LggPlan | undefined;
  readonly emittedModules: number;
  readonly aborted: boolean;
}

export const defaultAllowedStreamMaterials: ReadonlySet<string> = allowedOpenCreationMaterials;

/** Validate an incoming wire coarse-plan packet using the single-source candidate validator. */
export function parseStreamCoarsePlan(value: unknown): LggPlan {
  const checked = readLggCoarsePlan(value);
  if (!checked.ok) throw new Error(checked.message);
  return checked.plan;
}

/** Validate an incoming wire module-ready packet using the single-source candidate validator and allowed material catalog. */
export function parseStreamModule(
  value: unknown,
  coarsePlan: LggPlan,
  allowedMaterials: ReadonlySet<string> = allowedOpenCreationMaterials,
): LggModule {
  const checked = readLggModule(value, coarsePlan);
  if (!checked.ok) throw new Error(checked.message);
  const mat = checked.module.description.materialId;
  if (typeof mat !== 'string' || !allowedMaterials.has(mat)) {
    throw new Error('Unsupported material');
  }
  return checked.module;
}

export function readPlanStageEvent(value: unknown): ModelPlanStageEvent | undefined {
  if (!isRecord(value) || typeof value.stage !== 'string') return undefined;
  if (value.stage === 'reasoning' || value.stage === 'drafting') {
    return Object.keys(value).length === 1 ? { stage: value.stage } : undefined;
  }
  if (value.stage === 'turn-started') {
    if (!isModelId(value.model)) return undefined;
    if (value.serviceTier !== undefined && value.serviceTier !== 'priority') return undefined;
    if (value.requestedReasoningEffort !== undefined && !isModelReasoningEffort(value.requestedReasoningEffort)) {
      return undefined;
    }
    const allowed = new Set(['stage', 'model', 'serviceTier', 'requestedReasoningEffort']);
    if (Object.keys(value).some(key => !allowed.has(key))) return undefined;
    return {
      stage: 'turn-started',
      model: value.model,
      ...(value.serviceTier === 'priority' && { serviceTier: 'priority' as const }),
      ...(value.requestedReasoningEffort !== undefined && { requestedReasoningEffort: value.requestedReasoningEffort }),
    };
  }
  return undefined;
}

function boxesIntersect(a: Aabb, b: Aabb): boolean {
  return a.min[0] < b.max[0] && b.min[0] < a.max[0] &&
    a.min[1] < b.max[1] && b.min[1] < a.max[1] &&
    a.min[2] < b.max[2] && b.min[2] < a.max[2];
}

function cutBox(bounds: Aabb, cutout: Aabb): Aabb[] {
  const min: [number, number, number] = [...bounds.min];
  const max: [number, number, number] = [...bounds.max];
  const pieces: Aabb[] = [];
  for (const axis of axes) {
    if (min[axis] < cutout.min[axis]) {
      const face: [number, number, number] = [...max];
      face[axis] = cutout.min[axis];
      pieces.push({ min: [...min], max: face });
      min[axis] = face[axis];
    }
    if (cutout.max[axis] < max[axis]) {
      const face: [number, number, number] = [...min];
      face[axis] = cutout.max[axis];
      pieces.push({ min: face, max: [...max] });
      max[axis] = face[axis];
    }
  }
  return pieces;
}

function subtractCutout(pieces: readonly Aabb[], cutout: Aabb): Aabb[] {
  const next: Aabb[] = [];
  for (const piece of pieces) {
    if (!boxesIntersect(piece, cutout)) {
      next.push(piece);
      continue;
    }
    const overlap: Aabb = {
      min: [
        Math.max(piece.min[0], cutout.min[0]),
        Math.max(piece.min[1], cutout.min[1]),
        Math.max(piece.min[2], cutout.min[2]),
      ],
      max: [
        Math.min(piece.max[0], cutout.max[0]),
        Math.min(piece.max[1], cutout.max[1]),
        Math.min(piece.max[2], cutout.max[2]),
      ],
    };
    for (const part of cutBox(piece, overlap)) next.push(part);
  }
  return next;
}

/** Resolve preview solid boxes for one streamed module, matching grid-lgg cutout & cutouts[] semantics. */
export function resolveModulePreviewBoxes(moduleBounds: Aabb, module: LggModule): Aabb[] {
  const desc = module.description;
  let pieces: Aabb[] = [moduleBounds];
  if (Object.hasOwn(desc, 'cutout') && desc.cutout && typeof desc.cutout === 'object') {
    pieces = subtractCutout(pieces, desc.cutout as unknown as Aabb);
  } else if (Object.hasOwn(desc, 'cutouts') && Array.isArray(desc.cutouts)) {
    for (const raw of desc.cutouts) {
      if (raw && typeof raw === 'object') {
        pieces = subtractCutout(pieces, raw as unknown as Aabb);
      }
    }
  }
  return pieces.length > 0 ? pieces : [moduleBounds];
}

type ParserPhase =
  | 'root-open'
  | 'root-key'
  | 'root-colon'
  | 'root-value'
  | 'root-comma'
  | 'struct-key'
  | 'struct-colon'
  | 'struct-value'
  | 'struct-comma'
  | 'template-capture'
  | 'plan-capture'
  | 'modules-open'
  | 'modules-item'
  | 'modules-capture'
  | 'modules-comma'
  | 'done'
  | 'aborted';

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
}

function isPrimitiveDelimiter(ch: string): boolean {
  return isWhitespace(ch) || ch === ',' || ch === '}' || ch === ']';
}

/**
 * Single-source O(N) linear incremental JSON state-machine parser for streamed structure turns.
 * Uses readLggCoarsePlan / readLggModule / allowedOpenCreationMaterials — identical to final parseModelOutput.
 */
export function createStructureStreamParser(options: StructureStreamParserOptions = {}): StructureStreamParser {
  const allowedMaterials = options.allowedMaterials ?? allowedOpenCreationMaterials;
  let buffer = '';
  let pos = 0;
  let phase: ParserPhase = 'root-open';
  let actionValue: string | undefined;
  let currentKey: string | undefined;
  let coarsePlan: LggPlan | undefined;
  let structObjectStart = -1;
  let templateCapturesWholeStruct = false;
  const emittedModuleIds = new Set<string>();

  // Resumable string reader state
  let readingString = false;
  let strStart = -1;
  let strEscaped = false;

  // Resumable balanced container/value skip or capture state
  let captureStart = -1;
  let captureDepth = 0;
  let captureInString = false;
  let captureEscaped = false;
  let skipTarget: 'root-comma' | 'struct-comma' | undefined;
  let skipPrimitive = false;

  function abort(): void {
    phase = 'aborted';
  }

  function skipWs(): void {
    while (pos < buffer.length && isWhitespace(buffer[pos]!)) pos++;
  }

  function readJsonString(): string | undefined {
    if (!readingString) {
      if (buffer[pos] !== '"') {
        abort();
        return undefined;
      }
      readingString = true;
      strStart = pos;
      strEscaped = false;
      pos++;
    }
    while (pos < buffer.length) {
      const ch = buffer[pos]!;
      pos++;
      if (strEscaped) {
        strEscaped = false;
      } else if (ch === '\\') {
        strEscaped = true;
      } else if (ch === '"') {
        const raw = buffer.slice(strStart, pos);
        readingString = false;
        strStart = -1;
        try {
          return JSON.parse(raw) as string;
        } catch {
          abort();
          return undefined;
        }
      }
    }
    return undefined;
  }

  function captureBalanced(openChar: '{' | '['): string | undefined {
    const closeChar = openChar === '{' ? '}' : ']';
    if (captureStart < 0) {
      if (buffer[pos] !== openChar) {
        abort();
        return undefined;
      }
      captureStart = pos;
      captureDepth = 1;
      captureInString = false;
      captureEscaped = false;
      pos++;
    }
    while (pos < buffer.length) {
      const ch = buffer[pos]!;
      pos++;
      if (captureInString) {
        if (captureEscaped) captureEscaped = false;
        else if (ch === '\\') captureEscaped = true;
        else if (ch === '"') captureInString = false;
      } else if (ch === '"') {
        captureInString = true;
      } else if (ch === openChar) {
        captureDepth++;
      } else if (ch === closeChar) {
        captureDepth--;
        if (captureDepth === 0) {
          const slice = buffer.slice(captureStart, pos);
          captureStart = -1;
          return slice;
        }
      }
    }
    return undefined;
  }

  function skipAnyValue(nextPhase: 'root-comma' | 'struct-comma'): boolean {
    if (!skipTarget) {
      skipTarget = nextPhase;
      skipPrimitive = false;
      captureStart = -1;
      captureDepth = 0;
      captureInString = false;
      captureEscaped = false;
    }
    if (captureStart >= 0) {
      const openChar = buffer[captureStart] as '{' | '[';
      const done = captureBalanced(openChar);
      if (done === undefined) return false;
      skipTarget = undefined;
      phase = nextPhase;
      return true;
    }
    if (readingString) {
      const done = readJsonString();
      if (done === undefined) return false;
      skipTarget = undefined;
      phase = nextPhase;
      return true;
    }
    if (skipPrimitive) {
      while (pos < buffer.length && !isPrimitiveDelimiter(buffer[pos]!)) pos++;
      if (pos >= buffer.length) return false;
      skipPrimitive = false;
      skipTarget = undefined;
      phase = nextPhase;
      return true;
    }
    skipWs();
    if (pos >= buffer.length) return false;
    const ch = buffer[pos]!;
    if (ch === '{' || ch === '[') {
      const done = captureBalanced(ch);
      if (done === undefined) return false;
      skipTarget = undefined;
      phase = nextPhase;
      return true;
    }
    if (ch === '"') {
      const done = readJsonString();
      if (done === undefined) return false;
      skipTarget = undefined;
      phase = nextPhase;
      return true;
    }
    skipPrimitive = true;
    while (pos < buffer.length && !isPrimitiveDelimiter(buffer[pos]!)) pos++;
    if (pos >= buffer.length) return false;
    skipPrimitive = false;
    skipTarget = undefined;
    phase = nextPhase;
    return true;
  }

  function emitCoarsePlan(plan: LggPlan): void {
    if (coarsePlan) return;
    coarsePlan = plan;
    options.onCoarsePlan?.(plan);
  }

  function emitValidatedModule(rawJson: string): boolean {
    if (!coarsePlan) {
      abort();
      return false;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      abort();
      return false;
    }
    const checked = readLggModule(parsed, coarsePlan);
    if (!checked.ok) {
      abort();
      return false;
    }
    const mat = checked.module.description.materialId;
    if (typeof mat !== 'string' || !allowedMaterials.has(mat)) {
      abort();
      return false;
    }
    if (emittedModuleIds.has(checked.module.moduleId)) {
      abort();
      return false;
    }
    emittedModuleIds.add(checked.module.moduleId);
    options.onModuleReady?.(checked.module);
    return true;
  }

  function advance(): void {
    while (phase !== 'done' && phase !== 'aborted') {
      if (skipTarget) {
        if (!skipAnyValue(skipTarget)) return;
        continue;
      }
      if (phase === 'root-open') {
        skipWs();
        if (pos >= buffer.length) return;
        if (buffer[pos] !== '{') { abort(); return; }
        pos++;
        phase = 'root-key';
      } else if (phase === 'root-key') {
        skipWs();
        if (pos >= buffer.length) return;
        if (buffer[pos] === '}') { pos++; phase = 'done'; return; }
        const key = readJsonString();
        if (key === undefined) return;
        currentKey = key;
        phase = 'root-colon';
      } else if (phase === 'root-colon') {
        skipWs();
        if (pos >= buffer.length) return;
        if (buffer[pos] !== ':') { abort(); return; }
        pos++;
        phase = 'root-value';
      } else if (phase === 'root-value') {
        skipWs();
        if (pos >= buffer.length) return;
        if (currentKey === 'action') {
          const val = readJsonString();
          if (val === undefined) return;
          actionValue = val;
          if (val !== 'structure') { abort(); return; }
          phase = 'root-comma';
        } else if (currentKey === 'color' || currentKey === 'message') {
          if (buffer.length - pos < 4) return;
          if (buffer.slice(pos, pos + 4) !== 'null') { abort(); return; }
          pos += 4;
          phase = 'root-comma';
        } else if (currentKey === 'structure') {
          if (actionValue !== undefined && actionValue !== 'structure') { abort(); return; }
          if (buffer[pos] === 'n') { abort(); return; }
          if (buffer[pos] !== '{') { abort(); return; }
          structObjectStart = pos;
          pos++;
          phase = 'struct-key';
        } else {
          if (!skipAnyValue('root-comma')) return;
        }
      } else if (phase === 'root-comma') {
        skipWs();
        if (pos >= buffer.length) return;
        const ch = buffer[pos]!;
        if (ch === ',') { pos++; phase = 'root-key'; }
        else if (ch === '}') { pos++; phase = 'done'; return; }
        else { abort(); return; }
      } else if (phase === 'struct-key') {
        skipWs();
        if (pos >= buffer.length) return;
        if (buffer[pos] === '}') { pos++; phase = 'root-comma'; continue; }
        const key = readJsonString();
        if (key === undefined) return;
        currentKey = key;
        phase = 'struct-colon';
      } else if (phase === 'struct-colon') {
        skipWs();
        if (pos >= buffer.length) return;
        if (buffer[pos] !== ':') { abort(); return; }
        pos++;
        phase = 'struct-value';
      } else if (phase === 'struct-value') {
        skipWs();
        if (pos >= buffer.length) return;
        if (currentKey === 'template' && options.allowTemplatePreview && options.expandTemplate) {
          if (buffer[pos] === '{') {
            templateCapturesWholeStruct = false;
          } else if (structObjectStart >= 0) {
            templateCapturesWholeStruct = true;
            pos = structObjectStart;
          } else {
            abort();
            return;
          }
          phase = 'template-capture';
        } else if (currentKey === 'plan') {
          phase = 'plan-capture';
        } else if (currentKey === 'modules') {
          phase = 'modules-open';
        } else {
          if (!skipAnyValue('struct-comma')) return;
        }
      } else if (phase === 'template-capture') {
        const raw = captureBalanced('{');
        if (raw === undefined) return;
        try {
          const parsed: unknown = JSON.parse(raw);
          const expanded = options.expandTemplate?.(parsed, allowedMaterials);
          if (!expanded) { abort(); return; }
          emitCoarsePlan(expanded.plan);
          for (const mod of expanded.modules) {
            if (!emittedModuleIds.has(mod.moduleId)) {
              emittedModuleIds.add(mod.moduleId);
              options.onModuleReady?.(mod);
            }
          }
          phase = templateCapturesWholeStruct ? 'root-comma' : 'struct-comma';
        } catch {
          abort();
          return;
        }
      } else if (phase === 'plan-capture') {
        const raw = captureBalanced('{');
        if (raw === undefined) return;
        try {
          const parsed: unknown = JSON.parse(raw);
          const checked = readLggCoarsePlan(parsed);
          if (!checked.ok) { abort(); return; }
          emitCoarsePlan(checked.plan);
          phase = 'struct-comma';
        } catch {
          abort();
          return;
        }
      } else if (phase === 'modules-open') {
        skipWs();
        if (pos >= buffer.length) return;
        if (buffer[pos] !== '[') { abort(); return; }
        pos++;
        phase = 'modules-item';
      } else if (phase === 'modules-item') {
        skipWs();
        if (pos >= buffer.length) return;
        if (buffer[pos] === ']') { pos++; phase = 'struct-comma'; continue; }
        phase = 'modules-capture';
      } else if (phase === 'modules-capture') {
        const raw = captureBalanced('{');
        if (raw === undefined) return;
        if (!emitValidatedModule(raw)) return;
        phase = 'modules-comma';
      } else if (phase === 'modules-comma') {
        skipWs();
        if (pos >= buffer.length) return;
        const ch = buffer[pos]!;
        if (ch === ',') { pos++; phase = 'modules-item'; }
        else if (ch === ']') { pos++; phase = 'struct-comma'; }
        else { abort(); return; }
      } else if (phase === 'struct-comma') {
        skipWs();
        if (pos >= buffer.length) return;
        const ch = buffer[pos]!;
        if (ch === ',') { pos++; phase = 'struct-key'; }
        else if (ch === '}') { pos++; phase = 'root-comma'; }
        else { abort(); return; }
      }
    }
  }

  return {
    push(delta: string): void {
      if (phase === 'done' || phase === 'aborted' || !delta) return;
      if (buffer.length + delta.length > maxStreamBufferChars || buffer.length + delta.length > maxGridCandidateBytes * 2) {
        abort();
        return;
      }
      buffer += delta;
      advance();
    },
    get coarsePlan(): LggPlan | undefined {
      return coarsePlan;
    },
    get emittedModules(): number {
      return emittedModuleIds.size;
    },
    get aborted(): boolean {
      return phase === 'aborted';
    },
  };
}
