import type { Ref, Vec3 } from '../../contracts/world.ts';
import type {
  PlayerTeleportAuthorization, PlayerTeleportCollision, PlayerTeleportFloor, PlayerTeleportHost,
  PlayerTeleportReason, PlayerTeleportReceipt, PlayerTeleportRequest, PlayerTeleportSession, TeleportFeet,
} from '../../contracts/services/player-teleport.ts';

const clearanceMeters = 0.01;
const landingToleranceMeters = 0.01;
const supportReachMeters = 0.5;
const groundReachMeters = 50;
const skyReachMeters = 300;
const minimumWalkableNormalY = Math.SQRT1_2;
const offsets: readonly (readonly [number, number])[] = [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]];
const historyLimit = 256;
type MutableReceipt = { -readonly [Key in keyof PlayerTeleportReceipt]: PlayerTeleportReceipt[Key] };
type Pending = {
  readonly authorization: PlayerTeleportAuthorization;
  readonly receipt: MutableReceipt;
  readonly resolve: (receipt: PlayerTeleportReceipt) => void;
  readonly from: TeleportFeet;
  readonly requested: TeleportFeet;
  readonly snapped: TeleportFeet;
  readonly landed: TeleportFeet;
};

function createReceipt(requestId: string, reason: PlayerTeleportReason | null,
  authorization?: PlayerTeleportAuthorization): MutableReceipt {
  return {
    requestId, status: 'rejected', reason, playerWords: authorization?.rawText ?? '', target: authorization?.target ?? null,
    simTick: null, fromFeetMeters: null, requestedFeetMeters: null, snappedFeetMeters: null, landedFeetMeters: null,
    landingErrorMeters: null, supported: null, supportRef: null, blockerRef: null,
  };
}

function validText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && value.trim().length > 0;
}

