import type { FrameMetadata } from '../../contracts/capture.ts';
import type { EncodedCaptureChannel, SceneCaptureEncoder, SceneCaptureFrame, SceneCaptureSource } from '../../contracts/services/capture.ts';
import type { WorkerPool } from '../../contracts/workers.ts';
import { frameMismatch } from './frame-identity.ts';
import type { ScenePngPixels } from './scene-png-worker.ts';

const displayFormats = new Set(['rgba8unorm', 'bgra8unorm', 'rgba8unorm-srgb', 'bgra8unorm-srgb']);
export const sceneCaptureCapacity = 2;

function checkFrame(frame: FrameMetadata, sample: SceneCaptureFrame) {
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

export function createSceneEncoder(workers: WorkerPool, workerScript: URL): SceneCaptureEncoder {
  const text = new TextEncoder();

  function pair(source: SceneCaptureSource): ReturnType<SceneCaptureEncoder['pair']> {
    type Pair = Readonly<Record<'rgb' | 'camera', EncodedCaptureChannel>>;
    type Request = { readonly frame: FrameMetadata; readonly result: Promise<Pair> };
    let current: Request | undefined;
    let previous: Request | undefined;
    let lastRendererFrame = 0;
    let deviceGeneration: number | undefined;
    let unfinished = 0;
    let encodeTail = Promise.resolve();
    let failed = false;

    async function encode(frame: FrameMetadata, sample: SceneCaptureFrame): Promise<Pair> {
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
      return {
        rgb: { metadata: { ...frame, channel: 'rgb', encoding: 'png' }, bytes: new Uint8Array(png) },
        camera: { metadata: { ...frame, channel: 'camera', encoding: 'jsonl' }, bytes: text.encode(cameraJsonl) },
      };
    }

    async function readFrame(frame: FrameMetadata): Promise<SceneCaptureFrame> {
      try {
        return await source.sample(frame);
      } catch (error) {
        failed = true;
        throw error;
      }
    }

    function queueFrame(frame: FrameMetadata, sameEpisode: boolean): Promise<Pair> {
      // Start reading at the requested tick, then reserve the validation and encoding order now.
      const readback = readFrame(frame);
      const completion = encodeTail.then(async () => {
        const sample = await readback;
        if (failed) throw new Error('Scene capture episode failed before PNG encoding');
        checkFrame(frame, sample);
        if (sameEpisode && (sample.rendererFrameId <= lastRendererFrame || sample.deviceGeneration !== deviceGeneration)) {
          throw new Error('Scene capture reused a renderer frame or changed its device generation');
        }
        lastRendererFrame = sample.rendererFrameId;
        deviceGeneration = sample.deviceGeneration;
        const pair = await encode(frame, sample);
        if (failed) throw new Error('Scene capture episode failed while encoding PNG');
        return pair;
      }).catch(error => {
        failed = true;
        throw error;
      }).finally(() => { unfinished--; });
      encodeTail = completion.then(() => {}, () => {});
      // Surface GPU errors immediately even if this frame was waiting for an earlier encode.
      // The occupied slot is only released by the ordered completion above.
      return Promise.all([readback, completion]).then(([, pair]) => pair);
    }

    function capturePair(frame: FrameMetadata): Promise<Pair> {
      if (current && !frameMismatch(current.frame, frame)) return current.result;
      if (previous && !frameMismatch(previous.frame, frame)) return previous.result;
      const sameEpisode = current?.frame.episodeId === frame.episodeId && current.frame.candidateId === frame.candidateId;
      if (!sameEpisode && unfinished) {
        return Promise.reject(new Error('Scene capture is still finishing a previous episode'));
      }
      if (sameEpisode && current && (failed || frame.frameId !== current.frame.frameId + 1 ||
          frame.simTick <= current.frame.simTick || frame.worldRevision < current.frame.worldRevision ||
          frame.width !== current.frame.width || frame.height !== current.frame.height)) {
        return Promise.reject(new Error('Scene capture requires the next frame of a healthy episode at matching dimensions'));
      }
      if (unfinished >= sceneCaptureCapacity) {
        failed = true;
        return Promise.reject(new Error(`Scene capture queue is full at tick ${frame.simTick}`));
      }
      // Copy the identity before awaiting the source, which may pause on the GPU queue.
      const identity = { ...frame };
      unfinished++;
      if (!sameEpisode) failed = false;
      const result = queueFrame(identity, sameEpisode);
      previous = sameEpisode ? current : undefined;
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
