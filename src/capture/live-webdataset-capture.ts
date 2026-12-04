import type { FrameMetadata } from '../contracts/capture.ts';
import {
  indexRawFrame, rawEpisodeCapacity, rawGpuCapacity, rawMetadataLimit, rawRecordsLimit, validateRawFrame,
  type RawEpisodeFrame,
} from './raw-episode-format.ts';
import { packReplayFrame } from './replay-frame-wire.ts';

export const liveWidth = 1280;
export const liveHeight = 720;
export const liveFrameLimit = 18_000;
export const liveFrameTimeoutMs = 15_000;
export const liveWireLimit = 4 + rawMetadataLimit + rawRecordsLimit +
  liveHeight * [4, 4, 8, 16].reduce((sum, pixelBytes) =>
    sum + liveWidth * pixelBytes + Math.floor(255 / pixelBytes) * pixelBytes, 0);
export const liveSessionPath = /^\/capture-live-[0-9a-f]{32}$/;

export interface LiveCapturePlan {
  readonly candidateId: string;
  readonly episodeId: string;
  readonly firstTick: number;
  readonly frameCount: number;
}

export function isLiveCapturePlan(value: unknown): value is LiveCapturePlan {
  if (!value || typeof value !== 'object') return false;
  const { candidateId, episodeId, firstTick, frameCount } = value as LiveCapturePlan;
  return typeof candidateId === 'string' && /^[a-f0-9]{40}$/.test(candidateId) &&
    typeof episodeId === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(episodeId) &&
    Number.isSafeInteger(firstTick) && firstTick >= 2 && firstTick % 2 === 0 &&
    Number.isSafeInteger(frameCount) && frameCount >= 1 && frameCount <= liveFrameLimit &&
    Number.isSafeInteger(firstTick + 2 * (frameCount - 1));
}

export function isLiveCaptureOrigin(origin: string): boolean {
  return /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin) && Number(origin.split(':').at(-1)) <= 65535;
}

export interface LiveCaptureProgress {
  readonly stage: 'gpu-start' | 'gpu-settled' | 'upload-start' | 'upload-acked';
  readonly simTick: number;
  readonly gpuPending: number;
  readonly pending: number;
  readonly wireBytes?: number;
}

interface LiveCaptureOptions extends LiveCapturePlan {
  readonly sessionPath: string;
  /** Submit the draw synchronously, before returning the GPU readback promise. */
  sample(frame: FrameMetadata): Promise<RawEpisodeFrame>;
  onProgress?(event: LiveCaptureProgress): void;
}

function asError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}

