import type { PendingTeleportEvent } from './game-teleport-episode.ts';
import type { PlayerTeleportPlanningProvenance } from './src/contracts/player-teleport-episode.ts';
import type { PlayerKinematicState } from './src/contracts/services/player-input.ts';
import type { ModelTeleportAuthorization, ModelTeleportContext } from './src/contracts/services/planner.ts';
import type {
  PlayerTeleportCollision, PlayerTeleportFloor, PlayerTeleportService, PlayerTeleportSession, TeleportFeet,
} from './src/contracts/services/player-teleport.ts';
import type { WorldEntityRow, WorldEntitySnapshot } from './src/contracts/services/world-entities.ts';
import type { BrowserWorldState } from './src/contracts/services/world.ts';
import type { Aabb, Ref, Vec3 } from './src/contracts/world.ts';

interface TeleportScene {
  readTeleportFeet(out: TeleportFeet): number;
  readPlayerKinematics(out: PlayerKinematicState): void;
  overlapTeleportCapsule(center: Vec3, worldId: string, out: PlayerTeleportCollision): 'clear' | 'blocked' | 'unavailable';
  readTeleportSupport(from: Vec3, distance: number, worldId: string, out: PlayerTeleportFloor): 'hit' | 'miss' | 'unavailable';
  commitTeleportLanding(center: Vec3, grounded: boolean, feet: TeleportFeet): boolean;
  houseEntrance(house: BrowserWorldState['houses'][number]): Vec3;
}

interface PendingAnchor {
  readonly target: Ref;
  readonly anchor: Vec3;
  readonly view: WorldEntitySnapshot;
  readonly event: PendingTeleportEvent;
  current(): boolean;
}

const normalize = (name: string) => name.trim().normalize('NFKC').toLocaleLowerCase('zh-CN');
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const flankClearance = 0.45;

function nearestOutside({ min, max }: Aabb, toward: Vec3): Vec3 {
  const x = clamp(toward[0], min[0], max[0]);
  const z = clamp(toward[2], min[2], max[2]);
  const sides: readonly Vec3[] = [
    [x, min[1], max[2] + flankClearance], [x, min[1], min[2] - flankClearance],
    [max[0] + flankClearance, min[1], z], [min[0] - flankClearance, min[1], z],
  ];
  return sides.reduce((closest, side) =>
    Math.hypot(side[0] - toward[0], side[2] - toward[2]) <
      Math.hypot(closest[0] - toward[0], closest[2] - toward[2]) ? side : closest);
}

function chooseTarget(view: WorldEntitySnapshot, text: string): WorldEntityRow | undefined {
  const wanted = normalize(text);
  const roots = view.entities.filter(row => row.parent === null && row.bounds);
  const match = (name: string) => roots.filter(row => normalize(row.name) === name ||
    row.aliases.some(alias => normalize(alias) === name));
  const exact = match(wanted);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const base = wanted.replace(/(?:的)?(?:门前|门口|旁边|旁|边上|边)$/u, '').trim();
  if (base === wanted || !base) return;
  const adjacent = match(base);
  return adjacent.length === 1 ? adjacent[0] : undefined;
}

