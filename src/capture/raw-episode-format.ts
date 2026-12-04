import type { FrameDomainObservation } from '@forgeax/engine/render';
import type { CameraMetadata, FrameMetadata } from '../contracts/capture.ts';
import { frameMismatch } from './internal/frame-identity.ts';

export interface RawEpisodeIdMap {
  readonly instance: Readonly<Record<number, string>>;
  readonly part: Readonly<Record<number, string>>;
  readonly semantic: Readonly<Record<number, string>>;
}

export interface RawEpisodePlan {
  readonly candidateId: string;
  readonly episodeId: string;
  readonly width: number;
  readonly height: number;
  readonly startTick: number;
  readonly worldRevision: number;
  readonly frameCount: number;
  readonly liveBurst?: true;
}

export interface RawCaptureReceipt {
  readonly frameId: number;
  readonly deviceGeneration: number;
  readonly graphGeneration: number;
}

export interface RawStructurePreparationReceipt extends RawCaptureReceipt {
  readonly transitionRevision: number;
  readonly admittedTick: number;
  /** Null is reserved for restoring the initial snapshot before the first input tick. */
  readonly requestId: string | null;
}

export interface RawMaterialPreparationReceipt extends RawCaptureReceipt {
  readonly transitionRevision: number;
  readonly admittedTick: number;
  readonly requestId: string;
  readonly presentation: 'pending' | 'ready';
}

type AttachmentMetadata = FrameDomainObservation['metadata'];
type RawAttachment = { readonly metadata: AttachmentMetadata; readonly bytes: Uint8Array };
type Ids = Readonly<Record<keyof RawEpisodeIdMap, number>>;

export interface RawEntityBinding {
  readonly entityKey: number;
  readonly ids: Ids;
  readonly draws?: readonly { readonly drawItemIndex: number; readonly part: number; readonly semantic: number }[];
}

export interface RawFrameBindings {
  readonly frame: FrameMetadata;
  readonly receipt: RawCaptureReceipt & { readonly readbackIdentity: number };
  readonly entries: readonly RawEntityBinding[];
}

export interface RawEpisodeFrame {
  readonly camera: CameraMetadata;
  readonly projectionMatrix: readonly number[];
  readonly receipt: RawCaptureReceipt;
  readonly rgb: RawAttachment & { readonly colorSpace: 'srgb' };
  readonly depth: RawAttachment;
  readonly temporal: RawAttachment;
  readonly visible: RawAttachment & { readonly records: Uint32Array };
  readonly bindings: RawFrameBindings;
}

export interface RawFrameIndex {
  readonly camera: CameraMetadata;
  readonly projectionMatrix: readonly number[];
  readonly receipt: RawCaptureReceipt;
  readonly rgb: AttachmentMetadata;
  readonly colorSpace: 'srgb';
  readonly depth: AttachmentMetadata;
  readonly temporal: AttachmentMetadata;
  readonly visible: AttachmentMetadata;
  readonly bindings: RawFrameBindings;
}

export const rawFrameFiles = ['rgb.bin', 'depth.bin', 'temporal.bin', 'visible.bin', 'records.bin'] as const;
export const rawGpuCapacity = 2;
export const rawEpisodeCapacity = 4;
export const rawMetadataLimit = 1024 * 1024;
export const rawRecordsLimit = 8 * 1024 * 1024;
export const rawAttachmentLimit = 40 * 1024 * 1024;
export const rawBurstFrameLimit = 8;
export const rawBurstBytesLimit = 256 * 1024 * 1024;
export const rawBurstMetadataLimit = 256 * 1024;
export const rawBurstRecordsLimit = 512 * 1024;
export const rawBurstPayloadLimits = [4, 4, 8, 16].map(bytes => 1280 * 720 * bytes).concat(rawBurstRecordsLimit);

export function validateRawEpisodePlan(plan: RawEpisodePlan): void {
  const { width, height, frameCount, startTick, worldRevision, candidateId, episodeId } = plan;
  if (!/^[a-f0-9]{40}$/.test(candidateId) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(episodeId) ||
      !Number.isInteger(width) || width < 1 || width > 1920 || !Number.isInteger(height) || height < 1 || height > 1080 ||
      !Number.isInteger(frameCount) || frameCount < 1 || frameCount > 60 || !Number.isSafeInteger(startTick) || startTick < 0 ||
      !Number.isSafeInteger(startTick + frameCount * 2) || !Number.isSafeInteger(worldRevision) || worldRevision < 0) {
    throw new Error('Invalid raw episode identity, dimension, fixed clock, or frame count');
  }
  if (plan.liveBurst !== undefined && (plan.liveBurst !== true || width !== 1280 || height !== 720 || frameCount > rawBurstFrameLimit)) {
    throw new Error('Raw live burst requires 1280×720 and at most eight frames');
  }
}

export function expectedRawFrame(plan: RawEpisodePlan, frameId: number): FrameMetadata {
  const { candidateId, episodeId, width, height, worldRevision, startTick } = plan;
  return { candidateId, episodeId, width, height, worldRevision, frameId, simTick: startTick + 2 - startTick % 2 + frameId * 2 };
}

export function rawFramePrefix(frameId: number): string {
  return 'frames/' + String(frameId).padStart(8, '0') + '/';
}

