import assert from 'node:assert/strict';
import test from 'node:test';
import { defineEvent, defineRegistry, defineService, type ModuleDef } from '../contracts/kernel.ts';
import { bootstrap, hashWorldState } from './index.ts';

test('boot ordering considers declared services, then module id, and registry keys are stable', async () => {
  const service = defineService<number>('service@1');
  const values = defineRegistry<string, number>('values@1');
  const installed: string[] = [];
  const discarded: string[] = [];
  const provider: ModuleDef = {
    id: 'provider', provides: [service],
    async install(ctx) {
      await Promise.resolve();
      installed.push('provider');
      ctx.provide(service, 10);
      ctx.extend(values, 'z', 2);
      return () => { discarded.push('provider'); };
    },
  };
  const consumer: ModuleDef = {
    id: 'consumer', requires: [service],
    install(ctx) {
      assert.equal(ctx.use(service), 10);
      ctx.extend(values, 'a', 1);
      installed.push('consumer');
      return () => { discarded.push('consumer'); };
    },
  };
  const observer: ModuleDef = {
    id: 'observer', requires: [service],
    install(ctx) {
      assert.deepEqual(ctx.registry(values).list(), [['a', 1], ['z', 2]]);
      assert.equal(ctx.registry(values), ctx.registry(values));
      installed.push('observer');
    },
  };
  const host = await bootstrap([observer, consumer, provider]);
  assert.deepEqual(host.moduleIds, ['provider', 'consumer', 'observer']);
  assert.deepEqual(installed, host.moduleIds);
  assert.equal(host.read(service), 10);
  assert.equal(host.tryRead(defineService('absent@1')), undefined);
  host.dispose();
  host.dispose();
  assert.deepEqual(discarded, ['consumer', 'provider']);
  assert.throws(() => host.stepTo(1), /disposed/);
});

test('invalid wiring fails clearly and rejected installation disposes earlier modules', async () => {
  const service = defineService<number>('service@1');
  const other = defineService<number>('other@1');
  const noop = () => {};
  const provider: ModuleDef = { id: 'provider', provides: [service], install: noop };
  await assert.rejects(bootstrap([{ id: 'consumer', requires: [service], install: noop }]), /consumer.*missing.*service/);
  await assert.rejects(bootstrap([provider, { ...provider, id: 'second' }]), /provider and second/);
  await assert.rejects(bootstrap([
    { ...provider, requires: [other] },
    { id: 'other', provides: [other], requires: [service], install: noop },
  ]), /cycle among other, provider/);

  let disposed = false;
  const registry = defineRegistry<string, number>('duplicates@1');
  await assert.rejects(bootstrap([
    {
      id: 'a',
      install(ctx) {
        ctx.extend(registry, 'same', 1);
        return () => { disposed = true; };
      },
    },
    { id: 'b', install(ctx) { ctx.extend(registry, 'same', 2); } },
  ]), /Duplicate registration/);
  assert.equal(disposed, true);
  await assert.rejects(bootstrap([provider]), /provider.*did not register.*service/);
});

test('fixed phases deliver events in registration order without synchronous event reentry', async () => {
  const signal = defineEvent<number>('signal');
  const seen: string[] = [];
  const source: ModuleDef = {
    id: 'source',
    install(ctx) {
      ctx.schedule({
        id: 'before', phase: 'input', order: -1,
        run() {
          seen.push('before');
          ctx.events.emit(signal, 1);
          seen.push('after-emit');
        },
      });
      ctx.schedule({ id: 'a', phase: 'input', run() { seen.push('a'); } });
      ctx.schedule({ id: 'control', phase: 'control', run() { seen.push('control'); } });
    },
  };
  const firstListener: ModuleDef = {
    id: 'first-listener',
    install(ctx) {
      ctx.schedule({ id: 'z', phase: 'input', run() { seen.push('z'); } });
      ctx.events.on(signal, (value) => {
        seen.push('first' + value);
        if (value === 1) ctx.events.emit(signal, 2);
      });
    },
  };
  const secondListener: ModuleDef = {
    id: 'second-listener',
    install(ctx) {
      ctx.events.on(signal, (value) => { seen.push('second' + value); });
    },
  };
  const host = await bootstrap([source, secondListener, firstListener]);
  host.stepTo(1);
  assert.deepEqual(seen, ['before', 'after-emit', 'a', 'z', 'first1', 'second1', 'control', 'first2', 'second2']);
  host.dispose();
});

