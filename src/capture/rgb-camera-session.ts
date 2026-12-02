import type { FrameMetadata } from '../contracts/capture.ts';
import type { CaptureService, EncodedCaptureChannel } from '../contracts/services/capture.ts';
import { sceneCaptureCapacity } from './internal/scene-frames.ts';

interface SessionOptions {
  readonly capture: CaptureService;
  readonly candidateId: string;
  readonly episodeId: string;
  readonly width: number;
  readonly height: number;
  readonly startTick: number;
  readonly frameCount: number;
}

interface Sample {
  readonly rgb: EncodedCaptureChannel;
  readonly camera: EncodedCaptureChannel;
}

const frameTickStride = 2;
const sampleLimit = 60;
const storedBytesLimit = 32 * 1024 * 1024;

/** Short 30 fps diagnostic on a 60 Hz clock. The host owns motion, drawing and episode output. */
export function createRgbCameraSession(options: SessionOptions) {
  const { capture, candidateId, episodeId, width, height, startTick, frameCount } = options;
  if (!candidateId || !episodeId || !Number.isSafeInteger(startTick) || startTick < 0 ||
      !Number.isSafeInteger(frameCount) || frameCount < 1 || frameCount > sampleLimit ||
      !Number.isSafeInteger(width) || width < 1 || width > 1920 ||
      !Number.isSafeInteger(height) || height < 1 || height > 1080 ||
      !Number.isSafeInteger(startTick + frameCount * frameTickStride)) {
    throw new RangeError('Invalid RGB and camera session parameters');
  }
  const channels = capture.channels();
  if (!channels.includes('rgb') || !channels.includes('camera')) {
    throw new Error('RGB and camera capture channels are unavailable');
  }

  const samples: Sample[] = [];
  let storedBytes = 0;
  let scheduled = 0;
  let completed = 0;
  let nextTick = startTick + frameTickStride - startTick % frameTickStride;
  let pending = 0;
  let finished = false;
  let resolveResult!: (value: readonly Sample[]) => void;
  let rejectResult!: (reason: Error) => void;
  const result = new Promise<readonly Sample[]>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });

  function fail(reason: unknown) {
    if (finished) return;
    finished = true;
    samples.length = 0;
    rejectResult(reason instanceof Error ? reason : new Error(String(reason)));
  }

  function advance(simTick: number, worldRevision: number): boolean {
    if (finished || scheduled === frameCount) return false;
    if (!Number.isSafeInteger(simTick) || simTick < startTick ||
        !Number.isSafeInteger(worldRevision) || worldRevision < 0) {
      fail(new Error('The game supplied an invalid capture tick or revision'));
      return false;
    }
    if (simTick < nextTick) return false;
    if (simTick > nextTick) {
      fail(new Error(`Missed RGB and camera capture tick ${nextTick}`));
      return false;
    }
    if (pending >= sceneCaptureCapacity) {
      fail(new Error(`RGB and camera capture queue is full at tick ${nextTick}`));
      return false;
    }

    const frame: FrameMetadata = { candidateId, episodeId, width, height, frameId: scheduled, simTick, worldRevision };
    const requests = [];
    try {
      // Start synchronously. The first source call owns the draw at this simulation tick.
      requests.push(capture.capture('rgb', frame));
      requests.push(capture.capture('camera', frame));
    } catch (error) {
      void Promise.allSettled(requests);
      fail(error);
      return false;
    }
    scheduled++;
    nextTick += frameTickStride;
    pending++;

    void Promise.all(requests).then(([rgb, camera]) => {
      if (finished) return;
      pending--;
      if (!rgb || rgb.metadata.encoding !== 'png' || !camera || camera.metadata.encoding !== 'jsonl') {
        fail(new Error(`RGB or camera readback was unavailable at tick ${simTick}`));
        return;
      }
      storedBytes += rgb.bytes.byteLength + camera.bytes.byteLength;
      if (storedBytes > storedBytesLimit) {
        fail(new Error('RGB and camera diagnostic exceeded its in-memory limit'));
        return;
      }
      samples[frame.frameId] = { rgb, camera };
      completed++;
      if (completed === frameCount) {
        finished = true;
        resolveResult(samples);
      }
    }, fail);
    return true;
  }

  return { advance, result, cancel: (reason: string) => fail(new Error(reason)) };
}
