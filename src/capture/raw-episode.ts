import type { FrameMetadata } from '../contracts/capture.ts';
import type { RawStorageCommand, RawStorageReply } from './internal/raw-opfs-worker.ts';
import {
  expectedRawFrame, indexRawFrame, rawBurstBytesLimit, rawBurstFrameLimit, rawBurstMetadataLimit, rawBurstPayloadLimits,
  rawEpisodeCapacity, rawFrameFiles, rawFramePrefix, rawGpuCapacity, rawMetadataLimit, rawTarHeader,
  validateRawEpisodePlan, validateRawFrame,
  type RawEntityBinding, type RawEpisodeFrame, type RawEpisodeIdMap, type RawEpisodePlan,
} from './raw-episode-format.ts';

export type { RawEpisodeFrame, RawEpisodeIdMap, RawEntityBinding } from './raw-episode-format.ts';

type NamedBinding = Readonly<{
  entityKey: number; instance: string; part: string; semantic: string;
  draws?: readonly { readonly drawItemIndex: number; readonly part: string; readonly semantic: string }[];
}>;

/** Compile stable world-role names without using renderer handles to generate any ID. */
export function describeStableSurfaceBindings(named: readonly NamedBinding[]) {
  const idMap = { instance: {}, part: {}, semantic: {} } as Record<keyof RawEpisodeIdMap, Record<number, string>>;
  const text = new TextEncoder();
  const keys = new Set<number>();
  function stableId(kind: keyof RawEpisodeIdMap, name: string): number {
    if (typeof name !== 'string' || !name.trim() || name.length > 256 || name.includes('\0')) {
      throw new Error('Invalid stable ' + kind + ' name');
    }
    let hash = 2166136261;
    for (const byte of text.encode(kind + '\0' + name)) hash = Math.imul(hash ^ byte, 16777619);
    const id = (hash >>> 0) || 1;
    const previous = idMap[kind][id];
    if (previous !== undefined && previous !== name) throw new Error('Stable ' + kind + ' ID collision');
    idMap[kind][id] = name;
    return id;
  }
  const entries: RawEntityBinding[] = named.map(({ entityKey, instance, part, semantic, draws }) => {
    if (!Number.isInteger(entityKey) || entityKey < 0 || entityKey > 0xffffffff || keys.has(entityKey)) {
      throw new Error('Invalid or duplicate visible entity binding');
    }
    keys.add(entityKey);
    const drawKeys = new Set<number>();
    const drawIds = draws?.map(draw => {
      if (!Number.isInteger(draw.drawItemIndex) || draw.drawItemIndex < 0 || draw.drawItemIndex > 0xffffffff ||
          drawKeys.has(draw.drawItemIndex)) throw new Error('Invalid or duplicate visible draw binding');
      drawKeys.add(draw.drawItemIndex);
      return { drawItemIndex: draw.drawItemIndex, part: stableId('part', draw.part), semantic: stableId('semantic', draw.semantic) };
    });
    return { entityKey, ids: { instance: stableId('instance', instance), part: stableId('part', part),
      semantic: stableId('semantic', semantic) }, draws: drawIds };
  });
  return { entries, idMap };
}

interface RecordingOptions extends RawEpisodePlan {
  readonly idMap: RawEpisodeIdMap;
  onProgress?(event: RawEpisodeProgress): void;
  /** Submit the gameplay draw synchronously at invocation, before returning the readback promise. */
  sample(frame: FrameMetadata): Promise<RawEpisodeFrame>;
}

export interface RawEpisodeProgress {
  readonly stage: 'gpu-start' | 'gpu-settled' | 'buffered' | 'write-start' | 'write-settled';
  readonly simTick: number;
  readonly gpuPending: number;
  readonly pending: number;
  readonly bytes?: number;
  readonly bufferedBytes: number;
  readonly archiveBytes: number;
}

interface RawEpisodeSink {
  write(bytes: Uint8Array): Promise<void>;
  writeBatch?(chunks: readonly Uint8Array[]): Promise<void>;
  close(): Promise<void>;
  abort(reason: Error): Promise<void>;
}

const zeroBlock = new Uint8Array(1024);
const memberBytes = (bodyBytes: number) => 512 + Math.ceil(bodyBytes / 512) * 512;

