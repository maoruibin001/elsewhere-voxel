import type { PlayerTeleportReplayEvent } from '../../src/contracts/player-teleport-episode.ts';
import type { PlayerKinematicState } from '../../src/contracts/services/player-input.ts';
import type { PlayerTeleportHost } from '../../src/contracts/services/player-teleport.ts';
import type { Vec3 } from '../../src/contracts/world.ts';

export interface NativeTeleportScene {
  commitTeleportLanding: PlayerTeleportHost['commitLanding'];
  readPlayerKinematics(out: PlayerKinematicState): void;
}

interface FixedTeleportRuntime {
  readonly simTick: number;
  stepTo(tick: number): void;
  readonly structureAdmissionClock: {
    schedule(operation: (tick: number) => void): Promise<void>;
  };
}

function landingMatches(state: PlayerKinematicState, feet: Vec3, event: PlayerTeleportReplayEvent): boolean {
  const { centerMeters: center, landedFeetMeters: landed, rotation, grounded } = event;
  return Object.is(state.x, center[0]) && Object.is(state.y, center[1]) && Object.is(state.z, center[2]) &&
    Object.is(state.rotationX, rotation[0]) && Object.is(state.rotationY, rotation[1]) &&
    Object.is(state.rotationZ, rotation[2]) && Object.is(state.rotationW, rotation[3]) &&
    Object.is(feet[0], landed[0]) && Object.is(feet[1], landed[1]) && Object.is(feet[2], landed[2]) &&
    state.grounded === grounded && state.verticalSpeed === 0;
}

/** Consume verified, ordered landings inside fixed admit after that tick's world changes. */
export function createPlayerTeleportReplay(events: readonly PlayerTeleportReplayEvent[], runtime: FixedTeleportRuntime,
  scene: NativeTeleportScene) {
  let next = 0;
  let lastTick = 0;
  const feet: [number, number, number] = [0, 0, 0];
  const state: PlayerKinematicState = { x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0, rotationW: 1,
    grounded: false, verticalSpeed: 0, yaw: 0, pitch: 0 };
  return {
    get applied() { return next; },
    async stepTo(target: number, worldRevision: number) {
      for (let event = events[next]; event && event.simTick <= target; event = events[next]) {
        if (event.simTick <= runtime.simTick || event.worldRevision !== worldRevision) {
          throw new Error(`Teleport ${event.requestId} cannot be replayed at tick ${event.simTick} in world revision ${worldRevision}`);
        }
        runtime.stepTo(event.simTick - 1);
        const queued = runtime.structureAdmissionClock.schedule(tick => {
          if (tick !== event.simTick || !scene.commitTeleportLanding(event.centerMeters, event.grounded, feet)) {
            throw new Error(`Native teleport ${event.requestId} did not land at admitted tick ${event.simTick}`);
          }
          scene.readPlayerKinematics(state);
          if (!landingMatches(state, feet, event)) throw new Error(`Native teleport ${event.requestId} diverged at tick ${tick}`);
        });
        void queued.catch(() => {}); // A synchronous runtime failure still leaves the admission promise owned.
        runtime.stepTo(event.simTick);
        await queued;
        lastTick = event.simTick;
        next++;
      }
      if (target > runtime.simTick) runtime.stepTo(target);
    },
    finish(endTick: number) {
      if (runtime.simTick !== endTick || (events[next]?.simTick ?? Infinity) <= endTick) {
        throw new Error('The native replay omitted an expected teleport before the final tick');
      }
      return { applied: next, lastTick: next ? lastTick : null };
    },
  };
}
