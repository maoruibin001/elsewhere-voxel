import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleDef } from '../contracts/kernel.ts';
import { RuleKinds, RuleService, type RuleScheduleOptions } from '../contracts/services/rules.ts';
import { CommandBus } from '../contracts/services/world.ts';
import type { BehaviorSpec, JsonObject } from '../contracts/world.ts';
import { bootstrap, hashWorldState } from '../kernel/index.ts';
import { module } from './index.ts';
import { createPeriodicRuleSchedule as createSchedule, periodicRuleKind } from './internal/periodic.ts';

function periodic(behaviorId: string, firstTick: number, periodTicks: number, cooldownTicks: number): BehaviorSpec {
  return { behaviorId, type: 'periodic-trigger', parameters: { firstTick, periodTicks, cooldownTicks } };
}

const builtInKinds = new Map([['periodic-trigger', periodicRuleKind]]);

function createPeriodicRuleSchedule(specs: readonly BehaviorSpec[], options?: RuleScheduleOptions) {
  return createSchedule(specs, builtInKinds, options);
}

function drain(schedule: Pick<RuleService, 'takeRequest'>): [number, string][] {
  const item = { ruleId: '', simTick: 0 };
  const result: [number, string][] = [];
  while (schedule.takeRequest(item)) result.push([item.simTick, item.ruleId]);
  return result;
}

test('periodic requests follow fixed tick and rule ID order with phase-aligned cooldown', () => {
  const schedule = createPeriodicRuleSchedule([
    periodic('zeta', 2, 4, 0), periodic('delta', 1, 3, 5), periodic('alpha', 1, 2, 0),
  ]);
  for (let tick = 1; tick <= 10; tick++) schedule.advance(tick);
  assert.deepEqual(drain(schedule), [
    [1, 'alpha'], [1, 'delta'], [2, 'zeta'], [3, 'alpha'], [5, 'alpha'],
    [6, 'zeta'], [7, 'alpha'], [7, 'delta'], [9, 'alpha'], [10, 'zeta'],
  ]);
  assert.equal(schedule.snapshot().droppedRequests, 0);
});

test('a saturated queue preserves older requests and keeps scheduling after the drain', () => {
  const schedule = createPeriodicRuleSchedule([
    periodic('zeta', 1, 1, 0), periodic('alpha', 1, 1, 0), periodic('delta', 1, 1, 0),
  ], { requestCapacity: 2 });
  schedule.advance(1);
  schedule.advance(2);
  assert.equal(schedule.snapshot().droppedRequests, 4);
  assert.deepEqual(drain(schedule), [[1, 'alpha'], [1, 'delta']]);
  schedule.advance(3);
  assert.deepEqual(drain(schedule), [[3, 'alpha'], [3, 'delta']]);
  assert.equal(schedule.snapshot().droppedRequests, 5);
});

test('invalid clock inputs leave the schedule unchanged and the last tick never wraps', () => {
  const lastTick = 0xffff_ffff;
  const schedule = createPeriodicRuleSchedule([
    periodic('edge', lastTick - 1, 1, 0), periodic('final', lastTick, 1, 5),
  ], { initialTick: lastTick - 2 });
  const saved = schedule.snapshot();
  assert.throws(() => schedule.advance(lastTick), /consecutive/);
  assert.throws(() => schedule.advance(lastTick - 2), /consecutive/);
  assert.deepEqual(schedule.snapshot(), saved);
  schedule.advance(lastTick - 1);
  schedule.advance(lastTick);
  assert.deepEqual(drain(schedule), [[lastTick - 1, 'edge'], [lastTick, 'edge'], [lastTick, 'final']]);
  assert.deepEqual(schedule.snapshot().rules, [
    { ruleId: 'edge', firstTick: lastTick - 1, periodTicks: 1, cooldownTicks: 0, nextDueTick: null },
    { ruleId: 'final', firstTick: lastTick, periodTicks: 1, cooldownTicks: 5, nextDueTick: null },
  ]);
  assert.throws(() => schedule.advance(lastTick + 1), /consecutive/);
});

