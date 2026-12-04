import type { LggModule, LggPlan } from '../../contracts/command.ts';
import { maxGridCandidateBytes, readLggCoarsePlan, readLggModule } from './structure-candidate.ts';
import { expandStructureTemplate } from './structure-templates.ts';

export interface StructureStreamParserOptions {
  readonly allowTemplatePreview: boolean;
  readonly allowedMaterials: ReadonlySet<string>;
  readonly onCoarsePlan?: (plan: LggPlan) => void;
  readonly onModuleReady?: (module: LggModule) => void;
}

export interface StructureStreamParser {
  push(delta: string): void;
  readonly coarsePlan: LggPlan | undefined;
  readonly emittedModules: number;
  readonly aborted: boolean;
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
 * Strict O(N) linear incremental JSON state-machine parser for streamed model structure turns.
 *
 * - Advances a single forward cursor across arbitrary delta chunk boundaries without rescanning.
 * - Verifies exact JSON root path: root.action === "structure", root.color === null, root.message === null.
 * - Extracts compact templates (aircraft-v1 / pony-v1) or freeform root.structure.plan followed by
 *   each element of root.structure.modules[i], never matching nested "modules" inside plan or strings.
 * - Validates every coarse plan and module strictly before emitting; fails closed on any violation.
 */
export function createStructureStreamParser(options: StructureStreamParserOptions): StructureStreamParser {
  let buffer = '';
  let pos = 0;
  let phase: ParserPhase = 'root-open';
  let actionValue: string | undefined;
  let currentKey: string | undefined;
  let structObjStart = -1;
  let coarsePlan: LggPlan | undefined;
  const emittedModuleIds = new Set<string>();

  // Resumable string reader state
  let readingString = false;
  let strStart = -1;
  let strEscaped = false;

  // Resumable balanced container capture state (for template, plan, modules[i], or skipped nested values)
  let capStart = -1;
  let capDepth = 0;
  let capOpen = '{';
  let capClose = '}';
  let capInString = false;
  let capEscaped = false;

  // Resumable primitive reader state (for null / booleans / numbers)
  let primStart = -1;

  // Resumable skip-value wrapper
  let skipping = false;
  let skipKind: 'none' | 'string' | 'container' | 'primitive' = 'none';

  function abort(): void {
    phase = 'aborted';
    readingString = false;
    skipping = false;
    skipKind = 'none';
    primStart = -1;
  }

  function skipWs(): boolean {
    while (pos < buffer.length && isWhitespace(buffer[pos]!)) pos++;
    return pos < buffer.length;
  }

  function stepReadString(): string | undefined {
    if (!readingString) {
      if (!skipWs()) return undefined;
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
      const ch = buffer[pos++]!;
      if (strEscaped) {
        strEscaped = false;
        continue;
      }
      if (ch === '\\') {
        strEscaped = true;
        continue;
      }
      if (ch === '"') {
        readingString = false;
        try {
          const parsed: unknown = JSON.parse(buffer.slice(strStart, pos));
          if (typeof parsed !== 'string') {
            abort();
            return undefined;
          }
          return parsed;
        } catch {
          abort();
          return undefined;
        }
      }
    }
    return undefined;
  }

  function stepReadPrimitive(): string | undefined {
    if (primStart < 0) {
      if (!skipWs()) return undefined;
      primStart = pos;
    }
    while (pos < buffer.length) {
      const ch = buffer[pos]!;
      if (isPrimitiveDelimiter(ch)) {
        const token = buffer.slice(primStart, pos);
        primStart = -1;
        return token;
      }
      pos++;
    }
    return undefined;
  }

  function startContainer(openChar: '{' | '[', startAt: number, initialDepth: number): void {
    capStart = startAt;
    capOpen = openChar;
    capClose = openChar === '{' ? '}' : ']';
    capDepth = initialDepth;
    capInString = false;
    capEscaped = false;
  }

  function stepCaptureContainer(): string | undefined {
    while (pos < buffer.length) {
      const ch = buffer[pos++]!;
      if (capInString) {
        if (capEscaped) capEscaped = false;
        else if (ch === '\\') capEscaped = true;
        else if (ch === '"') capInString = false;
        continue;
      }
      if (ch === '"') {
        capInString = true;
      } else if (ch === capOpen) {
        capDepth++;
      } else if (ch === capClose) {
        capDepth--;
        if (capDepth === 0) {
          return buffer.slice(capStart, pos);
        }
      }
    }
    return undefined;
  }

  function stepSkipValue(): boolean {
    if (!skipping) {
      if (!skipWs()) return false;
      const ch = buffer[pos]!;
      skipping = true;
      if (ch === '"') {
        skipKind = 'string';
      } else if (ch === '{' || ch === '[') {
        skipKind = 'container';
        startContainer(ch, pos, 1);
        pos++;
      } else {
        skipKind = 'primitive';
        primStart = pos;
      }
    }
    if (skipKind === 'string') {
      const s = stepReadString();
      if (s === undefined) return false;
    } else if (skipKind === 'container') {
      const raw = stepCaptureContainer();
      if (raw === undefined) return false;
    } else if (skipKind === 'primitive') {
      const tok = stepReadPrimitive();
      if (tok === undefined) return false;
    }
    skipping = false;
    skipKind = 'none';
    return true;
  }

  function emitCoarse(plan: LggPlan): void {
    coarsePlan = plan;
    if (options.onCoarsePlan) {
      try { options.onCoarsePlan(plan); } catch {}
    }
  }

  function emitModule(module: LggModule): void {
    emittedModuleIds.add(module.moduleId);
    if (options.onModuleReady) {
      try { options.onModuleReady(module); } catch {}
    }
  }

  function pump(): void {
    while (phase !== 'done' && phase !== 'aborted') {
      if (phase === 'root-open') {
        if (!skipWs()) return;
        if (buffer[pos] !== '{') { abort(); return; }
        pos++;
        phase = 'root-key';
        continue;
      }

      if (phase === 'root-key') {
        if (!readingString) {
          if (!skipWs()) return;
          if (buffer[pos] === '}') { phase = 'done'; return; }
        }
        const key = stepReadString();
        if (key === undefined) return;
        currentKey = key;
        phase = 'root-colon';
        continue;
      }

      if (phase === 'root-colon') {
        if (!skipWs()) return;
        if (buffer[pos] !== ':') { abort(); return; }
        pos++;
        phase = 'root-value';
        continue;
      }

      if (phase === 'root-value') {
        if (currentKey === 'action') {
          const val = stepReadString();
          if (val === undefined) return;
          actionValue = val;
          if (val !== 'structure') { abort(); return; }
          phase = 'root-comma';
          continue;
        }
        if (currentKey === 'color' || currentKey === 'message') {
          const tok = stepReadPrimitive();
          if (tok === undefined) return;
          if (tok !== 'null') { abort(); return; }
          phase = 'root-comma';
          continue;
        }
        if (currentKey === 'structure') {
          if (!skipWs()) return;
          if (actionValue !== 'structure' || buffer[pos] !== '{') { abort(); return; }
          structObjStart = pos;
          pos++;
          phase = 'struct-key';
          continue;
        }
        if (!stepSkipValue()) return;
        phase = 'root-comma';
        continue;
      }

      if (phase === 'root-comma') {
        if (!skipWs()) return;
        const ch = buffer[pos]!;
        if (ch === ',') { pos++; phase = 'root-key'; continue; }
        if (ch === '}') { pos++; phase = 'done'; return; }
        abort();
        return;
      }

      if (phase === 'struct-key') {
        if (!readingString) {
          if (!skipWs()) return;
          if (buffer[pos] === '}') { pos++; phase = 'done'; return; }
        }
        const key = stepReadString();
        if (key === undefined) return;
        currentKey = key;
        if (key === 'template') {
          if (!options.allowTemplatePreview) { abort(); return; }
          startContainer('{', structObjStart, 1);
          phase = 'template-capture';
          continue;
        }
        phase = 'struct-colon';
        continue;
      }

      if (phase === 'template-capture') {
        const raw = stepCaptureContainer();
        if (raw === undefined) return;
        try {
          const parsed: unknown = JSON.parse(raw);
          const expanded = expandStructureTemplate(parsed);
          if (!expanded) { abort(); return; }
          const validPlan = readLggCoarsePlan(expanded.plan);
          const validModules = expanded.modules.map(mod => readLggModule(mod, validPlan, options.allowedMaterials));
          emitCoarse(validPlan);
          for (const mod of validModules) emitModule(mod);
          phase = 'done';
        } catch {
          abort();
        }
        return;
      }

      if (phase === 'struct-colon') {
        if (!skipWs()) return;
        if (buffer[pos] !== ':') { abort(); return; }
        pos++;
        phase = 'struct-value';
        continue;
      }

      if (phase === 'struct-value') {
        if (currentKey === 'plan') {
          if (coarsePlan) { abort(); return; }
          if (!skipWs()) return;
          if (buffer[pos] !== '{') { abort(); return; }
          startContainer('{', pos, 1);
          pos++;
          phase = 'plan-capture';
          continue;
        }
        if (currentKey === 'modules') {
          if (!coarsePlan) { abort(); return; }
          phase = 'modules-open';
          continue;
        }
        abort();
        return;
      }

      if (phase === 'plan-capture') {
        const raw = stepCaptureContainer();
        if (raw === undefined) return;
        try {
          const parsed: unknown = JSON.parse(raw);
          const plan = readLggCoarsePlan(parsed);
          if (plan.mobility === 'flying') { abort(); return; }
          emitCoarse(plan);
          phase = 'struct-comma';
          continue;
        } catch {
          abort();
          return;
        }
      }

      if (phase === 'struct-comma') {
        if (!skipWs()) return;
        const ch = buffer[pos]!;
        if (ch === ',') { pos++; phase = 'struct-key'; continue; }
        if (ch === '}') { pos++; phase = 'done'; return; }
        abort();
        return;
      }

      if (phase === 'modules-open') {
        if (!skipWs()) return;
        if (buffer[pos] !== '[') { abort(); return; }
        pos++;
        phase = 'modules-item';
        continue;
      }

      if (phase === 'modules-item') {
        if (!skipWs()) return;
        const ch = buffer[pos]!;
        if (ch === ']') { pos++; phase = 'done'; return; }
        if (ch !== '{') { abort(); return; }
        startContainer('{', pos, 1);
        pos++;
        phase = 'modules-capture';
        continue;
      }

      if (phase === 'modules-capture') {
        const raw = stepCaptureContainer();
        if (raw === undefined) return;
        if (!coarsePlan) { abort(); return; }
        try {
          const parsed: unknown = JSON.parse(raw);
          const mod = readLggModule(parsed, coarsePlan, options.allowedMaterials);
          if (emittedModuleIds.has(mod.moduleId)) { abort(); return; }
          emitModule(mod);
          phase = 'modules-comma';
          continue;
        } catch {
          abort();
          return;
        }
      }

      if (phase === 'modules-comma') {
        if (!skipWs()) return;
        const ch = buffer[pos]!;
        if (ch === ',') { pos++; phase = 'modules-item'; continue; }
        if (ch === ']') { pos++; phase = 'done'; return; }
        abort();
        return;
      }
    }
  }

  return {
    push(delta: string) {
      if (!delta || phase === 'done' || phase === 'aborted') return;
      if (buffer.length + delta.length > maxGridCandidateBytes) {
        abort();
        return;
      }
      buffer += delta;
      pump();
    },
    get coarsePlan() { return coarsePlan; },
    get emittedModules() { return emittedModuleIds.size; },
    get aborted() { return phase === 'aborted'; },
  };
}
