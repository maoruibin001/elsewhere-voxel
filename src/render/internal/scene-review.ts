import type {
  SceneReviewCapture, SceneReviewFailure, SceneReviewHost, SceneReviewRay, SceneReviewRayHit, SceneReviewService,
} from '../../contracts/services/scene-review.ts';
import type { Ref, Vec3 } from '../../contracts/world.ts';
import {
  finitePoint, fixedPoint, matchesReviewPng, nonnegativeInteger, normalizeReviewCamera, normalizeReviewStamp,
  samePublication, validIdentifier,
} from './scene-review-metadata.ts';

function failure(reason: SceneReviewFailure['reason'], message: string): SceneReviewFailure {
  return { ok: false, reason, message };
}

function context(host: SceneReviewHost) {
  try {
    const current = host.observe();
    if (!current.ok) return current;
    const stamp = normalizeReviewStamp(current.stamp);
    const camera = normalizeReviewCamera(current.camera);
    if (!stamp || !camera) return failure('INVALID_READBACK', '场景没有提供一致的相机和版本。');
    return { ok: true as const, stamp, ...camera };
  } catch {
    return failure('NOT_READY', '无法读取当前场景。');
  }
}

function segment(from: Vec3, to: Vec3): SceneReviewRay | null {
  const delta: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const distanceMeters = Math.hypot(...delta);
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 1e-6) return null;
  const direction = fixedPoint([delta[0] / distanceMeters, delta[1] / distanceMeters, delta[2] / distanceMeters]);
  return Object.freeze({ fromMeters: fixedPoint(from), direction, distanceMeters });
}

function copyRef(reference: Ref | null, worldId: string): Ref | null | undefined {
  if (reference === null) return null;
  if (!reference || reference.worldId !== worldId || !validIdentifier(reference.entityId) ||
      (reference.partId !== undefined && !validIdentifier(reference.partId))) return undefined;
  const { entityId, partId } = reference;
  return Object.freeze(partId === undefined ? { worldId, entityId } : { worldId, entityId, partId });
}

function copyHit(hit: SceneReviewRayHit, ray: SceneReviewRay, worldId: string) {
  if (!hit || !finitePoint(hit.pointMeters) || !Number.isFinite(hit.distanceMeters) || hit.distanceMeters < 0) return null;
  const { fromMeters, direction } = ray;
  const { distanceMeters } = hit;
  const tolerance = Math.max(0.00001, ray.distanceMeters * 0.000001);
  if (distanceMeters > ray.distanceMeters + tolerance ||
      Math.hypot(...fromMeters.map((origin, axis) => hit.pointMeters[axis]! - origin - direction[axis]! * distanceMeters)) > tolerance) {
    return null;
  }
  const ref = copyRef(hit.ref, worldId);
  if (ref === undefined) return null;
  return { pointMeters: fixedPoint(hit.pointMeters), distanceMeters, ref };
}

export function createSceneReviewService(): SceneReviewService {
  const completedCaptures = new WeakSet<SceneReviewCapture>();

  return {
    bind(host) {
      let capturing = false;
      return {
        sightline(request) {
          const current = context(host);
          if (!current.ok) return current;
          const from = request?.fromMeters ?? current.camera.positionMeters;
          if (!finitePoint(from) || !finitePoint(request?.toMeters)) {
            return failure('INVALID_INPUT', '请输入有效的视线坐标。');
          }
          const destination = fixedPoint(request.toMeters);
          const ray = segment(from, destination);
          if (!ray) return failure('INVALID_INPUT', '视线需要两个不同的有效坐标。');
          try {
            const result = host.raycast(ray);
            if (!result.ok) return result;
            const after = context(host);
            if (!after.ok || !samePublication(current.stamp, after.stamp) || current.stamp.simTick !== after.stamp.simTick) {
              return failure('STALE_VIEW', '场景已变化，请重新检查视线。');
            }
            const hit = result.hit === null ? null : copyHit(result.hit, ray, current.stamp.worldId);
            if (result.hit !== null && !hit) return failure('INVALID_READBACK', '原生视线命中与所查询的线段不一致。');
            return { ok: true, visible: hit === null, blocked: hit !== null, stamp: current.stamp, cameraKey: current.key,
              fromMeters: ray.fromMeters, toMeters: destination, pointMeters: hit?.pointMeters ?? destination,
              distanceMeters: hit?.distanceMeters ?? ray.distanceMeters, ref: hit?.ref ?? null };
          } catch {
            return failure('RAYCAST_FAILED', '原生视线查询失败，请重试。');
          }
        },

        async capture(request) {
          if (!validIdentifier(request?.requestId)) return failure('INVALID_INPUT', '缺少截图请求标识。');
          const { signal, requestId } = request;
          if (signal?.aborted) return failure('CANCELLED', '截图已取消。');
          if (capturing) return failure('BUSY', '上一张截图仍在处理。');
          const current = context(host);
          if (!current.ok) return current;
          const expected = request.camera === undefined ? current : normalizeReviewCamera(request.camera);
          if (!expected) return failure('INVALID_INPUT', '固定机位参数无效。');
          capturing = true;
          try {
            const frame = await host.capture(expected.camera, signal);
            if (signal?.aborted) return failure('CANCELLED', '截图已取消。');
            const stamp = normalizeReviewStamp(frame.stamp);
            const actual = normalizeReviewCamera(frame.camera);
            if (!stamp || !actual || !nonnegativeInteger(frame.frameId)) {
              return failure('INVALID_READBACK', '截图缺少原生渲染帧或相机读回。');
            }
            if (expected.key !== actual.key) return failure('CAMERA_MISMATCH', '截图的实际投影与请求机位不同。');
            const validPng = await matchesReviewPng(frame.png, actual.camera);
            if (signal?.aborted) return failure('CANCELLED', '截图已取消。');
            if (!validPng) return failure('INVALID_READBACK', '截图读回不是尺寸匹配的 PNG。');
            const after = context(host);
            if (!after.ok || !samePublication(current.stamp, stamp) || !samePublication(stamp, after.stamp) ||
                stamp.simTick < current.stamp.simTick || stamp.simTick > after.stamp.simTick) {
              return failure('STALE_VIEW', '截图期间场景已变化，请重新取景。');
            }
            const capture: SceneReviewCapture = Object.freeze({ requestId, stamp, frameId: frame.frameId,
              camera: actual.camera, cameraKey: actual.key, png: frame.png });
            completedCaptures.add(capture);
            return { ok: true, capture };
          } catch {
            return signal?.aborted ? failure('CANCELLED', '截图已取消。') : failure('CAPTURE_FAILED', '原生截图读取失败，请重试。');
          } finally {
            capturing = false;
          }
        },

        compare(a, b) {
          if (!completedCaptures.has(a) || !completedCaptures.has(b) || a === b) {
            return failure('INVALID_INPUT', '请选择两个已经完成的截图。');
          }
          if (a.cameraKey !== b.cameraKey) return failure('CAMERA_MISMATCH', '两个截图的机位或投影不同。');
          return { ok: true, cameraKey: a.cameraKey, a, b };
        },
      };
    },
  };
}
