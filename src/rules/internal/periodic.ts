import type { RegistryView } from '../../contracts/kernel.ts';
import type { RuleKind, RuleRequest, RuleScheduleOptions, RuleScheduleSnapshot, RuleTiming } from '../../contracts/services/rules.ts';
import type { BehaviorSpec } from '../../contracts/world.ts';

const maxTick = 0xffff_ffff;
const maxRules = 256;
const maxRequests = 1024;
const ruleIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;

interface PeriodicRule extends RuleTiming {
  readonly ruleId: string;
  readonly ticksBetweenRequests: number;
}

type RuleKindLookup = Pick<RegistryView<string, RuleKind>, 'get'>;

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function rejectClock(): never {
  throw new RangeError('Rules require consecutive fixed ticks');
}

function validateTiming(initialTick: number, ruleId: string, firstTick: unknown, periodTicks: unknown, cooldownTicks: unknown): RuleTiming {
  if (!integer(initialTick, 0, maxTick) || !integer(firstTick, initialTick + 1, maxTick) || !integer(periodTicks, 1, maxTick) ||
      !integer(cooldownTicks, 0, maxTick)) {
    throw new RangeError(`Invalid tick range for rule ${ruleId}`);
  }
  return { firstTick, periodTicks, cooldownTicks };
}

export const periodicRuleKind: RuleKind = {
  compile(spec, initialTick) {
    const parameters = spec.parameters;
    if (spec.type !== 'periodic-trigger' || !parameters || typeof parameters !== 'object' || Array.isArray(parameters) ||
        Object.keys(parameters).length !== 3 || !Object.hasOwn(parameters, 'firstTick') ||
        !Object.hasOwn(parameters, 'periodTicks') || !Object.hasOwn(parameters, 'cooldownTicks')) {
      throw new TypeError(`Invalid timing parameters for rule ${spec.behaviorId}`);
    }
    return validateTiming(initialTick, spec.behaviorId, parameters.firstTick, parameters.periodTicks, parameters.cooldownTicks);
  },
};

function compileRules(specs: readonly BehaviorSpec[], kinds: RuleKindLookup, initialTick: number): PeriodicRule[] {
  if (!Array.isArray(specs) || specs.length > maxRules) throw new RangeError(`Expected at most ${maxRules} rules`);
  const rules: PeriodicRule[] = [];
  const ids = new Set<string>();
  for (const spec of specs) {
    if (!spec || typeof spec.behaviorId !== 'string' || !ruleIdPattern.test(spec.behaviorId)) {
      throw new TypeError('Expected a valid rule ID');
    }
    const { behaviorId: ruleId, type } = spec;
    if (ids.has(ruleId)) throw new Error(`Duplicate rule ID: ${ruleId}`);
    ids.add(ruleId);
    const kind = kinds.get(type);
    if (!kind) throw new TypeError(`Unknown rule kind: ${type}`);
    const timing = kind.compile(spec, initialTick);
    const normalized = validateTiming(initialTick, ruleId, timing?.firstTick, timing?.periodTicks, timing?.cooldownTicks);
    const { periodTicks, cooldownTicks } = normalized;
    rules.push({ ruleId, ...normalized, ticksBetweenRequests: Math.max(1, Math.ceil(cooldownTicks / periodTicks)) * periodTicks });
  }
  return rules.sort((left, right) => left.ruleId < right.ruleId ? -1 : left.ruleId > right.ruleId ? 1 : 0);
}

export function createPeriodicRuleSchedule(specs: readonly BehaviorSpec[], kinds: RuleKindLookup, options: RuleScheduleOptions = {}) {
  const { initialTick = 0, requestCapacity = maxRequests } = options;
  if (!integer(initialTick, 0, maxTick)) throw new RangeError('Invalid initial rule tick');
  if (!integer(requestCapacity, 1, maxRequests)) throw new RangeError('Invalid rule request capacity');

  const rules = compileRules(specs, kinds, initialTick);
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
  function takeRequest(target: RuleRequest): boolean {
    if (pending === 0) return false;
    target.ruleId = rules[queuedSlots[head]].ruleId;
    target.simTick = queuedTicks[head];
    head = (head + 1) % requestCapacity;
    pending--;
    return true;
  }

  function snapshot(): RuleScheduleSnapshot {
    const requests: RuleRequest[] = [];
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