/** A bounded live recording at the current game's fixed clock. All ACKs are provisional. */
export async function openLiveWebDatasetCapture(options: LiveCaptureOptions) {
  const { sessionPath, candidateId, episodeId, firstTick, frameCount } = options;
  const origin = globalThis.location?.origin;
  const plan = { candidateId, episodeId, firstTick, frameCount };
  if (!origin || !isLiveCaptureOrigin(origin) || !liveSessionPath.test(sessionPath) || !isLiveCapturePlan(plan) ||
      new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) {
    throw new Error('Live capture requires a valid same-origin loopback 720p30 session and a little-endian host');
  }
  const endpoint = origin + sessionPath;
  const controller = new AbortController();
  function post(route: string, body: BodyInit | undefined, type: string, signal: AbortSignal) {
    return fetch(endpoint + route, { method: 'POST', mode: 'same-origin', redirect: 'error',
      credentials: 'omit', cache: 'no-store', headers: { 'Content-Type': type }, body, signal });
  }
  let abortSent = false;
  function abortServer() {
    if (abortSent) return;
    abortSent = true;
    void post('/abort', undefined, 'application/octet-stream', AbortSignal.timeout(liveFrameTimeoutMs)).catch(() => {});
  }
  try {
    const response = await post('/start', JSON.stringify(plan), 'application/json', AbortSignal.timeout(liveFrameTimeoutMs));
    if (response.status !== 204) throw new Error('Live capture session was rejected: HTTP ' + response.status);
  } catch (error) {
    abortServer();
    throw error;
  }

  let started = 0;
  let acked = 0;
  let gpuPending = 0;
  let nextTick = firstTick;
  let writer: Promise<void> = Promise.resolve();
  let complete = false;
  let resolveFrames!: () => void;
  let rejectFrames!: (error: Error) => void;
  let watchdog: AbortSignal | undefined;
  const framesWritten = new Promise<void>((resolve, reject) => { resolveFrames = resolve; rejectFrames = reject; });
  void framesWritten.catch(() => {});

  function fail(reason: unknown) {
    if (complete) return;
    complete = true;
    const error = asError(reason);
    watchdog?.removeEventListener('abort', timedOut);
    controller.abort(error);
    rejectFrames(error);
    abortServer();
  }

  function timedOut() {
    fail(new Error('Live capture timed out waiting for a staged frame ACK'));
  }

  function refreshTimeout() {
    watchdog?.removeEventListener('abort', timedOut);
    watchdog = AbortSignal.timeout(liveFrameTimeoutMs);
    watchdog.addEventListener('abort', timedOut, { once: true });
  }

  function observe(stage: LiveCaptureProgress['stage'], tick: number, wireBytes?: number) {
    try { options.onProgress?.({ stage, simTick: tick, gpuPending, pending: started - acked, wireBytes }); }
    catch { /* Telemetry does not participate in capture. */ }
  }

  function advance(simTick: number, worldRevision: number): boolean {
    if (complete || started === frameCount) return false;
    if (!Number.isSafeInteger(simTick) || simTick < 0 || !Number.isSafeInteger(worldRevision) || worldRevision < 0) {
      fail(new Error('Invalid live capture tick or world revision'));
      return false;
    }
    if (simTick < nextTick) return false;
    if (simTick !== nextTick || gpuPending >= rawGpuCapacity || started - acked >= rawEpisodeCapacity) {
      const detail = simTick !== nextTick ? 'Missed live capture tick'
        : gpuPending >= rawGpuCapacity ? 'Live GPU queue full at tick' : 'Live sink backpressure at tick';
      fail(new Error(detail + ' ' + nextTick));
      return false;
    }

    const frameId = started++;
    nextTick += 2;
    const expected: FrameMetadata = { candidateId, episodeId, frameId, simTick, worldRevision, width: liveWidth, height: liveHeight };
    gpuPending++;
    observe('gpu-start', simTick);
    let raw: Promise<RawEpisodeFrame>;
    try {
      raw = options.sample(expected).finally(() => {
        gpuPending--;
        observe('gpu-settled', simTick);
      }).then(sample => {
        if (complete) throw controller.signal.reason;
        const attachments = [sample.rgb.bytes, sample.depth.bytes, sample.temporal.bytes, sample.visible.bytes, sample.visible.records];
        if (new Set(attachments.map(view => view.buffer)).size !== attachments.length ||
          attachments.some(view => !(view.buffer instanceof ArrayBuffer) || view.byteOffset !== 0 ||
          view.byteLength !== view.buffer.byteLength)) {
          throw new Error('Live capture requires independently owned attachment buffers');
        }
        validateRawFrame(expected, indexRawFrame(sample), attachments.map(view => view.byteLength));
        return sample;
      });
    } catch (error) {
      gpuPending--;
      fail(error);
      return false;
    }
    void raw.catch(fail);
    writer = writer.then(async () => {
      const frame = await raw;
      if (complete) return;
      const packet = packReplayFrame(frame);
      if (packet.size > liveWireLimit) throw new Error('Live frame exceeded its wire byte budget');
      observe('upload-start', simTick, packet.size);
      const response = await post('/frames/' + frameId, packet, 'application/octet-stream', controller.signal);
      if (response.status !== 204) throw new Error('Live capture frame ' + frameId + ' was rejected: HTTP ' + response.status);
      if (complete) return;
      acked++;
      observe('upload-acked', simTick, packet.size);
      if (acked === frameCount) {
        complete = true;
        watchdog?.removeEventListener('abort', timedOut);
        resolveFrames();
      } else refreshTimeout();
    }).catch(fail);
    return true;
  }

  refreshTimeout();
  return { advance, framesWritten, cancel(reason: string) {
    if (complete) abortServer();
    else fail(new Error(reason));
  } };
}