/** Record bounded, ordered original attachments. Publication follows a successful sink close. */
export function createRawEpisodeSession(options: RecordingOptions, sink: RawEpisodeSink) {
  const { candidateId, episodeId, width, height, worldRevision, startTick, frameCount, liveBurst } = options;
  const plan = { candidateId, episodeId, width, height, worldRevision, startTick, frameCount, liveBurst };
  validateRawEpisodePlan(plan);
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw new Error('Raw records require a little-endian host');
  const encode = new TextEncoder();
  const idMap = encode.encode(JSON.stringify(options.idMap) + '\n');
  if (idMap.byteLength > rawMetadataLimit) throw new Error('Episode ID map exceeds the metadata limit');
  const header = encode.encode(JSON.stringify({ schemaVersion: 1, tickRateHz: 60, fps: 30, ...plan,
    dataUse: { status: 'internal-evaluation-only', decision: 'D-29', legalReview: 'pending' } }) + '\n');
  const frameLimit = liveBurst ? rawBurstFrameLimit : rawEpisodeCapacity;
  const metaLimit = liveBurst ? rawBurstMetadataLimit : rawMetadataLimit;
  let archiveBytes = memberBytes(header.byteLength) + memberBytes(idMap.byteLength) + zeroBlock.byteLength;
  let bufferedBytes = 0;
  if (liveBurst) {
    const maxFrameBytes = rawBurstPayloadLimits.reduce((total, size) => total + memberBytes(size), memberBytes(metaLimit));
    if (archiveBytes + frameCount * maxFrameBytes > rawBurstBytesLimit) throw new Error('Raw live burst exceeds its byte budget');
  }
  let pending = 0;
  let gpuPending = 0;
  let scheduled = 0;
  let previousRendererFrame = 0;
  let device: number | undefined;
  let nextTick = startTick + 2 - startTick % 2;
  let stopped = false;
  let resolveResult!: () => void;
  let rejectResult!: (error: Error) => void;
  const result = new Promise<void>((resolve, reject) => { resolveResult = resolve; rejectResult = reject; });

  function fail(reason: unknown): void {
    if (stopped) return;
    stopped = true;
    const error = reason instanceof Error ? reason : new Error(String(reason));
    void Promise.resolve().then(() => sink.abort(error)).catch(() => {});
    rejectResult(error);
  }

  function member(name: string, bytes: Uint8Array): Uint8Array[] {
    const chunks: Uint8Array[] = [rawTarHeader(name, bytes.byteLength)];
    if (bytes.byteLength) chunks.push(bytes);
    const padding = (512 - bytes.byteLength % 512) % 512;
    if (padding) chunks.push(zeroBlock.subarray(0, padding));
    return chunks;
  }

  async function writeBatch(chunks: readonly Uint8Array[]): Promise<void> {
    if (stopped) return;
    if (sink.writeBatch) await sink.writeBatch(chunks);
    else for (const chunk of chunks) {
      if (stopped) return;
      await sink.write(chunk);
    }
  }

  function observe(stage: RawEpisodeProgress['stage'], simTick: number, bytes?: number): void {
    try { options.onProgress?.({ stage, simTick, gpuPending, pending, bytes, bufferedBytes, archiveBytes }); }
    catch { /* Diagnostics must not change capture scheduling. */ }
  }

  let writer = writeBatch(member('episode.json', header).concat(member('id-map.json', idMap))).catch(fail);

  function advance(simTick: number, revision: number): boolean {
    if (stopped || scheduled === frameCount) return false;
    if (!Number.isSafeInteger(simTick) || simTick < startTick || revision !== worldRevision) {
      fail(new Error('Raw capture world revision or fixed clock changed'));
      return false;
    }
    if (simTick < nextTick) return false;
    if (simTick !== nextTick || gpuPending >= rawGpuCapacity || pending >= frameLimit) {
      const problem = simTick !== nextTick ? 'Missed raw capture tick' : gpuPending >= rawGpuCapacity
        ? 'Raw GPU capture queue full at tick' : 'Raw storage queue full at tick';
      fail(new Error(problem + ' ' + nextTick));
      return false;
    }
    const frame = expectedRawFrame(plan, scheduled++);
    nextTick += 2;
    pending++;
    gpuPending++;
    observe('gpu-start', simTick);
    function prepare(input: RawEpisodeFrame) {
      if (stopped) return undefined;
      const index = indexRawFrame(input);
      const records = input.visible.records;
      const payloads = [input.rgb.bytes, input.depth.bytes, input.temporal.bytes, input.visible.bytes,
        new Uint8Array(records.buffer, records.byteOffset, records.byteLength)];
      const sizes = payloads.map(bytes => bytes.byteLength);
      validateRawFrame(frame, index, sizes);
      if (liveBurst && payloads.some((bytes, channel) => !(bytes.buffer instanceof ArrayBuffer) ||
          bytes.byteOffset !== 0 || bytes.byteLength !== bytes.buffer.byteLength || bytes.byteLength > rawBurstPayloadLimits[channel])) {
        throw new Error('Raw live burst attachment exceeds its owned buffer limit');
      }
      const metadata = encode.encode(JSON.stringify(index) + '\n');
      if (metadata.byteLength > metaLimit) throw new Error('Raw frame metadata exceeds its byte limit');
      const wireBytes = sizes.reduce((sum, size) => sum + memberBytes(size), memberBytes(metadata.byteLength));
      if (liveBurst && archiveBytes + wireBytes > rawBurstBytesLimit) throw new Error('Raw live burst exceeds its byte budget');
      archiveBytes += wireBytes;
      bufferedBytes += wireBytes;
      const size = sizes.reduce((sum, bytes) => sum + bytes, 0);
      observe('buffered', simTick, size);
      return { index, metadata, payloads, wireBytes, size };
    }

    let readback: Promise<ReturnType<typeof prepare>>;
    try {
      readback = options.sample(frame).finally(() => {
        gpuPending--;
        observe('gpu-settled', simTick);
      }).then(prepare);
    } catch (error) {
      gpuPending--;
      fail(error);
      return false;
    }
    void readback.catch(fail);
    writer = writer.then(async () => {
      const input = await readback;
      if (stopped || !input) return;
      const { index, metadata, payloads, wireBytes, size } = input;
      if (index.receipt.frameId <= previousRendererFrame || (device !== undefined && device !== index.receipt.deviceGeneration)) {
        throw new Error('Raw capture reused a renderer frame or changed device generation');
      }
      previousRendererFrame = index.receipt.frameId;
      device = index.receipt.deviceGeneration;
      const prefix = rawFramePrefix(frame.frameId);
      const chunks = member(prefix + 'frame.json', metadata);
      for (const [channel, name] of rawFrameFiles.entries()) chunks.push(...member(prefix + name, payloads[channel]));
      observe('write-start', simTick, size);
      await writeBatch(chunks);
      pending--;
      bufferedBytes -= wireBytes;
      observe('write-settled', simTick, size);
      if (!stopped && frame.frameId === frameCount - 1) {
        await sink.write(zeroBlock);
        if (stopped) return;
        await sink.close();
        if (!stopped) {
          stopped = true;
          resolveResult();
        }
      }
    }).catch(fail);
    return true;
  }

  return { advance, result, cancel: (reason: string) => fail(new Error(reason)) };
}

