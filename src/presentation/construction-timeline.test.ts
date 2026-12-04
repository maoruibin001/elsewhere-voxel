import assert from 'node:assert/strict';
import test from 'node:test';
import type { LggPlan } from '../contracts/command.ts';
import type { Aabb, Vec3 } from '../contracts/world.ts';
import { createConstructionTimeline, type ConstructionTimeline } from './internal/construction-timeline.ts';

const bounds: Aabb = { min: [-3, 0, -2], max: [4, 4, 3] };
const timing = { firstTick: 11, previewTicks: 2, moduleTicks: 3, mode: 'staged' } as const;
type ModuleDescription = LggPlan['modules'][number];

function section(moduleId: string, ...dependsOn: string[]): ModuleDescription {
  return { moduleId, bounds, dependsOn };
}

function fixture(...modules: ModuleDescription[]): LggPlan {
  return { planId: 'structure-test', bounds, modules };
}

function advanceThrough(timeline: ConstructionTimeline, tick: number) {
  while (timeline.tick < tick) timeline.advance(timeline.tick + 1);
}

test('shows coarse bounds first and grows independent modules in parallel before releasing dependents', () => {
  const timeline = createConstructionTimeline(fixture(section('top', 'beam'), section('support'),
    section('beam', 'support'), section('side')), timing);
  for (const module of timeline.modules) assert.equal(timeline.markReady(module.moduleId), true);
  advanceThrough(timeline, 12);
  assert.equal(timeline.phase, 'preview');
  assert.deepEqual(timeline.bounds, bounds);
  assert.deepEqual(timeline.modules.map(row => row.startTick), [null, null, null, null]);
  assert.equal(timeline.beginAdmission(), false);
  advanceThrough(timeline, 14);
  assert.equal(timeline.phase, 'building');
  assert.deepEqual(timeline.modules.map(row => row.startTick), [null, 13, null, 13]);
  assert.deepEqual(timeline.modules.map(row => row.progress), [0, 1 / 3, 0, 1 / 3]);
  advanceThrough(timeline, 16);
  assert.deepEqual(timeline.modules.map(row => row.startTick), [null, 13, 16, 13]);
  assert.deepEqual(timeline.modules.map(row => row.progress), [0, 1, 0, 1]);
  advanceThrough(timeline, 22);
  assert.deepEqual(timeline.modules.map(row => row.finishTick), [22, 16, 19, 16]);
  assert.equal(timeline.phase, 'completed');
  assert.equal(timeline.beginAdmission(), true);
  assert.equal(timeline.admissionStarted, true);
  assert.equal(timeline.beginAdmission(), false);
  assert.equal(timeline.requestCancel(), false);
});

test('waits for actual readiness, keeps finished modules visible and grows newly arrived modules on the next tick', () => {
  const input = fixture(section('support'), section('wall', 'support'), section('trim'));
  const timeline = createConstructionTimeline(input, timing);
  assert.equal(timeline.markReady('wall'), true);
  assert.equal(timeline.markReady('wall'), false);
  advanceThrough(timeline, 16);
  assert.equal(timeline.phase, 'preview');
  assert.deepEqual(timeline.modules.map(row => row.progress), [0, 0, 0]);
  timeline.markReady('support');
  advanceThrough(timeline, 23);
  assert.equal(timeline.phase, 'building');
  assert.deepEqual(timeline.modules.map(row => row.startTick), [17, 20, null]);
  assert.deepEqual(timeline.modules.map(row => row.progress), [1, 1, 0]);
  assert.equal(timeline.beginAdmission(), false);
  timeline.markReady('trim');
  advanceThrough(timeline, 27);
  assert.equal(timeline.modules[2].startTick, 24);
  assert.equal(timeline.phase, 'completed');
});

test('together mode holds drafts until all arrive and reveals them on the same schedule', () => {
  const timeline = createConstructionTimeline(fixture(section('support'), section('wall', 'support')),
    { ...timing, mode: 'together' });
  timeline.markReady('support');
  advanceThrough(timeline, 15);
  assert.equal(timeline.phase, 'preview');
  timeline.markReady('wall');
  advanceThrough(timeline, 17);
  assert.equal(timeline.phase, 'building');
  assert.deepEqual(timeline.modules.map(row => [row.startTick, row.progress]), [[16, 1 / 3], [16, 1 / 3]]);
  advanceThrough(timeline, 19);
  assert.equal(timeline.phase, 'completed');
});

