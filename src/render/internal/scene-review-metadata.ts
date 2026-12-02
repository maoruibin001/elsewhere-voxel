import type { SceneReviewCamera, SceneReviewStamp } from '../../contracts/services/scene-review.ts';
import type { Vec3 } from '../../contracts/world.ts';

const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const pngEnd = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130] as const;
const maxCaptureDimension = 16_384;

export function finitePoint(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 &&
    Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2]);
}

export function fixedPoint(value: Vec3): Vec3 {
  return Object.freeze([value[0], value[1], value[2]] as const);
}

export function nonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function validIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 192 && value === value.trim() &&
    !/[\u0000-\u001f\u007f]/u.test(value);
}

export function normalizeReviewStamp(value: SceneReviewStamp): SceneReviewStamp | null {
  if (!value || !validIdentifier(value.candidateId) || !validIdentifier(value.worldId) ||
      !nonnegativeInteger(value.sessionEpoch) || value.sessionEpoch === 0 || !nonnegativeInteger(value.worldRevision) ||
      !nonnegativeInteger(value.simTick)) return null;
  const { candidateId, worldId, sessionEpoch, worldRevision, simTick } = value;
  return Object.freeze({ candidateId, worldId, sessionEpoch, worldRevision, simTick });
}

export function samePublication(left: SceneReviewStamp, right: SceneReviewStamp): boolean {
  return left.candidateId === right.candidateId && left.worldId === right.worldId &&
    left.sessionEpoch === right.sessionEpoch && left.worldRevision === right.worldRevision;
}

export function normalizeReviewCamera(value: SceneReviewCamera) {
  if (!value || !finitePoint(value.positionMeters) || !Array.isArray(value.orientation) || value.orientation.length !== 4 ||
      !nonnegativeInteger(value.width) || value.width === 0 || value.width > maxCaptureDimension ||
      !nonnegativeInteger(value.height) || value.height === 0 || value.height > maxCaptureDimension) return null;
  const { positionMeters, orientation, verticalFovRadians, nearMeters, farMeters, width, height } = value;
  const magnitude = Math.hypot(...orientation);
  if (!Number.isFinite(magnitude) || Math.abs(magnitude - 1) > 1e-4 ||
      !(verticalFovRadians > 0 && verticalFovRadians < Math.PI) || !(nearMeters > 0 && farMeters > nearMeters)) return null;

  // A quaternion and its negation describe the same camera. Projection keys use the SDK's float32 precision.
  const sign = (orientation.find(component => component !== 0) ?? 1) < 0 ? -1 : 1;
  const projection = [...positionMeters, ...orientation.map(component => sign * component / magnitude),
    verticalFovRadians, nearMeters, farMeters].map(Math.fround);
  if (!projection.every(Number.isFinite) || projection[8]! <= 0 || projection[9]! <= projection[8]!) return null;
  const camera: SceneReviewCamera = Object.freeze({ positionMeters: fixedPoint(positionMeters),
    orientation: Object.freeze([orientation[0], orientation[1], orientation[2], orientation[3]] as const),
    verticalFovRadians, nearMeters, farMeters, width, height });
  return { camera, key: JSON.stringify([width, height, ...projection]) };
}

export async function matchesReviewPng(png: Blob, camera: SceneReviewCamera): Promise<boolean> {
  if (!(png instanceof Blob) || png.type !== 'image/png' || png.size < 57) return false;
  const [headerBuffer, endBuffer] = await Promise.all([png.slice(0, 24).arrayBuffer(), png.slice(-12).arrayBuffer()]);
  const header = new Uint8Array(headerBuffer);
  const end = new Uint8Array(endBuffer);
  const fields = new DataView(headerBuffer);
  return pngSignature.every((byte, index) => header[index] === byte) && fields.getUint32(8) === 13 &&
    fields.getUint32(12) === 0x49484452 && fields.getUint32(16) === camera.width && fields.getUint32(20) === camera.height &&
    pngEnd.every((byte, index) => end[index] === byte);
}