export function createPrairieTeleportHost(service: PlayerTeleportService, moved: (event: PendingTeleportEvent | null) => void) {
  let active: { scene: TeleportScene; session: PlayerTeleportSession } | undefined;
  let pending: PendingAnchor | undefined;
  const nativePose = {} as PlayerKinematicState;

  function close() {
    active?.session.close();
    active = undefined;
    pending = undefined;
  }

  function sessionFor(scene: TeleportScene) {
    if (active?.scene === scene) return active.session;
    close();
    const session = service.bind({
      readStamp(out) {
        if (!pending?.current()) return false;
        const { worldId, sessionEpoch, worldRevision } = pending.view;
        out.worldId = worldId;
        out.sessionEpoch = sessionEpoch;
        out.worldRevision = worldRevision;
        return true;
      },
      readPlayerFeet: out => scene.readTeleportFeet(out),
      readTargetFeet(ref, out) {
        if (!pending?.current()) return 'missing';
        const { target, anchor } = pending;
        if (ref.worldId !== target.worldId || ref.entityId !== target.entityId || ref.partId !== target.partId) return 'missing';
        out[0] = anchor[0];
        out[1] = anchor[1];
        out[2] = anchor[2];
        return 'ok';
      },
      overlapCapsule: (center, out) => scene.overlapTeleportCapsule(center, pending!.view.worldId, out),
      raycastDown: (origin, distance, out) => scene.readTeleportSupport(origin, distance, pending!.view.worldId, out),
      commitLanding(center, grounded, out) {
        if (!scene.commitTeleportLanding(center, grounded, out)) return false;
        const event = pending!.event;
        try {
          scene.readPlayerKinematics(nativePose);
          event.centerMeters[0] = nativePose.x;
          event.centerMeters[1] = nativePose.y;
          event.centerMeters[2] = nativePose.z;
          event.landedFeetMeters[0] = out[0];
          event.landedFeetMeters[1] = out[1];
          event.landedFeetMeters[2] = out[2];
          event.rotation[0] = nativePose.rotationX;
          event.rotation[1] = nativePose.rotationY;
          event.rotation[2] = nativePose.rotationZ;
          event.rotation[3] = nativePose.rotationW;
          event.grounded = nativePose.grounded;
        } catch {
          moved(null);
          return true;
        }
        moved(event);
        return true;
      },
    });
    active = { scene, session };
    return session;
  }

  function capture(options: { readonly approval: ModelTeleportAuthorization; readonly view: WorldEntitySnapshot | null;
    readonly state: BrowserWorldState; readonly scene: TeleportScene; readonly isCurrent: () => boolean }) {
    const { approval, view, state, scene, isCurrent } = options;
    const target = view ? chooseTarget(view, approval.targetText) : undefined;
    const feet: TeleportFeet = [0, 0, 0];
    let anchor: Vec3 | undefined;
    if (target?.bounds && scene.readTeleportFeet(feet)) {
      const house = /(?:门前|门口)$/u.test(approval.targetText)
        ? state.houses.find(entry => entry.id === target.ref.entityId) : undefined;
      const entrance = house ? scene.houseEntrance(house) : undefined;
      anchor = entrance ? [entrance[0], target.bounds.min[1], entrance[2] + flankClearance]
        : nearestOutside(target.bounds, feet);
    }
    const wire: ModelTeleportContext = {
      targets: target && anchor ? [{ ref: 't1', label: target.name }] : [],
      ...(approval.allowAirborne && { allowAirborne: true }),
    };

    async function request(input: { requestId: string; targetRef: string; origin: 'ui.text' | 'companion.text';
      rawText: string; signal: AbortSignal; planning?: PlayerTeleportPlanningProvenance }) {
      if (!view || !target || !anchor || input.targetRef !== 't1' || input.signal.aborted || !isCurrent() || pending) return;
      const session = sessionFor(scene);
      const event: PendingTeleportEvent = { simTick: 0, requestId: input.requestId, worldRevision: view.worldRevision,
        target: target.ref, centerMeters: [0, 0, 0], landedFeetMeters: [0, 0, 0], rotation: [0, 0, 0, 1], grounded: false,
        ...(input.planning && { planning: input.planning }) };
      const operation: PendingAnchor = { target: target.ref, anchor, view, event, current: () => !input.signal.aborted && isCurrent() };
      pending = operation;
      try {
        return await session.request({ requestId: input.requestId, authorization: {
          worldId: view.worldId, sessionEpoch: view.sessionEpoch, worldRevision: view.worldRevision,
          origin: input.origin, rawText: input.rawText, target: target.ref,
          ...(approval.allowAirborne && { allowAirborne: true }),
        } });
      } finally {
        if (pending === operation) pending = undefined;
      }
    }

    return { wire, request };
  }

  return { capture, close };
}