export function indexRawFrame(frame: RawEpisodeFrame): RawFrameIndex {
  return {
    camera: frame.camera, projectionMatrix: frame.projectionMatrix, receipt: frame.receipt,
    rgb: frame.rgb.metadata, colorSpace: frame.rgb.colorSpace, depth: frame.depth.metadata,
    temporal: frame.temporal.metadata, visible: frame.visible.metadata, bindings: frame.bindings,
  };
}

const attachmentFields = [
  ['rgb', ['bgra8unorm', 'rgba8unorm', 'bgra8unorm-srgb', 'rgba8unorm-srgb'], 4],
  ['depth', ['r32float'], 4], ['temporal', ['rgba16float'], 8], ['visible', ['rgba32uint'], 16],
] as const;

export function validateRawFrame(expected: FrameMetadata, frame: RawFrameIndex, sizes: readonly number[]): void {
  if (frameMismatch(expected, frame.camera) || frameMismatch(expected, frame.bindings.frame)) {
    throw new Error('Raw capture camera or binding frame does not match the expected fixed tick');
  }
  const { frameId, deviceGeneration, graphGeneration } = frame.receipt;
  if (!Number.isSafeInteger(frameId) || frameId < 1 || !Number.isSafeInteger(deviceGeneration) || deviceGeneration < 0 ||
      !Number.isSafeInteger(graphGeneration) || graphGeneration < 0 || frame.colorSpace !== 'srgb') {
    throw new Error('Invalid raw capture receipt or color space');
  }
  const identities = new Set<number>();
  for (const [index, [channel, formats, pixelBytes]] of attachmentFields.entries()) {
    const meta = frame[channel];
    const format: readonly string[] = formats;
    const { width, height, bytesPerRow, readbackIdentity } = meta;
    if (meta.frameId !== frameId || meta.deviceGeneration !== deviceGeneration || meta.graphGeneration !== graphGeneration ||
        meta.backendId !== 'webgpu' || !format.includes(meta.format) || width !== expected.width || height !== expected.height ||
        !Number.isSafeInteger(readbackIdentity) || readbackIdentity < 1 || identities.has(readbackIdentity) ||
        !Number.isInteger(bytesPerRow) || bytesPerRow < width * pixelBytes || bytesPerRow > width * pixelBytes + 255 ||
        bytesPerRow % pixelBytes !== 0 || sizes[index] < (height - 1) * bytesPerRow + width * pixelBytes ||
        sizes[index] > height * bytesPerRow || sizes[index] > rawAttachmentLimit) {
      throw new Error('Raw ' + channel + ' readback does not match the frame receipt or layout');
    }
    identities.add(readbackIdentity);
  }
  const binding = frame.bindings.receipt;
  if (binding.frameId !== frameId || binding.deviceGeneration !== deviceGeneration || binding.graphGeneration !== graphGeneration ||
      binding.readbackIdentity !== frame.visible.readbackIdentity || !Array.isArray(frame.bindings.entries) ||
      sizes.length !== 5 || sizes[4] % 64 !== 0 || sizes[4] > rawRecordsLimit) {
    throw new Error('Invalid same-receipt stable binding snapshot or visible-surface record bytes');
  }
  const p = frame.projectionMatrix;
  const { intrinsics, nearMeters, farMeters, cameraToWorld } = frame.camera;
  if (p.length !== 16 || !p.every(Number.isFinite) || cameraToWorld.length !== 16 || !cameraToWorld.every(Number.isFinite) ||
      ![intrinsics.fx, intrinsics.fy, intrinsics.cx, intrinsics.cy, nearMeters, farMeters].every(Number.isFinite) ||
      nearMeters <= 0 || farMeters <= nearMeters || p[10] <= 0 || p[14] <= 0 || p[11] !== -1 || p[15] !== 0 ||
      intrinsics.fx <= 0 || intrinsics.fy <= 0 || Math.abs(intrinsics.fx - p[0] * expected.width / 2) > .01 ||
      Math.abs(intrinsics.fy - p[5] * expected.height / 2) > .01 ||
      Math.abs(intrinsics.cx - (1 - p[8]) * expected.width / 2) > .01 ||
      Math.abs(intrinsics.cy - (1 + p[9]) * expected.height / 2) > .01 ||
      Math.abs(nearMeters - p[14] / (1 + p[10])) > Math.max(nearMeters * 1e-4, 1e-7) ||
      Math.abs(farMeters - p[14] / p[10]) > farMeters * 1e-4) {
    throw new Error('Raw capture requires a matching calibrated reverse-Z perspective camera');
  }
}

export function rawTarHeader(name: string, bytes: number): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(512);
  const text = new TextEncoder();
  header.set(text.encode(name), 0);
  header.set(text.encode('0000644\0' + '0000000\0' + '0000000\0'), 100);
  header.set(text.encode(bytes.toString(8).padStart(11, '0') + '\0' + '00000000000\0'), 124);
  header.fill(32, 148, 156);
  header[156] = 48;
  header.set(text.encode('ustar\0' + '00'), 257);
  const sum = header.reduce((total, value) => total + value, 0);
  header.set(text.encode(sum.toString(8).padStart(6, '0') + '\0 '), 148);
  return header;
}
