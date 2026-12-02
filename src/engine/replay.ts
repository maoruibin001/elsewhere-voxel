import type { FixedStep, JsonObject, JsonValue } from '../contracts/index.ts';
import { createFixedLoop } from './fixed-loop.ts';
import { createSeededRandom, type SeededRandom } from './seeded-random.ts';

export interface ReplayLog<Snapshot, Input> {
  readonly schemaVersion: 1;
  readonly seed: number;
  readonly tickRateHz: number;
  readonly initialState: Snapshot;
  readonly endTick: number;
  /** Ordered by nondecreasing tick. Inputs at the same tick run in log order. */
  readonly inputs: readonly { readonly simTick: number; readonly input: Input }[];
}

export interface ReplaySimulation<Input> {
  advance(step: FixedStep, inputs: readonly Input[]): void;
  /** Export authoritative simulation state, including any state hidden from rendering. */
  projectState(): JsonValue;
}

export interface TickHash {
  readonly simTick: number;
  readonly sha256: string;
}

function canonicalJson(value: JsonValue): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Projected state contains a non-finite number');
    return Object.is(value, -0) ? '-0' : JSON.stringify(value);
  }
  if (typeof value !== 'object') throw new TypeError('Projected state must be JSON data');

  if (Array.isArray(value)) {
    return `[${Array.from(value, canonicalJson).join(',')}]`;
  }

  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError('Project non-JSON objects into plain JSON data before hashing');
  }

  const record = value as JsonObject;
  const entries = Object.keys(record).sort().map((key) => {
    const entry = record[key];
    if (entry === undefined) throw new TypeError('Projected state contains an undefined field');
    return `${JSON.stringify(key)}:${canonicalJson(entry)}`;
  });
  return `{${entries.join(',')}}`;
}

/** Hash a JSON projection. Key order is normalized; sequence order is preserved. */
export async function hashWorldState(state: JsonValue, randomState: number): Promise<string> {
  const canonical = canonicalJson({ state, randomState });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Run an isolated simulation from the log, hashing tick 0 and every completed tick.
 * Digests happen between steps. The simulation callback itself never awaits.
 */
export async function replayInputLog<Snapshot, Input>(
  source: ReplayLog<Snapshot, Input>,
  createSimulation: (initialState: Snapshot, random: SeededRandom) => ReplaySimulation<Input>,
): Promise<TickHash[]> {
  const log = structuredClone(source);
  if (log.schemaVersion !== 1) throw new RangeError('Unsupported replay log schema');
  if (!Number.isSafeInteger(log.endTick) || log.endTick < 0) {
    throw new RangeError('endTick must be a nonnegative safe integer');
  }

  let previousTick = 1;
  for (const { simTick } of log.inputs) {
    if (!Number.isSafeInteger(simTick) || simTick < previousTick || simTick > log.endTick) {
      throw new RangeError('Input ticks must be ordered and within the replay range');
    }
    previousTick = simTick;
  }

  const random = createSeededRandom(log.seed);
  let inputIndex = 0;
  const loop = createFixedLoop(log.tickRateHz, (step) => {
    const inputs: Input[] = [];
    let entry = log.inputs[inputIndex];
    while (entry?.simTick === step.simTick) {
      inputs.push(entry.input);
      entry = log.inputs[++inputIndex];
    }
    simulation.advance(step, inputs);
  });
  const simulation = createSimulation(log.initialState, random);

  const hashes: TickHash[] = [];
  for (let simTick = 0; simTick <= log.endTick; simTick += 1) {
    loop.stepTo(simTick);
    hashes.push({ simTick, sha256: await hashWorldState(simulation.projectState(), random.state) });
  }
  return hashes;
}
