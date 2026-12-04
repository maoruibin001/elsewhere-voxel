import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlayerTeleportReplayEvent } from '../../src/contracts/player-teleport-episode.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import { createPlayerTeleportReplay } from './replay-player-teleports.ts';
import { createWorldRenderTimeline, type WorldRenderTimelineInput } from './replay-world-timeline.ts';

const state = (revision: number): BrowserWorldState => ({ schemaVersion: 1, revision, houses: [], lastHouseId: null, undo: [] });
const event: PlayerTeleportReplayEvent = { simTick: 5, worldRevision: 1, requestId: 'relocate',
  target: { worldId: 'prairie', entityId: 'house-1' },
  centerMeters: [2, .5, 3], landedFeetMeters: [2, .5 - .49, 3], rotation: [-0, 0, 0, 1], grounded: true,
};
const episode: WorldRenderTimelineInput = {
  metadata: { candidateId: 'fixture', projection: 'authoritative-world', initialRevision: 0, firstTick: 1, endTick: 8, seed: 0, tickRateHz: 60 },
  initialState: { world: state(0), checkpoints: [] },
  transactions: [{ requestId: 'commit', admittedTick: 5, sequence: 0, kind: 'commit', baseRevision: 0, worldRevision: 1,
    payload: { state: state(1), origin: 'test', receipt: { revision: 1 } } }],
};

function setup(rotationX = -0) {
  const trace: string[] = [];
  let tick = 0;
  let revision = 0;
  let pending: (() => void) | undefined;
  const runtime = {
    get simTick() { return tick; },
    stepTo(target: number) {
      while (tick < target) {
        tick++;
        trace.push(`input-${tick}@${revision}`);
        const execute = pending;
        pending = undefined;
        execute?.();
        trace.push(`record-${tick}`);
      }
    },
    structureAdmissionClock: {
      schedule(run: (tick: number) => void) {
        return new Promise<void>((resolve, reject) => {
          pending = () => { try { run(tick); resolve(); } catch (error) { reject(error); } };
        });
      },
    },
  };
  const native = {
    commitTeleportLanding(center: readonly number[], grounded: boolean, feet: [number, number, number]) {
      trace.push(`land-${tick}@${revision}`);
      assert.deepEqual(center, event.centerMeters);
      assert.equal(grounded, true);
      feet[0] = 2; feet[1] = .5 - .49; feet[2] = 3;
      return true;
    },
    readPlayerKinematics(out: object) {
      Object.assign(out, { x: 2, y: .5, z: 3, rotationX, rotationY: 0, rotationZ: 0, rotationW: 1, grounded: true, verticalSpeed: 0 });
    },
  };
  const replay = createPlayerTeleportReplay([event], runtime, native);
  const timeline = createWorldRenderTimeline(episode, { stepTo: replay.stepTo, async apply(_before, after) {
    revision = after.revision;
    trace.push(`world-${revision}`);
  } });
  return { trace, replay, timeline };
}

test('teleport consumes only one fixed admit after same-tick world publication and before the record phase', async () => {
  const { trace, replay, timeline } = setup();
  await timeline.stepTo(4);
  assert.deepEqual(replay.finish(4), { applied: 0, lastTick: null });
  await timeline.stepTo(5);
  await timeline.stepTo(8);
  assert.deepEqual(replay.finish(8), { applied: 1, lastTick: 5 });
  const index = trace.indexOf('world-1');
  assert.deepEqual(trace.slice(index, index + 5), ['world-1', 'input-5@1', 'land-5@1', 'record-5', 'input-6@1']);
});

test('teleport refuses a stale world and a one-bit signed-zero native divergence', async () => {
  const stale = setup();
  await assert.rejects(stale.replay.stepTo(5, 0), /world revision 0/);
  assert.deepEqual(stale.trace, []);
  const mismatch = setup(0);
  await assert.rejects(mismatch.timeline.stepTo(8), /diverged at tick 5/);
  await assert.rejects(mismatch.timeline.stepTo(8), /Cannot advance/);
});