test('bad IDs, schema, tick values and capacities fail at construction', () => {
  const valid = periodic('good', 1, 1, 0);
  const cases = [
    { ...valid, behaviorId: '../rule' }, { ...valid, type: 'unknown' },
    { ...valid, parameters: { ...valid.parameters, action: 'ignored' } },
    { ...valid, parameters: { firstTick: 1, periodTicks: 1 } },
    periodic('bad', 0, 1, 0), periodic('bad', 1, 0, 0), periodic('bad', 2.1, 1, 0),
    periodic('bad', 1, 1, -1), periodic('bad', 1, 1, 0x1_0000_0000), periodic('bad', 1, Infinity, 0),
  ];
  for (const value of cases) assert.throws(() => createPeriodicRuleSchedule([value]));
  assert.throws(() => createPeriodicRuleSchedule([valid, valid]), /Duplicate rule ID/);
  assert.throws(() => createPeriodicRuleSchedule(Array.from({ length: 257 }, (_, index) => periodic(`rule-${index}`, 1, 1, 0))),
    /at most 256 rules/);
  for (const requestCapacity of [0, 1.5, 1025]) {
    assert.throws(() => createPeriodicRuleSchedule([], { requestCapacity }), /request capacity/);
  }
  assert.throws(() => createPeriodicRuleSchedule([], { initialTick: -1 }), /initial rule tick/);
  assert.throws(() => createPeriodicRuleSchedule([valid], { initialTick: 1 }), /tick range/);
});

test('caller changes after construction cannot change the schedule', () => {
  const input = { behaviorId: 'snapshot', type: 'periodic-trigger',
    parameters: { firstTick: 1, periodTicks: 2, cooldownTicks: 0 } };
  const schedule = createPeriodicRuleSchedule([input]);
  input.behaviorId = 'edited';
  input.parameters.firstTick = 2;
  input.parameters.periodTicks = 99;
  for (let tick = 1; tick <= 5; tick++) schedule.advance(tick);
  assert.deepEqual(drain(schedule), [[1, 'snapshot'], [3, 'snapshot'], [5, 'snapshot']]);
});

async function replay(specs: readonly BehaviorSpec[], reverseModules: boolean) {
  const seed = 1931;
  let schedule: RuleService | undefined;
  const delivered: JsonObject[] = [];
  const item = { ruleId: '', simTick: 0 };
  const consumer: ModuleDef = { id: 'fixture-admission', deterministic: true, requires: [RuleService], install(ctx) {
    const rules = ctx.use(RuleService);
    rules.configure(specs, { requestCapacity: 32 });
    schedule = rules;
    ctx.schedule({ id: 'fixture.admit', phase: 'admit', run(step) {
      if (step.simTick % 5 !== 0) return;
      while (rules.takeRequest(item)) delivered.push({ ruleId: item.ruleId, simTick: item.simTick });
    } });
  } };
  const host = await bootstrap(reverseModules ? [consumer, module] : [module, consumer], { seed });
  try {
    assert.ok(schedule);
    const hashes = [];
    for (let tick = 0; tick <= 240; tick++) {
      host.stepTo(tick);
      hashes.push(await hashWorldState({ state: schedule.snapshot(), delivered }, seed));
    }
    return { hashes, delivered };
  } finally {
    host.dispose();
  }
}

test('two kernel replays produce the same 241 hashes with shuffled declarations and module inputs', async () => {
  const specs = [periodic('later', 4, 5, 1), periodic('pulse', 1, 3, 5), periodic('edge', 1, 2, 0)];
  const first = await replay(specs, false);
  const second = await replay([...specs].reverse(), true);
  assert.deepEqual(first, second);
  assert.equal(first.hashes.length, 241);
  assert.equal(first.delivered.length, 208);
  assert.deepEqual(first.delivered.slice(0, 4), [
    { ruleId: 'edge', simTick: 1 }, { ruleId: 'pulse', simTick: 1 },
    { ruleId: 'edge', simTick: 3 }, { ruleId: 'later', simTick: 4 },
  ]);
});

