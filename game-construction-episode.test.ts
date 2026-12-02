import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createPrairieConstructionEpisode } from './game-construction-episode.ts';
import type { ConstructionPhase, ConstructionHandle } from './src/contracts/services/presenter.ts';
import type { Aabb } from './src/contracts/world.ts';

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
