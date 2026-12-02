import type { CameraMetadata, FrameChannelMetadata, FrameMetadata } from '../capture.ts';
import { defineRegistry, defineService } from '../kernel.ts';

export interface EncodedCaptureChannel {
  readonly metadata: Omit<FrameChannelMetadata, 'channel'> & { readonly channel: string };
  readonly bytes: Uint8Array;
}

export interface CaptureChannelSource {
  capture(frame: FrameMetadata): Promise<EncodedCaptureChannel | null>;
}

export interface CaptureService {
  channels(): readonly string[];
  capture(channel: string, frame: FrameMetadata): Promise<EncodedCaptureChannel | null>;
}

export interface SceneCaptureFrame {
  readonly camera: CameraMetadata;
  readonly rendererFrameId: number;
  readonly deviceGeneration: number;
  readonly graphGeneration: number;
  readonly colorSpace: 'srgb';
  readonly format: 'rgba8unorm' | 'bgra8unorm' | 'rgba8unorm-srgb' | 'bgra8unorm-srgb';
  readonly bytesPerRow: number;
  /** The capture encoder owns this buffer and may transfer it to a worker. */
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export interface SceneCaptureSource {
  /** Draw and observe the same ready frame at the requested simulation tick and revision. */
  sample(frame: FrameMetadata): Promise<SceneCaptureFrame>;
}

export interface SceneCaptureEncoder {
  pair(source: SceneCaptureSource): {
    readonly rgb: CaptureChannelSource;
    readonly camera: CaptureChannelSource;
  };
}

export const CaptureService = defineService<CaptureService>('capture@1');
export const CaptureChannels = defineRegistry<string, CaptureChannelSource>('capture-channels@1');
export const SceneCaptureEncoder = defineService<SceneCaptureEncoder>('scene-capture-encoder@1');
