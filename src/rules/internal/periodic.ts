import type { ModuleContext } from '../../contracts/kernel.ts';
import type { BehaviorSpec, JsonObject } from '../../contracts/world.ts';

const maxTick = 0xffff_ffff;
const maxRules = 256;
const maxRequests = 1024;
const ruleIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;

interface PeriodicRule {
  readonly ruleId: string;
  readonly firstTick: number;
  readonly periodTicks: number;
  readonly cooldownTicks: number;
  readonly ticksBetweenRequests: number;
}

/** A scheduled activation to resolve through a separately bound command. */
export interface PeriodicRuleRequest {
  ruleId: string;
  simTick: number;
}

interface ScheduleOptions {
  readonly initialTick?: number;
  readonly requestCapacity?: number;
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function rejectClock(): never {
  throw new RangeError('Rules require consecutive fixed ticks');
}

function compileRules(specs: readonly BehaviorSpec[], initialTick: number): PeriodicRule[] {
  if (!Array.isArray(specs) || specs.length > maxRules) throw new RangeError(`Expected at most ${maxRules} rules`);
  const rules: PeriodicRule[] = [];
  const ids = new Set<string>();
  for (const spec of specs) {
    if (!spec || spec.type !== 'periodic-trigger' || typeof spec.behaviorId !== 'string' || !ruleIdPattern.test(spec.behaviorId)) {
      throw new TypeError('Expected a periodic-trigger with a valid rule ID');
    }
    if (ids.has(spec.behaviorId)) throw new Error(`Duplicate rule ID: ${spec.behaviorId}`);
    ids.add(spec.behaviorId);
    const parameters = spec.parameters;
    if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters) || !['firstTick', 'periodTicks', 'cooldownTicks']
      .every(key => Object.hasOwn(parameters, key)) || Object.keys(parameters).length !== 3) {
      throw new TypeError(`Invalid timing parameters for rule ${spec.behaviorId}`);
    }
    const { firstTick, periodTicks, cooldownTicks } = parameters;
    if (!integer(firstTick, initialTick + 1, maxTick) || !integer(periodTicks, 1, maxTick) ||
        !integer(cooldownTicks, 0, maxTick)) {
      throw new RangeError(`Invalid tick range for rule ${spec.behaviorId}`);
    }
    rules.push({ ruleId: spec.behaviorId, firstTick, periodTicks, cooldownTicks,
      ticksBetweenRequests: Math.max(1, Math.ceil(cooldownTicks / periodTicks)) * periodTicks });
  }
  return rules.sort((left, right) => left.ruleId < right.ruleId ? -1 : left.ruleId > right.ruleId ? 1 : 0);
}

export function createPeriodicRuleSchedule(specs: readonly BehaviorSpec[], options: ScheduleOptions = {}) {
  const { initialTick = 0, requestCapacity = maxRequests } = options;
  if (!integer(initialTick, 0, maxTick)) throw new RangeError('Invalid initial rule tick');
  if (!integer(requestCapacity, 1, maxRequests)) throw new RangeError('Invalid rule request capacity');

  const rules = compileRules(specs, initialTick);
  const dueTicks = Uint32Array.from(rules, rule => rule.firstTick);
  const heap = Uint16Array.from(rules, (_, slot) => slot);
  const queuedSlots = new Uint16Array(requestCapacity);
  const queuedTicks = new Uint32Array(requestCapacity);
  let heapSize = heap.length;
  let simTick = initialTick;
  let pending = 0;
  let head = 0;
  let droppedRequests = 0;

  /** @hot */
  function precedes(a: number, b: number): boolean {
    return dueTicks[a] < dueTicks[b] || (dueTicks[a] === dueTicks[b] && a < b);
  }

  /** @hot */
  function siftDown(start: number): void {
    const slot = heap[start];
    let parent = start;
    for (let child = 2 * parent + 1; child < heapSize; child = 2 * parent + 1) {
      if (child + 1 < heapSize && precedes(heap[child + 1], heap[child])) child++;
      if (!precedes(heap[child], slot)) break;
      heap[parent] = heap[child];
      parent = child;
    }
    heap[parent] = slot;
  }

  for (let parent = (heapSize >>> 1) - 1; parent >= 0; parent--) siftDown(parent);

  /** @hot */
  function advance(nextTick: number): void {
    if (nextTick !== simTick + 1 || nextTick > maxTick) rejectClock();
    simTick = nextTick;
    while (heapSize > 0 && dueTicks[heap[0]] === simTick) {
      const slot = heap[0];
      if (pending === requestCapacity) {
        droppedRequests++;
      } else {
        const tail = (head + pending) % requestCapacity;
        queuedSlots[tail] = slot;
        queuedTicks[tail] = simTick;
        pending++;
      }

      const nextDueTick = simTick + rules[slot].ticksBetweenRequests;
      if (nextDueTick <= maxTick) {
        dueTicks[slot] = nextDueTick;
      } else {
        dueTicks[slot] = 0;
        heap[0] = heap[--heapSize];
      }
      if (heapSize > 0) siftDown(0);
    }
  }

  /** @hot */
  function takeRequest(target: PeriodicRuleRequest): boolean {
    if (pending === 0) return false;
    target.ruleId = rules[queuedSlots[head]].ruleId;
    target.simTick = queuedTicks[head];
    head = (head + 1) % requestCapacity;
    pending--;
    return true;
  }

  function snapshot(): JsonObject {
    const requests: JsonObject[] = [];
    for (let offset = 0; offset < pending; offset++) {
      const index = (head + offset) % requestCapacity;
      requests.push({ ruleId: rules[queuedSlots[index]].ruleId, simTick: queuedTicks[index] });
    }
    return {
      simTick, requestCapacity, droppedRequests, requests,
      rules: rules.map(({ ruleId, firstTick, periodTicks, cooldownTicks }, slot) => ({
        ruleId, firstTick, periodTicks, cooldownTicks, nextDueTick: dueTicks[slot] || null,
      })),
    };
  }

  return { advance, takeRequest, snapshot };
}

export function installPeriodicRuleSchedule(ctx: ModuleContext, specs: readonly BehaviorSpec[], options?: ScheduleOptions) {
  const schedule = createPeriodicRuleSchedule(specs, options);
  ctx.schedule({ id: 'rules.periodic', phase: 'rules', budgetMs: 1, run(step) { schedule.advance(step.simTick); } });
  return schedule;
}
