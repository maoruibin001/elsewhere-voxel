import type { FrameChannelMetadata, FrameMetadata } from '../capture.ts';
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

export const CaptureService = defineService<CaptureService>('capture@1');
export const CaptureChannels = defineRegistry<string, CaptureChannelSource>('capture-channels@1');
