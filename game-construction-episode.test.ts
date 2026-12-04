import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createPrairieConstructionEpisode } from './game-construction-episode.ts';
import { createConstructionPresentationReplay } from './tools/batch/construction-presentation-replay.ts';
import type { ConstructionPhase, ConstructionHandle } from './src/contracts/services/presenter.ts';
import type { Aabb } from './src/contracts/world.ts';
import { expandStructureTemplate } from './src/command/planner/structure-templates.ts';
import { PresenterService } from './src/contracts/services/presenter.ts';
import { bootstrap } from './src/kernel/index.ts';
import { module as presenterModule } from './src/presentation/index.ts';

const bounds: Aabb = { min: [0, 0, 0], max: [4, 8, 2] };
const geometry = [{ moduleId: 'wall', occupiedLocalCells: [bounds] }];

function presentation() {
  let phase: ConstructionPhase = 'preview';
  let progress = 0;
  const handle: ConstructionHandle = {
    planId: 'wall-plan', bounds,
    modules: [{ moduleId: 'wall', bounds, startTick: null, finishTick: null,
      get progress() { return progress; } }],
    get phase() { return phase; },
    tick: 0, skipped: false, admissionStarted: false,
    markReady: () => true, requestSkip: () => false, requestCancel: () => false, beginAdmission: () => false,
  };
  return { handle, advance(nextPhase: ConstructionPhase, nextProgress: number) {
    phase = nextPhase;
    progress = nextProgress;
  } };
}

test('binds cancelled and committed construction slots to the downloaded world bytes', async () => {
  const episode = createPrairieConstructionEpisode('candidate', 8, 20);
  const cancelled = presentation();
  episode.open('cancelled-request', [0, 0, 8.25], cancelled.handle, 9);
  episode.record(9);
  cancelled.advance('cancelled', 0);
  episode.record(10);
  episode.close({ kind: 'cancelled', reason: 'Player cancelled.' });
  const built = presentation();
  episode.open('built-request', [0, 0, 8.25], built.handle, 11);
  episode.record(11);
  episode.setGeometry({ availableTick: 12, modules: geometry });
  built.advance('building', 0.5);
  episode.record(12);
  built.advance('completed', 1);
  episode.record(13);
  episode.close({ kind: 'committed', worldRevision: 1, admittedTick: 14 });

  const world = 'exact world bytes\n';
  const blob = await episode.finish(new Blob([world]));
  assert.ok(blob);
  const trace = JSON.parse(await blob.text());
  assert.equal(trace.sourceWorldSha256, createHash('sha256').update(world).digest('hex'));
  assert.equal(trace.initialTick, 7);
  assert.equal(trace.endTick, 20);
  const [stopped, saved] = trace.presentations;
  assert.deepEqual(stopped.rows, [{ simTick: 9, phase: 'preview', skipped: false, progress: [0] }]);
  assert.deepEqual(stopped.outcome, { kind: 'cancelled', reason: 'Player cancelled.' });
  assert.equal(stopped.endTick, 10);
  assert.deepEqual(saved.rows.map(({ simTick, progress }: { simTick: number; progress: number[] }) => [simTick, progress[0]]),
    [[11, 0], [12, 0.5], [13, 1]]);
  assert.equal(saved.endTick, saved.outcome.admittedTick);
  assert.deepEqual(saved.geometry, { availableTick: 12, modules: geometry });
});

test('keeps the base log independent and rejects holes, an open run and premature commit', async () => {
  const empty = createPrairieConstructionEpisode('candidate', 8, 20);
  assert.equal(await empty.finish(new Blob()), undefined);
  const pending = createPrairieConstructionEpisode('candidate', 8, 20);
  pending.open('request', [0, 0, 0], presentation().handle, 10);
  assert.throws(() => pending.record(11), /missed a fixed render slot/);
  await assert.rejects(pending.finish(new Blob()), /ended during a construction/);
  pending.record(10);
  assert.throws(() => pending.close({ kind: 'committed', worldRevision: 1, admittedTick: 11 }), /completed recorded presentation/);
});

test('compact aircraft grows fuselage, airframe, and propeller in separate fixed-tick waves', async () => {
  const aircraft = expandStructureTemplate({ template: 'aircraft-v1' });
  assert.ok(aircraft);
  const host = await bootstrap([presenterModule]);
  try {
    const presenter = host.read(PresenterService);
    const aircraftTiming = { firstTick: 1, previewTicks: 4, moduleTicks: 8, mode: 'staged' } as const;
    const handle = presenter.open(aircraft.plan, aircraftTiming);
    for (const part of aircraft.plan.modules) assert.ok(handle.markReady(part.moduleId));

    host.stepTo(5);
    assert.deepEqual(handle.modules.filter(part => part.startTick !== null).map(part => part.moduleId), ['fuselage']);
    assert.equal(handle.beginAdmission(), false);
    host.stepTo(13);
    assert.deepEqual(handle.modules.filter(part => part.startTick === 13).map(part => part.moduleId),
      ['nose', 'left-wing', 'right-wing', 'cockpit', 'tail-fin', 'left-tail', 'right-tail']);
    assert.equal(handle.beginAdmission(), false);
    host.stepTo(21);
    assert.deepEqual(handle.modules.filter(part => part.startTick === 21).map(part => part.moduleId),
      ['propeller', 'propeller-left', 'propeller-right']);
    assert.equal(handle.beginAdmission(), false);
    host.stepTo(29);
    assert.equal(handle.beginAdmission(), true);
    assert.equal(presenter.close(handle), true);

    const cancelled = presenter.open(aircraft.plan, { ...aircraftTiming, firstTick: 30 });
    for (const part of aircraft.plan.modules) assert.ok(cancelled.markReady(part.moduleId));
    host.stepTo(35);
    assert.equal(cancelled.phase, 'building');
    assert.equal(cancelled.requestCancel(), true);
    assert.equal(cancelled.beginAdmission(), false);
    host.stepTo(58);
    assert.equal(cancelled.phase, 'cancelled');
    assert.equal(cancelled.beginAdmission(), false);
    assert.equal(presenter.close(cancelled), true);
  } finally {
    host.dispose();
  }
});