test('same input log hashes match under reordered modules and unrelated RNG draws', async () => {
  const inputs = [0, 13, 27, 1, 0, 2, -2, 19, 0];
  async function run(reverse: boolean, unrelatedDraws: number) {
    const state = { sum: 0, lastControl: 0 };
    let randomState = 0;
    const player: ModuleDef = {
      id: 'player',
      install(ctx) {
        const stream = ctx.rng('fixture');
        ctx.schedule({ id: 'control', phase: 'control', run(step) {
          state.lastControl = inputs[step.simTick - 1]!;
          state.sum += Math.imul(state.lastControl, stream.nextUint32() % 97);
          randomState = stream.state;
        } });
      },
    };
    const decoration: ModuleDef = {
      id: 'decoration',
      install(ctx) {
        const stream = ctx.rng('fixture');
        ctx.schedule({ id: 'decorations', phase: 'post', run() {
          for (let draw = 0; draw < unrelatedDraws; draw++) stream.nextUint32();
        } });
      },
    };
    const host = await bootstrap(reverse ? [decoration, player] : [player, decoration], { seed: 29 });
    const hashes = [await hashWorldState(state, randomState)];
    for (let tick = 1; tick <= inputs.length; tick++) {
      host.stepTo(tick);
      hashes.push(await hashWorldState(state, randomState));
    }
    host.dispose();
    return hashes;
  }
  assert.deepEqual(await run(false, 1), await run(true, 4));
});

test('headless steps and frame clock share phases, cap catch-up and report timings', async () => {
  let clockTime = 0;
  const frameIds: number[] = [];
  const recordedTicks: number[] = [];
  const module: ModuleDef = {
    id: 'clock',
    install(ctx) {
      ctx.schedule({ id: 'timed', phase: 'record', budgetMs: 0.5, run(step) {
        clockTime++;
        recordedTicks.push(step.simTick);
      } });
      ctx.onFrame({ id: 'camera', stage: 'render', run(frame) { frameIds.push(frame.frameId); } });
    },
  };
  const host = await bootstrap([module], { clock: () => clockTime });
  assert.ok(Math.abs(host.advanceFrame(1000 / 120).alpha - 0.5) < 1e-9);
  assert.equal(host.advanceFrame(1000 / 120).simTick, 1);
  const catchUp = host.advanceFrame(250, { drawCalls: 4, triangles: 330, activeChunks: 2 });
  assert.equal(catchUp.steps, 5);
  assert.equal(catchUp.droppedSteps, 10);
  host.stepTo(8);
  assert.deepEqual(recordedTicks, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(frameIds, [1, 2, 3]);
  const telemetry = JSON.parse(host.telemetry.exportJson());
  assert.equal(telemetry.dropped_steps, 10);
  assert.equal(telemetry.timings['fixed:timed'].overBudget, 8);
  assert.equal(telemetry.timings['fixed-step'].count, 8);
  assert.deepEqual(telemetry.frames[2], [3, 6, 250, 5, 4, 330, 2, 0, 10]);
  host.dispose();
});

test('asynchronous steps fail closed instead of continuing across fixed ticks', async () => {
  const host = await bootstrap([{ id: 'async', install(ctx) {
    ctx.schedule({ id: 'bad', phase: 'input', async run() {} });
  } }]);
  assert.throws(() => host.stepTo(1), /synchronously: bad/);
  assert.equal(host.simTick, 0);
  assert.throws(() => host.stepTo(2), /recreate/);
  host.dispose();
});