test('public rules registration configures cold and delivers in the admit phase without submitting commands', async () => {
  const pending = { ruleId: 'untouched', simTick: -1 };
  const delivered: [number, string][] = [];
  const observedAt: number[] = [];
  let submits = 0;
  const consumer: ModuleDef = { id: 'fixture-admit', requires: [RuleService], install(ctx) {
    const rules = ctx.use(RuleService);
    assert.strictEqual(ctx.registry(RuleKinds).get('periodic-trigger'), periodicRuleKind);
    assert.throws(() => periodicRuleKind.compile(periodic('alpha', 0, 1, 0), -1), /Invalid tick range/);
    rules.configure([periodic('zeta', 1, 1, 0), periodic('alpha', 1, 2, 0)]);
    const initial = rules.snapshot();
    assert.throws(() => rules.configure([periodic('other', 2, 3, 0), {
      behaviorId: 'unknown', type: 'unregistered', parameters: {},
    }]), /Unknown rule kind: unregistered/);
    assert.deepEqual(rules.snapshot(), initial);
    assert.equal(rules.takeRequest(pending), false);
    assert.deepEqual(pending, { ruleId: 'untouched', simTick: -1 });
    ctx.schedule({ id: 'fixture.admit', phase: 'admit', run(step) {
      while (rules.takeRequest(pending)) {
        delivered.push([pending.simTick, pending.ruleId]);
        observedAt.push(step.simTick);
      }
    } });
  } };
  const commandSpy: ModuleDef = { id: 'fixture-command-spy', provides: [CommandBus], install(ctx) {
    ctx.provide(CommandBus, { async submit() {
      submits++;
      throw new Error('Rule producer submitted a command');
    } });
  } };
  const host = await bootstrap([consumer, commandSpy, module]);
  try {
    host.stepTo(3);
    const rules = host.read(RuleService);
    assert.ok(rules);
    const after = rules.snapshot();
    assert.throws(() => rules.configure([]), /before the first rules step/);
    assert.deepEqual(rules.snapshot(), after);
    assert.deepEqual(delivered, [[1, 'alpha'], [1, 'zeta'], [2, 'zeta'], [3, 'alpha'], [3, 'zeta']]);
    assert.deepEqual(observedAt, [1, 1, 2, 3, 3]);
    assert.deepEqual(after.requests, []);
    assert.equal(submits, 0);
  } finally {
    host.dispose();
  }
});

test('a rules module can advance without configuration or a command provider', async () => {
  const host = await bootstrap([module]);
  try {
    const rules = host.read(RuleService);
    assert.ok(rules);
    host.stepTo(2);
    assert.deepEqual(rules.snapshot(), { simTick: 2, requestCapacity: 1024, droppedRequests: 0, requests: [], rules: [] });
    assert.throws(() => rules.configure([periodic('late', 3, 1, 0)]), /before the first rules step/);
  } finally {
    host.dispose();
  }
});

test('public registry supports another timing compiler and respects the logical initial tick', async () => {
  const extension: ModuleDef = { id: 'fixture-kind', install(ctx) {
    ctx.extend(RuleKinds, 'fixture-valid', { compile(_spec, initialTick) {
      return { firstTick: initialTick + 1, periodTicks: 2, cooldownTicks: 0 };
    } });
    ctx.extend(RuleKinds, 'fixture-invalid', { compile() {
      return { firstTick: 50.5, periodTicks: 1, cooldownTicks: 0 };
    } });
  } };
  const host = await bootstrap([module, extension]);
  try {
    const rules = host.read(RuleService);
    assert.ok(rules);
    rules.configure([{ behaviorId: 'other', type: 'fixture-valid', parameters: {} }], { initialTick: 40 });
    const before = rules.snapshot();
    assert.equal(before.simTick, 40);
    assert.throws(() => rules.configure([{ behaviorId: 'other', type: 'fixture-invalid', parameters: {} }]), /Invalid tick range/);
    assert.deepEqual(rules.snapshot(), before);
    host.stepTo(4);
    assert.equal(rules.snapshot().simTick, 44);
    assert.deepEqual(drain(rules), [[41, 'other'], [43, 'other']]);
  } finally {
    host.dispose();
  }
});