test('online recorded construction and offline presentation replay match tick-for-tick and hash identically', async () => {
  const baseBox: Aabb = { min: [-2, 0, -2], max: [2, 2, 2] };
  const lidBox: Aabb = { min: [-2, 2, -2], max: [2, 4, 2] };
  const crateBounds: Aabb = { min: [-2, 0, -2], max: [2, 4, 2] };
  const crateGeometry = [
    { moduleId: 'base', occupiedLocalCells: [baseBox] },
    { moduleId: 'lid', occupiedLocalCells: [lidBox] },
  ];
  let phase: ConstructionPhase = 'preview';
  const progress = [0, 0];
  const handle: ConstructionHandle = {
    planId: 'wooden-crate', bounds: crateBounds,
    modules: [
      { moduleId: 'base', bounds: baseBox, startTick: null, finishTick: null, get progress() { return progress[0]!; } },
      { moduleId: 'lid', bounds: lidBox, startTick: null, finishTick: null, get progress() { return progress[1]!; } },
    ],
    get phase() { return phase; },
    tick: 0, skipped: false, admissionStarted: false,
    markReady: () => true, requestSkip: () => false, requestCancel: () => false, beginAdmission: () => false,
  };
  const episode = createPrairieConstructionEpisode('candidate', 8, 20);
  episode.open('crate-req-1', [0, 0, 4], handle, 10);

  const onlineFrames: string[] = [];
  const captureOnline = (simTick: number, boxes: Record<string, readonly Aabb[]>) => {
    onlineFrames.push(JSON.stringify({ simTick, phase, progress: [...progress], boxes }));
  };
  episode.record(10); captureOnline(10, {});
  episode.record(11); captureOnline(11, {});
  episode.setGeometry({ availableTick: 12, modules: crateGeometry });
  const loadedBoxes = { base: [baseBox], lid: [lidBox] };
  phase = 'building'; progress[0] = 0.5;
  episode.record(12); captureOnline(12, loadedBoxes);
  progress[0] = 1; progress[1] = 0.5;
  episode.record(13); captureOnline(13, loadedBoxes);
  phase = 'completed'; progress[1] = 1;
  episode.record(14); captureOnline(14, loadedBoxes);
  episode.close({ kind: 'committed', worldRevision: 1, admittedTick: 15 });

  const blob = await episode.finish(new Blob(['world-bytes\n']));
  assert.ok(blob);
  const trace = JSON.parse(await blob.text());

  const offlineFrames: string[] = [];
  const replayBoxes: Record<string, readonly Aabb[]> = {};
  let activeView: { phase: string; tick: number; modules: readonly { progress: number }[] } | undefined;
  const replay = createConstructionPresentationReplay(trace, {
    open(view) {
      activeView = view;
      return {
        setModuleBoxes(moduleId, cells) { replayBoxes[moduleId] = cells; },
        sync() {
          if (activeView) {
            offlineFrames.push(JSON.stringify({
              simTick: activeView.tick,
              phase: activeView.phase,
              progress: activeView.modules.map(m => m.progress),
              boxes: { ...replayBoxes },
            }));
          }
          return true;
        },
        close() { activeView = undefined; },
      };
    },
  });
  for (let simTick = 10; simTick <= 14; simTick++) replay.renderAt(simTick);
  replay.close();

  assert.deepEqual(offlineFrames, onlineFrames);
  const onlineHash = createHash('sha256').update(onlineFrames.join('\n')).digest('hex');
  const offlineHash = createHash('sha256').update(offlineFrames.join('\n')).digest('hex');
  assert.equal(offlineHash, onlineHash);
});

test('rejects premature module growth before availableTick and duplicate request IDs in the same episode', () => {
  const premature = createPrairieConstructionEpisode('candidate', 8, 20);
  const early = presentation();
  premature.open('req-premature', [0, 0, 0], early.handle, 9);
  early.advance('building', 0.25);
  assert.throws(() => premature.record(9), /grew before recorded geometry was available/);

  const beforeAvailable = createPrairieConstructionEpisode('candidate', 8, 20);
  const earlyTick = presentation();
  beforeAvailable.open('req-early-tick', [0, 0, 0], earlyTick.handle, 9);
  beforeAvailable.setGeometry({ availableTick: 11, modules: geometry });
  beforeAvailable.record(9);
  earlyTick.advance('building', 0.5);
  assert.throws(() => beforeAvailable.record(10), /grew before recorded geometry was available/);

  const dup = createPrairieConstructionEpisode('candidate', 8, 20);
  const first = presentation();
  dup.open('req-dup', [0, 0, 0], first.handle, 9);
  dup.record(9);
  dup.close({ kind: 'cancelled', reason: 'cancelled' });
  const second = presentation();
  assert.throws(() => dup.open('req-dup', [0, 0, 0], second.handle, 10), /Invalid construction slot/);
});