/** Open a browser-owned OPFS file. The returned File is ready for a normal download link. */
export async function openBrowserRawEpisode(options: Omit<RecordingOptions, 'startTick'> & { startTick: number | (() => number) }) {
  const storage = navigator.storage;
  if (!storage?.getDirectory) throw new Error('This browser has no origin-private file storage for raw capture');
  const root = await storage.getDirectory();
  const directory = await root.getDirectoryHandle('elsewhere-raw-capture', { create: true });
  const name = 'capture-' + crypto.randomUUID() + '.tar';
  const handle = await directory.getFileHandle(name, { create: true });
  const remove = async () => {
    try { await directory.removeEntry(name); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error; }
  };
  let worker: Worker;
  try {
    worker = new Worker(new URL('/src/capture/internal/raw-opfs-worker.js', location.href), { type: 'module' });
  } catch (error) {
    await remove();
    throw error;
  }
  const pending = new Map<number, { resolve(): void; reject(error: Error): void }>();
  let nextId = 0;
  let workerFailure: Error | undefined;
  let ending: Promise<void> | undefined;
  function failWorker(error: Error) {
    workerFailure = error;
    worker.terminate();
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }
  worker.addEventListener('message', (event: MessageEvent<RawStorageReply>) => {
    const request = pending.get(event.data?.id);
    if (!request) return;
    pending.delete(event.data.id);
    if (event.data.error) request.reject(new Error(event.data.error));
    else request.resolve();
  });
  worker.addEventListener('error', event => failWorker(new Error(event.message || 'Raw capture storage worker failed')));
  worker.addEventListener('messageerror', () => failWorker(new Error('Raw capture storage reply could not be decoded')));

  function send(command: RawStorageCommand, transfer: ArrayBuffer[] = []): Promise<void> {
    if (workerFailure) return Promise.reject(workerFailure);
    return new Promise<void>((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      try { worker.postMessage({ ...command, id }, transfer); }
      catch (error) { pending.delete(id); reject(error); }
    });
  }

  function finish(op: 'close' | 'abort'): Promise<void> {
    ending ??= send({ op }).finally(() => { worker.terminate(); });
    return ending;
  }

  function writeBatch(chunks: readonly Uint8Array[]): Promise<void> {
    const transfer = new Set<ArrayBuffer>();
    for (const chunk of chunks) {
      if (chunk.byteLength >= 65536 && chunk.buffer instanceof ArrayBuffer &&
          chunk.byteOffset === 0 && chunk.byteLength === chunk.buffer.byteLength) transfer.add(chunk.buffer);
    }
    return send({ op: 'write', chunks }, [...transfer]);
  }

  try {
    await send({ op: 'open', file: handle });
    const sink = {
      write: (bytes: Uint8Array) => writeBatch([bytes]),
      writeBatch,
      close: () => finish('close'),
      async abort() {
        try { await finish('abort'); }
        finally { await remove(); }
      },
    };
    const startTick = typeof options.startTick === 'function' ? options.startTick() : options.startTick;
    const session = createRawEpisodeSession({ ...options, startTick }, sink);
    let disposed = false;
    const result = session.result.then(() => {
      if (disposed) throw new Error('Raw capture file was disposed');
      return handle.getFile();
    });
    const dispose = async () => {
      disposed = true;
      session.cancel('Raw capture file was disposed');
      await finish('abort').catch(() => {});
      await remove();
    };
    return { ...session, result, dispose };
  } catch (error) {
    await finish('abort').catch(() => {});
    await remove();
    throw error;
  }
}
