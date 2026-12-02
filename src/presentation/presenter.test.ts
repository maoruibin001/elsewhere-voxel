import assert from 'node:assert/strict';
import test from 'node:test';
import type { LggPlan } from '../contracts/command.ts';
import type { ModuleDef } from '../contracts/kernel.ts';
import { PresenterService, type ConstructionHandle, type ConstructionTiming } from '../contracts/services/presenter.ts';
import type { Aabb } from '../contracts/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';

const bounds: Aabb = { min: [0, 0, 0], max: [1, 1, 1] };
const timing: ConstructionTiming = { firstTick: 1, previewTicks: 1, moduleTicks: 1, mode: 'staged' };

function plan(planId: string): LggPlan {
  return { planId, bounds, modules: [{ moduleId: 'wall', bounds, dependsOn: [] }] };
}

test('public presenter runs between input and admission and grants permission once', async () => {
  const seen: unknown[][] = [];
  const observer: ModuleDef = {
    id: 'presentation-observer', requires: [PresenterService],
    install(ctx) {
      const service = ctx.use(PresenterService);
      let handle: ConstructionHandle;
      ctx.schedule({ id: 'open-presentation', phase: 'input', run(step) {
        if (step.simTick !== 1) return;
        handle = service.open(plan('test'), { ...timing, firstTick: step.simTick });
        assert.equal('advance' in handle, false);
        assert.equal(handle.markReady('wall'), true);
      } });
      ctx.schedule({ id: 'observe-presentation', phase: 'admit', run(step) {
        seen.push([step.simTick, handle.tick, handle.phase, handle.beginAdmission()]);
      } });
    },
  };
  const host = await bootstrap([observer, module]);
  try {
    host.stepTo(4);
    assert.deepEqual(seen, [[1, 1, 'preview', false], [2, 2, 'building', false],
      [3, 3, 'completed', true], [4, 4, 'completed', false]]);
  } finally {
    host.dispose();
  }
});

test('cancel blocks admission immediately, then close retires the handle and frees its slot', async () => {
  const host = await bootstrap([module]);
  try {
    const service = host.read(PresenterService);
    const handle = service.open(plan('test'), timing);
    assert.equal(handle.markReady('wall'), true);
    host.stepTo(3);
    assert.equal(handle.phase, 'completed');
    assert.equal(handle.requestCancel(), true);
    assert.equal(handle.beginAdmission(), false);
    host.stepTo(4);
    assert.equal(handle.phase, 'cancelled');
    assert.equal(service.close(handle), true);
    assert.equal(service.close(handle), false);
    const replacement = service.open(plan('test'), { ...timing, firstTick: 5 });
    assert.equal(replacement.markReady('wall'), true);
    host.stepTo(7);
    assert.equal(handle.tick, 4);
    assert.equal(replacement.phase, 'completed');
    assert.equal(service.close(replacement), true);
    assert.equal(replacement.beginAdmission(), false);
  } finally {
    host.dispose();
  }
});

test('presenter bounds active work and rejects late clocks, duplicate plans and dead handles', async () => {
  const host = await bootstrap([module]);
  const service = host.read(PresenterService);
  try {
    host.stepTo(2);
    assert.throws(() => service.open(plan('late'), timing), /next growth tick/);
    const next = { ...timing, firstTick: 3 };
    const handles = Array.from({ length: 16 }, (_, index) => service.open(plan('test-' + index), next));
    assert.throws(() => service.open(plan('test-0'), next), /already open/);
    assert.throws(() => service.open(plan('over-capacity'), next), /capacity/);
    assert.throws(() => handles[0].markReady('unknown'), /Unknown construction module/);
    assert.equal(service.close(handles[0]), true);
    const extra = service.open(plan('fits-after-close'), next);
    host.dispose();
    assert.equal(extra.markReady('wall'), false);
    assert.equal(extra.requestSkip(), false);
    assert.equal(service.close(extra), false);
    assert.throws(() => service.open(plan('disposed'), next), /disposed/);
  } finally {
    host.dispose();
  }
});
