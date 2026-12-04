import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tickForFrame, validateEpisode, type CaptureEpisode } from '../../src/capture/internal/episode.ts';
import {
  isLiveCaptureOrigin, isLiveCapturePlan, liveFrameTimeoutMs, liveHeight, liveWidth, liveWireLimit,
} from '../../src/capture/live-webdataset-capture.ts';
import type { RawEpisodeIdMap } from '../../src/capture/raw-episode-format.ts';
import type { ReplayRawFrame } from '../../src/capture/replay-frame-wire.ts';
import { readBoundedUpload, readRawFrameUpload } from './read-raw-frame-upload.ts';
import { writeRawEpisodeWebDataset } from './raw-episode-webdataset.ts';
import type { ReplayEvidence } from './webdataset.ts';

interface LiveSinkOptions {
  readonly origin: string;
  readonly destination: string;
  readonly episode: CaptureEpisode;
  readonly idMap: RawEpisodeIdMap;
  readonly framesPerShard?: number;
  readonly timeouts?: { readonly startMs?: number; readonly frameMs?: number; readonly proofMs?: number };
  onProgress?(event: { readonly stage: 'packet-received' | 'frame-staged'; readonly frameId: number; readonly simTick: number }): void;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, rejectPromise) => { resolve = accept; reject = rejectPromise; });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

function reply(res: ServerResponse, status: number) {
  if (!res.destroyed && !res.writableEnded) {
    res.writeHead(status, { 'Cache-Control': 'no-store', ...(status === 204 ? {} : { Connection: 'close' }) }).end();
  }
}

function loopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::ffff:127.0.0.1';
}

