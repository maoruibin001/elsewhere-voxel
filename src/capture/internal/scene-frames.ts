import type { CameraMetadata, FrameMetadata } from '../../contracts/capture.ts';
import type { CaptureChannelSource, EncodedCaptureChannel } from '../../contracts/services/capture.ts';
import type { WorkerPool } from '../../contracts/workers.ts';
import { frameMismatch } from './frame-identity.ts';
import type { ScenePngPixels } from './scene-png-worker.ts';

const displayFormats = new Set(['rgba8unorm', 'bgra8unorm', 'rgba8unorm-srgb', 'bgra8unorm-srgb']);

/** I-private input used by the render-capture fixture until C freezes I-01. */
export interface SceneRaster {
  readonly camera: CameraMetadata;
  readonly rendererFrameId: number;
  readonly deviceGeneration: number;
  readonly graphGeneration: number;
  readonly colorSpace: 'srgb';
  readonly format: 'rgba8unorm' | 'bgra8unorm' | 'rgba8unorm-srgb' | 'bgra8unorm-srgb';
  readonly bytesPerRow: number;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

function checkFrame(frame: FrameMetadata, sample: SceneRaster) {
  const { camera, rendererFrameId, deviceGeneration, graphGeneration, format, colorSpace, bytesPerRow, bytes } = sample;
  const mismatch = frameMismatch(frame, camera);
  if (mismatch) throw new Error(`Scene camera mismatched ${mismatch}`);
  const { intrinsics: { fx, fy, cx, cy }, cameraToWorld, nearMeters, farMeters } = camera;
  if (cameraToWorld.length !== 16 || !cameraToWorld.every(Number.isFinite) ||
      ![fx, fy, cx, cy, nearMeters, farMeters].every(Number.isFinite) ||
      fx <= 0 || fy <= 0 || nearMeters <= 0 || farMeters <= nearMeters) {
    throw new Error('Invalid scene camera calibration');
  }
  if (!Number.isSafeInteger(rendererFrameId) || rendererFrameId < 1 ||
      ![deviceGeneration, graphGeneration].every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw new Error('Invalid scene renderer receipt identity');
  }
  if (colorSpace !== 'srgb' || !displayFormats.has(format)) throw new Error('Expected sRGB display readback');

  const { width, height } = frame;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > 1920 || height > 1080 || !Number.isSafeInteger(bytesPerRow) ||
      bytesPerRow < width * 4 || bytesPerRow - width * 4 > 255) {
    throw new Error('Invalid scene readback dimensions or alignment');
  }
  const minBytes = bytesPerRow * (height - 1) + width * 4;
  if (bytes.byteLength < minBytes || bytes.byteLength > bytesPerRow * height) {
    throw new Error('Invalid scene readback byte length');
  }
}

export function createSceneEncoder(workers: WorkerPool, workerScript: URL) {
  const text = new TextEncoder();

  function pair(source: { sample(frame: FrameMetadata): Promise<SceneRaster> }): Readonly<Record<'rgb' | 'camera', CaptureChannelSource>> {
    type Pair = Readonly<Record<'rgb' | 'camera', EncodedCaptureChannel>>;
    let current: { readonly frame: FrameMetadata; readonly result: Promise<Pair> } | undefined;
    let lastRendererFrame = 0;
    let deviceGeneration: number | undefined;
    let busy = false;
    let failed = false;

    async function encode(frame: FrameMetadata, sameEpisode: boolean): Promise<Pair> {
      const sample = await source.sample(frame);
      checkFrame(frame, sample);
      if (sameEpisode && (sample.rendererFrameId <= lastRendererFrame || sample.deviceGeneration !== deviceGeneration)) {
        throw new Error('Scene capture reused a renderer frame or changed its device generation');
      }
      const png = await workers.submit<ScenePngPixels, ArrayBuffer>({
        script: workerScript,
        payload: {
          width: frame.width, height: frame.height, bytesPerRow: sample.bytesPerRow,
          bgra: sample.format.startsWith('bgra'), bytes: sample.bytes,
        },
        transfer: [sample.bytes.buffer],
      });
      const header = new DataView(png);
      if (header.byteLength < 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
          header.getUint32(16) !== frame.width || header.getUint32(20) !== frame.height) {
        throw new Error('Scene PNG output does not match the requested frame');
      }
      const cameraJsonl = JSON.stringify({
        ...sample.camera,
        renderer: { frameId: sample.rendererFrameId, deviceGeneration: sample.deviceGeneration, graphGeneration: sample.graphGeneration },
      }) + '\n';
      lastRendererFrame = sample.rendererFrameId;
      deviceGeneration = sample.deviceGeneration;
      return {
        rgb: { metadata: { ...frame, channel: 'rgb', encoding: 'png' }, bytes: new Uint8Array(png) },
        camera: { metadata: { ...frame, channel: 'camera', encoding: 'jsonl' }, bytes: text.encode(cameraJsonl) },
      };
    }

    function capturePair(frame: FrameMetadata): Promise<Pair> {
      if (current && !frameMismatch(current.frame, frame)) return current.result;
      if (busy) return Promise.reject(new Error('Scene capture is busy with another frame'));
      const sameEpisode = current?.frame.episodeId === frame.episodeId && current.frame.candidateId === frame.candidateId;
      if (sameEpisode && current && (failed || frame.frameId !== current.frame.frameId + 1 ||
          frame.simTick <= current.frame.simTick || frame.worldRevision < current.frame.worldRevision ||
          frame.width !== current.frame.width || frame.height !== current.frame.height)) {
        return Promise.reject(new Error('Scene capture requires the next frame of a healthy episode at matching dimensions'));
      }
      // Copy the identity before awaiting the source, which may pause on the GPU queue.
      const identity = { ...frame };
      busy = true;
      failed = false;
      const result = encode(identity, sameEpisode).catch(error => {
        failed = true;
        throw error;
      }).finally(() => { busy = false; });
      current = { frame: identity, result };
      return result;
    }

    return {
      rgb: { async capture(frame) { return (await capturePair(frame)).rgb; } },
      camera: { async capture(frame) { return (await capturePair(frame)).camera; } },
    };
  }

  return { pair };
}
