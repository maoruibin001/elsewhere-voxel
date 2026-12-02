import type { FrameMetadata } from '../contracts/capture.ts';
import {
  expectedRawFrame, indexRawFrame, rawEpisodeCapacity, rawFrameFiles, rawFramePrefix, rawMetadataLimit, rawTarHeader,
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
  /** Submit the gameplay draw synchronously at invocation, before returning the readback promise. */
  sample(frame: FrameMetadata): Promise<RawEpisodeFrame>;
}

interface RawEpisodeSink {
  write(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(reason: Error): Promise<void>;
}

const zeroBlock = new Uint8Array(1024);

/** Record bounded, ordered original attachments. Publication follows a successful sink close. */
export function createRawEpisodeSession(options: RecordingOptions, sink: RawEpisodeSink) {
  const { candidateId, episodeId, width, height, worldRevision, startTick, frameCount } = options;
  const plan = { candidateId, episodeId, width, height, worldRevision, startTick, frameCount };
  validateRawEpisodePlan(plan);
  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw new Error('Raw records require a little-endian host');
  const encode = new TextEncoder();
  const idMap = encode.encode(JSON.stringify(options.idMap) + '\n');
  if (idMap.byteLength > rawMetadataLimit) throw new Error('Episode ID map exceeds the metadata limit');
  const header = encode.encode(JSON.stringify({ schemaVersion: 1, tickRateHz: 60, fps: 30, ...plan,
    dataUse: { status: 'internal-evaluation-only', decision: 'D-29', legalReview: 'pending' } }) + '\n');
  let pending = 0;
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

  async function member(name: string, bytes: Uint8Array): Promise<void> {
    if (stopped) return;
    await sink.write(rawTarHeader(name, bytes.byteLength));
    if (stopped) return;
    if (bytes.byteLength) await sink.write(bytes);
    const padding = (512 - bytes.byteLength % 512) % 512;
    if (!stopped && padding) await sink.write(zeroBlock.subarray(0, padding));
  }

  let writer = member('episode.json', header).then(() => member('id-map.json', idMap)).catch(fail);

  function advance(simTick: number, revision: number): boolean {
    if (stopped || scheduled === frameCount) return false;
    if (!Number.isSafeInteger(simTick) || simTick < startTick || revision !== worldRevision) {
      fail(new Error('Raw capture world revision or fixed clock changed'));
      return false;
    }
    if (simTick < nextTick) return false;
    if (simTick !== nextTick || pending >= rawEpisodeCapacity) {
      fail(new Error(simTick !== nextTick ? `Missed raw capture tick ${nextTick}` : `Raw capture queue full at tick ${nextTick}`));
      return false;
    }
    const frame = expectedRawFrame(plan, scheduled++);
    nextTick += 2;
    pending++;
    let readback: Promise<RawEpisodeFrame>;
    try { readback = options.sample(frame); }
    catch (error) { fail(error); return false; }
    void readback.catch(fail);
    writer = writer.then(async () => {
      const input = await readback;
      if (stopped) return;
      const index = indexRawFrame(input);
      const records = input.visible.records;
      const payloads = [input.rgb.bytes, input.depth.bytes, input.temporal.bytes, input.visible.bytes,
        new Uint8Array(records.buffer, records.byteOffset, records.byteLength)];
      validateRawFrame(frame, index, payloads.map(bytes => bytes.byteLength));
      if (index.receipt.frameId <= previousRendererFrame || (device !== undefined && device !== index.receipt.deviceGeneration)) {
        throw new Error('Raw capture reused a renderer frame or changed device generation');
      }
      previousRendererFrame = index.receipt.frameId;
      device = index.receipt.deviceGeneration;
      const prefix = rawFramePrefix(frame.frameId);
      const metadata = encode.encode(JSON.stringify(index) + '\n');
      if (metadata.byteLength > rawMetadataLimit) throw new Error('Raw frame metadata exceeds its byte limit');
      await member(prefix + 'frame.json', metadata);
      for (const [channel, name] of rawFrameFiles.entries()) await member(prefix + name, payloads[channel]);
      if (!stopped && frame.frameId === frameCount - 1) {
        await sink.write(zeroBlock);
        if (stopped) return;
        await sink.close();
        if (!stopped) {
          stopped = true;
          resolveResult();
        }
      }
    }).catch(fail).finally(() => { pending--; });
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
  const dispose = async () => {
    try { await directory.removeEntry(name); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error; }
  };
  try {
    const stream = await handle.createWritable();
    const sink = {
      async write(bytes: Uint8Array) {
        if (!(bytes.buffer instanceof ArrayBuffer)) throw new Error('Raw capture requires an owned byte buffer');
        await stream.write(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      },
      close: () => stream.close(),
      async abort(reason: Error) {
        try { await stream.abort(reason); }
        finally { await dispose(); }
      },
    };
    let session: ReturnType<typeof createRawEpisodeSession>;
    try {
      const startTick = typeof options.startTick === 'function' ? options.startTick() : options.startTick;
      session = createRawEpisodeSession({ ...options, startTick }, sink);
    }
    catch (error) { await stream.abort(error); throw error; }
    return { ...session, result: session.result.then(() => handle.getFile()), dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