function validRevision(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function readAuthorization(request: PlayerTeleportRequest): PlayerTeleportAuthorization | undefined {
  if (!validText(request?.requestId, 128)) return;
  const authorization = request.authorization;
  const target = authorization?.target;
  if (!authorization || !target || (authorization.origin !== 'ui.text' && authorization.origin !== 'companion.text') ||
      !validText(authorization.rawText, 500) || !validText(authorization.worldId, 128) || target.worldId !== authorization.worldId ||
      !validText(target.entityId, 128) || (target.partId !== undefined && !validText(target.partId, 128)) ||
      !validRevision(authorization.worldRevision) || !validRevision(authorization.sessionEpoch) ||
      (authorization.allowAirborne !== undefined && authorization.allowAirborne !== true)) return;
  const copiedTarget: Ref = {
    worldId: target.worldId, entityId: target.entityId, ...(target.partId !== undefined && { partId: target.partId }),
  };
  return {
    worldId: authorization.worldId, sessionEpoch: authorization.sessionEpoch, worldRevision: authorization.worldRevision,
    rawText: authorization.rawText, origin: authorization.origin, target: Object.freeze(copiedTarget),
    ...(authorization.allowAirborne && { allowAirborne: true }),
  };
}

function reset(vector: TeleportFeet) {
  vector[0] = NaN;
  vector[1] = NaN;
  vector[2] = NaN;
}

function finite(vector: Vec3): boolean {
  return Number.isFinite(vector[0]) && Number.isFinite(vector[1]) && Number.isFinite(vector[2]);
}

function createLandingResolver(host: PlayerTeleportHost) {
  const stamp = { worldId: '', sessionEpoch: -1, worldRevision: -1 };
  const collision: PlayerTeleportCollision = { ref: null };
  const floor: PlayerTeleportFloor = { ref: null, yMeters: NaN, upNormal: NaN };
  const center: TeleportFeet = [0, 0, 0];
  const rayOrigin: TeleportFeet = [0, 0, 0];

  function setCenter(feet: Vec3, halfHeight: number) {
    center[0] = feet[0];
    center[1] = feet[1] + halfHeight + clearanceMeters;
    center[2] = feet[2];
  }

  function overlap(): ReturnType<PlayerTeleportHost['overlapCapsule']> {
    collision.ref = null;
    return host.overlapCapsule(center, collision);
  }

  function findFloor(x: number, y: number, z: number, drop: number): 'walkable' | 'miss' | 'unavailable' {
    rayOrigin[0] = x;
    rayOrigin[1] = y;
    rayOrigin[2] = z;
    floor.ref = null;
    floor.yMeters = NaN;
    floor.upNormal = NaN;
    const result = host.raycastDown(rayOrigin, drop, floor);
    if (result !== 'hit') return result;
    if (!Number.isFinite(floor.yMeters) || !Number.isFinite(floor.upNormal) ||
        floor.yMeters > y + 1e-5 || floor.yMeters < y - drop - 1e-5) return 'unavailable';
    return floor.upNormal >= minimumWalkableNormalY ? 'walkable' : 'miss';
  }

  function findClearOffset(request: Pending, surfaceY: number, halfHeight: number): 'clear' | 'blocked' | 'unavailable' {
    const { requested, snapped } = request;
    for (let index = 0; index < offsets.length; index++) {
      const offset = offsets[index]!;
      snapped[0] = requested[0] + offset[0];
      snapped[1] = surfaceY + clearanceMeters;
      snapped[2] = requested[2] + offset[1];
      setCenter(snapped, halfHeight);
      const result = overlap();
      if (result !== 'blocked') return result;
    }
    return 'blocked';
  }

  function findStandingPoint(request: Pending, halfHeight: number): PlayerTeleportReason | null {
    const x = request.requested[0];
    const y = request.requested[1];
    const z = request.requested[2];
    const nearTop = y + halfHeight + clearanceMeters;
    const below = findFloor(x, nearTop, z, groundReachMeters + halfHeight + clearanceMeters);
    if (below === 'unavailable') return 'QUERY_FAILED';
    const belowY = below === 'walkable' ? floor.yMeters : undefined;
    if (belowY !== undefined) {
      const candidate = findClearOffset(request, belowY, halfHeight);
      if (candidate === 'clear') return null;
      if (candidate === 'unavailable') return 'QUERY_FAILED';
    }
    const scan = findFloor(x, y + skyReachMeters, z, skyReachMeters * 2);
    if (scan === 'unavailable') return 'QUERY_FAILED';
    if (scan === 'walkable' && floor.yMeters !== belowY) {
      const candidate = findClearOffset(request, floor.yMeters, halfHeight);
      if (candidate === 'clear') return null;
      if (candidate === 'unavailable') return 'QUERY_FAILED';
    }
    return 'NO_SUPPORT';
  }

  /** @hot */
  function apply(request: Pending, tick: number): PlayerTeleportReason | null {
    const { authorization, receipt, requested, from, landed } = request;
    receipt.simTick = tick;
    if (!host.readStamp(stamp) || stamp.worldId !== authorization.worldId ||
        stamp.sessionEpoch !== authorization.sessionEpoch || stamp.worldRevision !== authorization.worldRevision) {
      return 'STALE_SCOPE';
    }
    reset(from);
    const halfHeight = host.readPlayerFeet(from);
    if (!Number.isFinite(halfHeight) || halfHeight <= 0 || !finite(from)) return 'PLAYER_UNAVAILABLE';
    receipt.fromFeetMeters = from;
    reset(requested);
    const target = host.readTargetFeet(authorization.target, requested);
    if (target === 'missing') return 'TARGET_GONE';
    if (target !== 'ok' || !finite(requested)) return 'QUERY_FAILED';
    receipt.requestedFeetMeters = requested;

    setCenter(requested, halfHeight);
    const clearance = overlap();
    if (clearance === 'unavailable') return 'QUERY_FAILED';
    if (clearance === 'blocked') {
      receipt.blockerRef = collision.ref;
      return 'BLOCKED';
    }
    let support = findFloor(center[0], center[1], center[2], halfHeight + clearanceMeters + supportReachMeters);
    if (support === 'unavailable') return 'QUERY_FAILED';
    if (support !== 'walkable' && !authorization.allowAirborne) {
      receipt.supported = false;
      const failure = findStandingPoint(request, halfHeight);
      if (failure) return failure;
      receipt.snappedFeetMeters = request.snapped;
      support = findFloor(center[0], center[1], center[2], halfHeight + clearanceMeters + supportReachMeters);
      if (support === 'unavailable') return 'QUERY_FAILED';
      if (support !== 'walkable') return 'NO_SUPPORT';
    }

    const supported = support === 'walkable';
    receipt.supported = supported;
    receipt.supportRef = supported ? floor.ref : null;
    reset(landed);
    if (!host.commitLanding(center, supported, landed) || !finite(landed)) return 'LANDING_FAILED';
    const deviation = Math.hypot(landed[0] - center[0], landed[1] + halfHeight - center[1], landed[2] - center[2]);
    if (deviation > landingToleranceMeters + 1e-9) return 'LANDING_FAILED';
    receipt.landedFeetMeters = landed;
    receipt.landingErrorMeters = deviation;
    receipt.status = 'applied';
    return null;
  }

  return apply;
}

function createSession(host: PlayerTeleportHost, release: () => void) {
  const resolveLanding = createLandingResolver(host);
  const history = new Map<string, { fingerprint: string; receipt: Promise<PlayerTeleportReceipt> }>();
  let pending: Pending | undefined;
  let closed = false;

  const session: PlayerTeleportSession = {
    request(request) {
      const authorization = readAuthorization(request);
      if (!authorization) return Promise.resolve(createReceipt(validText(request?.requestId, 128) ? request.requestId : '', 'INVALID_REQUEST'));
      const { requestId } = request;
      if (closed) return Promise.resolve(createReceipt(requestId, 'CANCELLED', authorization));
      const fingerprint = JSON.stringify(authorization);
      const previous = history.get(requestId);
      if (previous) return previous.fingerprint === fingerprint ? previous.receipt
        : Promise.resolve(createReceipt(requestId, 'REQUEST_MISMATCH', authorization));
      if (pending) return Promise.resolve(createReceipt(requestId, 'BUSY', authorization));
      const result = createReceipt(requestId, null, authorization);
      const receipt = new Promise<PlayerTeleportReceipt>(resolve => {
        pending = { authorization, receipt: result, resolve, from: [0, 0, 0], requested: [0, 0, 0], snapped: [0, 0, 0], landed: [0, 0, 0] };
      });
      if (history.size === historyLimit) history.delete(history.keys().next().value!);
      history.set(requestId, { fingerprint, receipt });
      return receipt;
    },
    close() {
      if (closed) return;
      closed = true;
      if (pending) {
        pending.receipt.reason = 'CANCELLED';
        pending.resolve(pending.receipt);
        pending = undefined;
      }
      history.clear();
      release();
    },
  };

  return {
    session,
    /** @hot */
    advance(tick: number) {
      const request = pending;
      if (!request) return;
      try { request.receipt.reason = resolveLanding(request, tick); }
      catch { request.receipt.reason = 'QUERY_FAILED'; }
      pending = undefined;
      request.resolve(request.receipt);
    },
  };
}

export function createPlayerTeleportAdmission() {
  let active: ReturnType<typeof createSession> | undefined;
  let closed = false;
  return {
    bind(host: PlayerTeleportHost) {
      if (closed || active) throw new Error('The player teleport host is closed or already bound');
      active = createSession(host, () => { active = undefined; });
      return active.session;
    },
    /** @hot */
    advance(tick: number) { active?.advance(tick); },
    close() {
      closed = true;
      active?.session.close();
    },
  };
}
