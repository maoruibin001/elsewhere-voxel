import assert from 'node:assert/strict';
import test from 'node:test';

import type { JsonValue } from '../contracts/index.ts';
import { createFixedLoop, createSeededRandom, hashWorldState, replayInputLog } from './index.ts';
import type { ReplayLog, ReplaySimulation, SeededRandom } from './index.ts';

interface FixtureWorld {
  cells: Uint16Array;
}

interface FixtureInput {
  index: number;
  value: number;
}

function fixtureSimulation(world: FixtureWorld, random: SeededRandom): ReplaySimulation<FixtureInput> {
  return {
    advance(step, inputs) {
      for (const { index, value } of inputs) world.cells[index] = value;
      if (step.simTick % 7 === 0) world.cells[random.nextUint32() % world.cells.length] = step.simTick;
    },
    projectState() {
      return { cells: Array.from(world.cells) };
    },
  };
}

const fixture: ReplayLog<FixtureWorld, FixtureInput> = {
  schemaVersion: 1,
  seed: 0,
  tickRateHz: 60,
  initialState: { cells: new Uint16Array(64) },
  endTick: 600,
  inputs: [
    { simTick: 10, input: { index: 3, value: 1 } },
    { simTick: 10, input: { index: 3, value: 2 } },
    { simTick: 305, input: { index: 5, value: 4 } },
  ],
};

test('fixed loop delivers integer ticks with one constant step across different groupings', () => {
  function run(grouped: boolean) {
    const seen: Array<[number, number]> = [];
    const loop = createFixedLoop(60, ({ simTick, deltaSeconds }) => {
      seen.push([simTick, deltaSeconds]);
    });

    assert.equal(loop.simTick, 0);
    loop.step();
    if (grouped) {
      loop.stepTo(99);
      loop.stepTo(100);
    } else {
      loop.stepTo(100);
    }
    loop.stepTo(100);
    assert.equal(loop.simTick, 100);
    assert.throws(() => loop.stepTo(99), RangeError);
    assert.deepEqual(seen[0], [1, 1 / 60]);
    assert.deepEqual(seen[99], [100, 1 / 60]);
    assert.equal(seen.length, 100);
    return seen;
  }

  assert.deepEqual(run(true), run(false));
  assert.throws(() => createFixedLoop(0, () => {}), RangeError);
});

test('fixed loop refuses to rerun a callback after failure or recursive entry', () => {
  let updates = 0;
  const loop = createFixedLoop(60, () => {
    updates += 1;
    loop.step();
  });

  assert.throws(() => loop.step(), /recursively/);
  assert.equal(loop.simTick, 0);
  assert.throws(() => loop.step(), /recreate/);
  assert.equal(updates, 1);
});

test('seeded random accepts seed 0 and preserves the exact uint32 stream', () => {
  const first = createSeededRandom(0);
  const second = createSeededRandom(0);
  const samples = Array.from({ length: 4 }, () => first.nextUint32());
  assert.deepEqual(samples, [1144304738, 1416247, 958946056, 627933444]);
  assert.deepEqual(Array.from({ length: 4 }, () => second.nextUint32()), samples);
  assert.equal(first.state, second.state);
  assert.equal(first.nextFloat(), second.nextUint32() / 2 ** 32);
  assert.throws(() => createSeededRandom(2 ** 32), RangeError);
});

test('two isolated replays produce 601 equal SHA-256 samples from the same log', async () => {
  const first = await replayInputLog(fixture, fixtureSimulation);
  const second = await replayInputLog(fixture, fixtureSimulation);
  assert.equal(first.length, 601);
  assert.equal(first[0]?.simTick, 0);
  assert.equal(first.at(-1)?.simTick, 600);
  assert.match(first.at(-1)?.sha256 ?? '', /^[a-f0-9]{64}$/);
  assert.deepEqual(first, second);
  assert.ok(fixture.initialState.cells.every((cell) => cell === 0));
});

test('replay detects a changed seed and changed same-tick input order', async () => {
  const [firstInput, secondInput, thirdInput] = fixture.inputs;
  assert.ok(firstInput && secondInput && thirdInput);
  const baseline = await replayInputLog(fixture, fixtureSimulation);
  const changedSeed = await replayInputLog({ ...fixture, seed: 1 }, fixtureSimulation);
  const changedOrder = await replayInputLog({
    ...fixture,
    inputs: [secondInput, firstInput, thirdInput],
  }, fixtureSimulation);

  assert.notDeepEqual(changedSeed[0], baseline[0]);
  assert.notDeepEqual(changedSeed[7], baseline[7]);
  assert.deepEqual(changedOrder.slice(0, 10), baseline.slice(0, 10));
  assert.notDeepEqual(changedOrder[10], baseline[10]);
});

test('invalid input ticks are rejected before any simulation is created', async () => {
  let worldsCreated = 0;
  await assert.rejects(replayInputLog({ ...fixture, endTick: 8 }, (state, random) => {
    worldsCreated += 1;
    return fixtureSimulation(state, random);
  }), /within the replay range/);
  assert.equal(worldsCreated, 0);
});

test('state hashing normalizes object keys, preserves order and fails on invalid values', async () => {
  assert.equal(await hashWorldState({ z: '字', a: [1, 2] }, 0), await hashWorldState({ a: [1, 2], z: '字' }, 0));
  assert.notEqual(await hashWorldState([1, 2], 0), await hashWorldState([2, 1], 0));
  assert.notEqual(await hashWorldState(0, 0), await hashWorldState(-0, 0));
  await assert.rejects(hashWorldState(Number.NaN, 0), /non-finite/);
  await assert.rejects(hashWorldState(new Array<JsonValue>(1), 0), /JSON data/);
  await assert.rejects(hashWorldState(new Map() as unknown as JsonValue, 0), /plain JSON/);
});
