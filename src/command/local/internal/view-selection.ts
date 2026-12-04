// @deterministic
import type {
  SpatialSelectableCandidate, SpatialSelectionOutcome, SpatialSelectionQuery, ViewSelectionService,
} from '../../../contracts/services/selection.ts';
import type { Aabb, Ref, Vec3 } from '../../../contracts/world.ts';

/** 120 seconds at 60 Hz fixed update (`QS-03`). */
export const SELECTION_TOKEN_TTL_TICKS = 7200;
const AMBIGUITY_SCREEN_DELTA = 0.035;
const AMBIGUITY_DIST_DELTA = 0.35;

interface StoredToken {
  readonly target: Ref;
  readonly worldRevision: number;
  readonly issuedAtTick: number;
  readonly expiresAtTick: number;
}

function centerOf(bounds: { readonly min: Vec3; readonly max: Vec3 }): Vec3 {
  return [
    (bounds.min[0] + bounds.max[0]) * 0.5,
    (bounds.min[1] + bounds.max[1]) * 0.5,
    (bounds.min[2] + bounds.max[2]) * 0.5,
  ];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Ray-AABB slab intersection on segment `[0, maxDist * 0.98]` (excluding the target's own bounds). */
function segmentIntersectsAabb(origin: Vec3, dir: Vec3, maxDist: number, box: Aabb): boolean {
  let tmin = 0.02;
  let tmax = maxDist * 0.97;
  for (let axis = 0; axis < 3; axis++) {
    const o = origin[axis]!;
    const d = dir[axis]!;
    const bMin = box.min[axis]!;
    const bMax = box.max[axis]!;
    if (Math.abs(d) < 1e-8) {
      if (o < bMin || o > bMax) return false;
    } else {
      let t1 = (bMin - o) / d;
      let t2 = (bMax - o) / d;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return false;
    }
  }
  return true;
}

function matchesFilter(candidate: SpatialSelectableCandidate, filter?: string): boolean {
  if (!filter) return true;
  const q = filter.normalize('NFKC').trim().toLowerCase();
  if (!q) return true;
  if (candidate.name.toLowerCase().includes(q) || candidate.role.toLowerCase().includes(q)) return true;
  return candidate.aliases.some((alias) => alias.toLowerCase().includes(q));
}

export function createViewSelectionService(): ViewSelectionService {
  const tokens = new Map<string, StoredToken>();
  let sequence = 0;

  return {
    resolve(query: SpatialSelectionQuery): SpatialSelectionOutcome {
      const filtered = query.candidates.filter((c) => matchesFilter(c, query.nameOrRoleFilter));
      if (filtered.length === 0) {
        return {
          status: 'not-found',
          code: 'TARGET_GONE',
          candidates: [],
          message: '当前视野中未找到匹配的目标对象。',
        };
      }

      const halfTanY = Math.tan(((query.camera.fovDegrees || 60) * Math.PI) / 360);
      const halfTanX = halfTanY * Math.max(0.25, query.camera.aspect || 16 / 9);

      interface Projected {
        readonly candidate: SpatialSelectableCandidate;
        readonly screenX: number;
        readonly dist: number;
        readonly occluded: boolean;
      }

      const inFrustum: Projected[] = [];
      const occludedRefs: Ref[] = [];

      for (const cand of filtered) {
        const c = centerOf(cand.boundsMeters);
        const rel: Vec3 = [
          c[0] - query.camera.eyeMeters[0],
          c[1] - query.camera.eyeMeters[1],
          c[2] - query.camera.eyeMeters[2],
        ];
        const zDepth = dot(rel, query.camera.forward);
        if (zDepth <= 0.1) continue;
        const xCam = dot(rel, query.camera.right);
        const yCam = dot(rel, query.camera.up);
        const ndcX = xCam / (zDepth * halfTanX);
        const ndcY = yCam / (zDepth * halfTanY);
        if (Math.abs(ndcX) > 1.25 || Math.abs(ndcY) > 1.25) continue;

        if (query.relation === 'view_left' && ndcX >= -0.02) continue;
        if (query.relation === 'view_right' && ndcX <= 0.02) continue;
        if (query.relation === 'front' && Math.abs(ndcX) > 0.35) continue;

        const dist = Math.hypot(rel[0], rel[1], rel[2]);
        const dir: Vec3 = [rel[0] / dist, rel[1] / dist, rel[2] / dist];
        let occluded = false;
        for (const occ of query.occludersMeters ?? []) {
          if (segmentIntersectsAabb(query.camera.eyeMeters, dir, dist, occ)) {
            occluded = true;
            break;
          }
        }
        if (occluded) {
          occludedRefs.push(cand.ref);
        } else {
          inFrustum.push({ candidate: cand, screenX: Math.round(ndcX * 1000) / 1000, dist: Math.round(dist * 1000) / 1000, occluded: false });
        }
      }

      if (inFrustum.length === 0) {
        if (occludedRefs.length > 0) {
          return {
            status: 'occluded',
            code: 'AMBIGUOUS_TARGET',
            candidates: occludedRefs,
            message: '目标被前方建筑遮挡，请调整视角或点名指认。',
          };
        }
        return {
          status: 'not-found',
          code: 'TARGET_GONE',
          candidates: [],
          message: '所指方向没有可见的候选对象。',
        };
      }

      inFrustum.sort((a, b) => {
        if (query.relation === 'nearest' || query.relation === 'front') {
          return a.dist !== b.dist ? a.dist - b.dist : a.candidate.ref.entityId.localeCompare(b.candidate.ref.entityId);
        }
        // For view_left / view_right: prefer closer target unless clearly further to the requested side
        const scoreA = a.dist + (query.relation === 'view_left' ? a.screenX * 1.5 : -a.screenX * 1.5);
        const scoreB = b.dist + (query.relation === 'view_left' ? b.screenX * 1.5 : -b.screenX * 1.5);
        return Math.abs(scoreA - scoreB) > 1e-6
          ? scoreA - scoreB
          : a.candidate.ref.entityId.localeCompare(b.candidate.ref.entityId);
      });

      if (inFrustum.length >= 2) {
        const first = inFrustum[0]!;
        const second = inFrustum[1]!;
        const closeScreen = Math.abs(first.screenX - second.screenX) <= AMBIGUITY_SCREEN_DELTA;
        const closeDist = Math.abs(first.dist - second.dist) <= AMBIGUITY_DIST_DELTA;
        const sameName = first.candidate.name === second.candidate.name;
        if ((closeScreen && closeDist) || (sameName && closeDist)) {
          return {
            status: 'ambiguous',
            code: 'AMBIGUOUS_TARGET',
            candidates: inFrustum.map((p) => p.candidate.ref),
            message: `该方向有 ${inFrustum.length} 个相近候选，请点击选择或补充说明。`,
          };
        }
      }

      const winner = inFrustum[0]!;
      sequence++;
      const issuedAtTick = query.camera.simTick;
      const expiresAtTick = issuedAtTick + SELECTION_TOKEN_TTL_TICKS;
      const selectionToken = `sel:${query.camera.worldRevision}:${issuedAtTick}:${sequence}:${winner.candidate.ref.entityId}`;
      tokens.set(selectionToken, {
        target: winner.candidate.ref,
        worldRevision: query.camera.worldRevision,
        issuedAtTick,
        expiresAtTick,
      });

      return {
        status: 'selected',
        target: winner.candidate.ref,
        selectionToken,
        issuedAtTick,
        expiresAtTick,
        screenX: winner.screenX,
        distanceMeters: winner.dist,
      };
    },

    validateToken(selectionToken, currentTick, worldRevision) {
      const record = tokens.get(selectionToken);
      if (!record) return { ok: false, reason: 'UNKNOWN_TOKEN' };
      if (record.worldRevision !== worldRevision) return { ok: false, reason: 'REVISION_MISMATCH' };
      if (currentTick > record.expiresAtTick) return { ok: false, reason: 'EXPIRED_TOKEN' };
      return { ok: true, target: record.target };
    },
  };
}