test('skipping ends visual growth without approving missing work or starting an admission', () => {
  const timeline = createConstructionTimeline(fixture(section('base'), section('wall', 'base')), timing);
  timeline.markReady('base');
  advanceThrough(timeline, 14);
  assert.equal(timeline.requestSkip(), true);
  assert.equal(timeline.skipped, false);
  advanceThrough(timeline, 15);
  assert.equal(timeline.skipped, true);
  assert.deepEqual(timeline.modules.map(row => row.progress), [1, 0]);
  assert.equal(timeline.phase, 'building');
  assert.equal(timeline.beginAdmission(), false);
  timeline.markReady('wall');
  advanceThrough(timeline, 16);
  assert.equal(timeline.phase, 'completed');
  assert.deepEqual(timeline.modules.map(row => row.progress), [1, 1]);
  assert.equal(timeline.admissionStarted, false);
});

test('cancellation takes precedence over skip and can still clear a finished unadmitted preview', () => {
  const a = createConstructionTimeline(fixture(section('base')), timing);
  a.markReady('base');
  advanceThrough(a, 14);
  assert.equal(a.requestSkip(), true);
  assert.equal(a.requestCancel(), true);
  assert.equal(a.requestCancel(), false);
  assert.equal(a.modules[0].progress, 1 / 3);
  advanceThrough(a, 15);
  assert.equal(a.phase, 'cancelled');
  assert.equal(a.skipped, false);
  assert.equal(a.modules[0].progress, 0);
  assert.equal(a.requestSkip(), false);
  assert.equal(a.beginAdmission(), false);

  const b = createConstructionTimeline(fixture(section('base')), timing);
  b.markReady('base');
  advanceThrough(b, 16);
  assert.equal(b.phase, 'completed');
  assert.equal(b.requestCancel(), true);
  assert.equal(b.beginAdmission(), false);
  advanceThrough(b, 17);
  assert.equal(b.phase, 'cancelled');
  assert.equal(b.modules[0].progress, 0);
});

test('retains immutable plan projection and rejects invalid geometry, dependencies, or clocks', () => {
  const mutable: [number, number, number] = [0, 0, 0];
  const timeline = createConstructionTimeline(fixture({ ...section('wall'), bounds: { min: mutable, max: [1, 1, 1] } }), timing);
  mutable[0] = 99;
  assert.deepEqual(timeline.modules[0].bounds.min, [0, 0, 0]);
  assert.ok(Object.isFrozen(timeline.modules[0].bounds.min));
  assert.throws(() => timeline.markReady('missing'), /Unknown construction module/);
  assert.throws(() => timeline.advance(12), /consecutive/);
  assert.equal(timeline.tick, 10);
  assert.throws(() => createConstructionTimeline(fixture(section('base'), section('base')), timing), /duplicate/);
  assert.throws(() => createConstructionTimeline(fixture(section('base', 'absent'), section('wall')), timing), /Invalid dependency/);
  assert.throws(() => createConstructionTimeline(fixture(section('a', 'b'), section('b', 'a')), timing), /cycle/);
  assert.throws(() => createConstructionTimeline(fixture(section('a', 'b', 'b'), section('b'), section('c')), timing), /Invalid dependency/);
  assert.throws(() => createConstructionTimeline(fixture({ ...section('outside'), bounds: { min: [-4, 0, 0], max: [1, 1, 1] } }), timing),
    /exceeds plan bounds/);
  assert.throws(() => createConstructionTimeline(fixture({ ...section('nan'),
    bounds: { min: [0, Number.NaN, 0] as Vec3, max: [1, 1, 1] } }), timing), /nonempty bounds/);
  assert.throws(() => createConstructionTimeline(fixture(section('base')), { ...timing, previewTicks: 0 }), /timing/);
});

test('two runs expose identical sampled states for the same fixed step and readiness log', () => {
  function run() {
    const timeline = createConstructionTimeline(fixture(section('beam', 'left', 'right'), section('left'), section('right')), timing);
    const states = [];
    for (let tick = 11; tick <= 23; tick++) {
      if (tick === 11) timeline.markReady('beam');
      if (tick === 12) timeline.markReady('right');
      if (tick === 14) timeline.markReady('left');
      if (tick === 16) timeline.requestSkip();
      timeline.advance(tick);
      timeline.advance(tick);
      states.push({ tick, phase: timeline.phase, progress: timeline.modules.map(row => row.progress) });
    }
    return states;
  }
  assert.deepEqual(run(), run());
});