/** Add the returned handler ahead of the existing loopback stage's request router. */
export function createLiveWebDatasetSink(options: LiveSinkOptions) {
  const { origin, destination, episode, idMap, framesPerShard, timeouts } = options;
  validateEpisode(episode);
  const plan = {
    candidateId: episode.candidate.candidateId, episodeId: episode.episodeId, firstTick: episode.firstTick, frameCount: episode.frameCount,
  };
  if (!isLiveCaptureOrigin(origin) || !isLiveCapturePlan(plan) || plan.candidateId !== episode.candidate.gameSha || episode.tickRateHz !== 60 ||
      episode.profile.width !== liveWidth || episode.profile.height !== liveHeight) {
    throw new Error('Expected a SHA-identified 720p30 live archive on the 60 Hz loopback stage');
  }
  const {
    startMs = 60_000, frameMs = liveFrameTimeoutMs, proofMs = 60_000,
  } = timeouts ?? {};
  if ([startMs, frameMs, proofMs].some(ms => !Number.isSafeInteger(ms) || ms < 1 || ms > 300_000)) {
    throw new Error('Invalid live capture deadline');
  }

  const host = new URL(origin).host;
  const sessionPath = '/capture-live-' + randomBytes(16).toString('hex');
  const controller = new AbortController();
  const proof = deferred<ReplayEvidence>();
  const framesWritten = deferred<void>();
  const finished = deferred<Awaited<ReturnType<typeof writeRawEpisodeWebDataset>>>();
  let nextPacket = deferred<ReplayRawFrame>();
  let active: ServerResponse | undefined;
  let nextFrame = 0;
  let startRequested = false;
  let started = false;
  let published = false;
  let deadline: ReturnType<typeof setTimeout>;

  function abort(reason: unknown) {
    if (controller.signal.aborted || published) return;
    const error = reason instanceof Error ? reason : new Error(String(reason));
    controller.abort(error);
    clearTimeout(deadline);
    if (active) reply(active, 422);
    active = undefined;
    nextPacket.reject(error);
    proof.reject(error);
    framesWritten.reject(error);
    if (!started) finished.reject(error);
  }

  function waitFor(ms: number, waitingFor: string) {
    clearTimeout(deadline);
    deadline = setTimeout(() => abort(new Error('Live capture timed out waiting for ' + waitingFor)), ms);
  }

  function observe(stage: 'packet-received' | 'frame-staged', frameId: number) {
    try { options.onProgress?.({ stage, frameId, simTick: tickForFrame(episode, frameId) }); }
    catch { /* Telemetry cannot affect production archive validation. */ }
  }

  async function* frames() {
    while (nextFrame < plan.frameCount) {
      yield await nextPacket.promise;
      controller.signal.throwIfAborted();
      const res = active!;
      active = undefined;
      nextPacket = deferred<ReplayRawFrame>();
      observe('frame-staged', nextFrame);
      nextFrame++;
      reply(res, 204);
      if (nextFrame < plan.frameCount) waitFor(frameMs, 'the next frame to be staged');
    }
    waitFor(proofMs, 'the authoritative replay proof');
    framesWritten.resolve();
  }

  async function start(req: IncomingMessage, res: ServerResponse) {
    const body = await readBoundedUpload(req, 512);
    const received: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    if (!isLiveCapturePlan(received) || received.candidateId !== plan.candidateId || received.episodeId !== plan.episodeId ||
        received.firstTick !== plan.firstTick || received.frameCount !== plan.frameCount) {
      throw new Error('Browser capture plan does not match the armed Node episode');
    }
    controller.signal.throwIfAborted();
    started = true;
    active = undefined;
    reply(res, 204);
    waitFor(frameMs, 'the first frame to be staged');
    void writeRawEpisodeWebDataset({ destination, episode, idMap, replay: proof.promise, frames: frames(),
      framesPerShard, signal: controller.signal })
      .then(index => {
        clearTimeout(deadline);
        published = true;
        finished.resolve(index);
      }, error => {
        abort(error);
        finished.reject(error);
      });
  }

  function handle(req: IncomingMessage, res: ServerResponse): boolean {
    const path = req.url ?? '';
    if (!path.startsWith(sessionPath + '/')) return false;
    if (req.method !== 'POST' || req.headers.host !== host || req.headers.origin !== origin ||
        !loopback(req.socket.localAddress) || !loopback(req.socket.remoteAddress)) {
      reply(res, 403);
      return true;
    }
    if (path === sessionPath + '/abort') {
      abort(new Error('Live capture was cancelled by the browser'));
      reply(res, 204);
      return true;
    }
    if (controller.signal.aborted || published) {
      reply(res, 410);
      return true;
    }

    if (!startRequested && path === sessionPath + '/start' && req.headers['content-type'] === 'application/json') {
      active = res;
      startRequested = true;
      res.once('close', () => { if (active === res) abort(new Error('Live start upload disconnected')); });
      void start(req, res).catch(abort);
    } else if (!active && started && nextFrame < plan.frameCount &&
        path === sessionPath + '/frames/' + nextFrame && req.headers['content-type'] === 'application/octet-stream') {
      active = res;
      res.once('close', () => { if (active === res) abort(new Error('Live frame upload disconnected before ACK')); });
      void readRawFrameUpload(req, liveWireLimit).then(frame => {
        controller.signal.throwIfAborted();
        if (frame.camera.frameId !== nextFrame) throw new Error('Live upload camera does not identify the expected frame');
        observe('packet-received', nextFrame);
        nextPacket.resolve(frame);
      }).catch(abort);
    } else {
      abort(new Error('Unexpected, concurrent, or out-of-order live capture upload'));
      reply(res, 409);
    }
    return true;
  }

  function finish(replay: ReplayEvidence) {
    if (!controller.signal.aborted && !published) {
      if (nextFrame !== plan.frameCount || replay.hashWindow?.scope !== 'authoritative-world') {
        abort(new Error('Publication requires all staged frames and an authoritative replay window'));
      } else {
        proof.resolve(replay);
      }
    }
    return finished.promise;
  }

  waitFor(startMs, 'the browser session to start');
  return { sessionPath, handle, framesWritten: framesWritten.promise, result: finished.promise, finish, abort };
}
