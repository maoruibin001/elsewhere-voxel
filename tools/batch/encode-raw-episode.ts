import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  expectedRawFrame, rawAttachmentLimit, rawBurstBytesLimit, rawBurstMetadataLimit, rawBurstPayloadLimits,
  rawFrameFiles, rawFramePrefix, rawMetadataLimit, rawRecordsLimit,
  rawTarHeader, validateRawEpisodePlan, validateRawFrame,
  type RawEpisodeIdMap, type RawEpisodePlan, type RawFrameIndex,
} from '../../src/capture/raw-episode-format.ts';
import {
  encodeDepthPng, encodeDisplayRgbPng, encodeTemporalMotionExr, encodeVisibleSurfaceIdPngs, encodeVisibleSurfaceNormalPng,
  type VisibleSurfaceInput,
} from './channel-encoders.ts';

type RawHeader = RawEpisodePlan & {
  readonly schemaVersion: 1;
  readonly tickRateHz: 60;
  readonly fps: 30;
  readonly dataUse: { readonly status: 'internal-evaluation-only'; readonly decision: 'D-29'; readonly legalReview: 'pending' };
};

type RendererTimeline = { frameId: number; deviceGeneration: number; graphGeneration: number };
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const json = (value: unknown) => Buffer.from(JSON.stringify(value) + '\n', 'utf8');

function encodeChannels(frame: RawFrameIndex, bytes: readonly Buffer[], idMap: RawEpisodeIdMap, motionCompression: 'none' | 'zip') {
  const { camera, projectionMatrix, bindings } = frame;
  const { width, height } = camera;
  const [rgb, depth, temporal, visible, recordBytes] = bytes;
  const records = new Uint32Array(recordBytes.byteLength / 4);
  for (let i = 0; i < records.length; i++) records[i] = recordBytes.readUInt32LE(i * 4);
  const metres = Buffer.alloc(width * height * 4);
  let covered = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const deviceZ = depth.readFloatLE(y * frame.depth.bytesPerRow + x * 4);
      const visibleAddress = visible.readUInt32LE(y * frame.visible.bytesPerRow + x * 16);
      const depthWord = temporal.readUInt16LE(y * frame.temporal.bytesPerRow + x * 8 + 4);
      const temporalCovered = (depthWord & 0x8000) === 0 || depthWord === 0x8000;
      if (!Number.isFinite(deviceZ) || deviceZ < 0 || deviceZ > 1 ||
          (deviceZ > 0) !== (visibleAddress > 0) || (deviceZ > 0) !== temporalCovered) {
        throw new Error(`Raw depth, TemporalV1 and visible coverage disagree at (${x}, ${y})`);
      }
      if (deviceZ > 0) {
        covered++;
        metres.writeFloatLE(projectionMatrix[14] / (deviceZ + projectionMatrix[10]), (y * width + x) * 4);
      }
    }
  }

  const input: VisibleSurfaceInput = { frame: camera,
    observation: { domain: 'visible-surface', metadata: frame.visible, bytes: visible, records } };
  const identities = new Map<number, (typeof bindings.entries)[number]>();
  for (const entry of bindings.entries) {
    if (!Number.isInteger(entry.entityKey) || entry.entityKey < 0 || entry.entityKey > 0xffffffff || identities.has(entry.entityKey)) {
      throw new Error('Invalid raw entity binding');
    }
    if (entry.draws) {
      const drawIds = new Set<number>();
      for (const draw of entry.draws) {
        if (!Number.isInteger(draw.drawItemIndex) || draw.drawItemIndex < 0 || draw.drawItemIndex > 0xffffffff ||
            drawIds.has(draw.drawItemIndex)) throw new Error('Invalid or duplicate raw draw binding');
        drawIds.add(draw.drawItemIndex);
      }
    }
    identities.set(entry.entityKey, entry);
  }
  const ids = encodeVisibleSurfaceIdPngs(input, {
    frame: bindings.frame, receipt: bindings.receipt,
    resolveIds(surface) {
      if (surface.instanceOrdinal !== 0 || surface.instanceGeneration !== 0) return undefined;
      const binding = identities.get(surface.entityKey);
      if (!binding?.draws) return binding?.ids;
      const draw = binding.draws.find(entry => entry.drawItemIndex === surface.drawItemIndex);
      if (!draw) throw new Error(`Unmapped visible draw ${surface.drawItemIndex} on entity ${surface.entityKey}`);
      return { instance: binding.ids.instance, part: draw.part, semantic: draw.semantic };
    },
  }, idMap);
  return {
    covered,
    outputs: {
      'rgb.png': encodeDisplayRgbPng(rgb, { width, height, bytesPerRow: frame.rgb.bytesPerRow, bgra: frame.rgb.format.startsWith('bgra') }),
      'depth.png': encodeDepthPng(metres, camera),
      'normal.png': encodeVisibleSurfaceNormalPng(input),
      'instanceId.png': ids.instanceId,
      'partId.png': ids.partId,
      'semanticId.png': ids.semanticId,
      'motionVector.exr': encodeTemporalMotionExr(temporal, frame.temporal, { compression: motionCompression }),
      'camera.jsonl': json({ ...camera, renderer: frame.receipt }),
    },
  };
}

/** Convert the raw capture one frame at a time. Replay verification remains a separate archive gate. */
export async function encodeRawEpisode(sourceTar: string, outputDirectory: string,
  { motionCompression = 'none' }: { readonly motionCompression?: 'none' | 'zip' } = {}) {
  const input = await open(sourceTar, 'r');
  let position = 0;
  const sourceHash = createHash('sha256');
  let staged: string | undefined;
  let reserved = false;
  const destination = resolve(outputDirectory);
  try {
    const stat = await input.stat();
    if (!stat.isFile()) throw new Error('Raw episode input must be a regular file');

    async function readExact(size: number): Promise<Buffer> {
      if (size > stat.size - position) throw new Error('Truncated raw episode TAR');
      const buffer = Buffer.allocUnsafe(size);
      let completed = 0;
      while (completed < size) {
        const { bytesRead } = await input.read(buffer, completed, size - completed, position + completed);
        if (!bytesRead) throw new Error('Truncated raw episode TAR');
        completed += bytesRead;
      }
      position += size;
      sourceHash.update(buffer);
      return buffer;
    }

    async function member(name: string, limit: number): Promise<Buffer> {
      const header = await readExact(512);
      const sizeOctal = header.toString('ascii', 124, 135);
      const size = parseInt(sizeOctal, 8);
      if (!/^[0-7]{11}$/.test(sizeOctal) || size > limit || !header.equals(rawTarHeader(name, size))) {
        throw new Error(`Unexpected raw episode TAR member ${name}`);
      }
      const body = await readExact(size);
      const padding = await readExact((512 - size % 512) % 512);
      if (padding.some(byte => byte !== 0)) throw new Error(`Invalid raw episode TAR padding for ${name}`);
      return body;
    }

    const header = JSON.parse((await member('episode.json', rawMetadataLimit)).toString()) as RawHeader;
    validateRawEpisodePlan(header);
    if (header.schemaVersion !== 1 || header.tickRateHz !== 60 || header.fps !== 30 ||
        header.dataUse?.status !== 'internal-evaluation-only' || header.dataUse.decision !== 'D-29' ||
        header.dataUse.legalReview !== 'pending') throw new Error('Unsupported raw episode envelope');
    if (header.liveBurst && stat.size > rawBurstBytesLimit) throw new Error('Raw live burst exceeds its byte budget');
    const mapBytes = await member('id-map.json', rawMetadataLimit);
    const idMap = JSON.parse(mapBytes.toString()) as RawEpisodeIdMap;
    if (![idMap?.instance, idMap?.part, idMap?.semantic].every(dict => dict && typeof dict === 'object' && !Array.isArray(dict))) {
      throw new Error('Invalid episode ID map');
    }
    staged = await mkdtemp(join(dirname(destination), '.' + basename(destination) + '-partial-'));
    await writeFile(join(staged, 'id-map.json'), mapBytes);
    await mkdir(join(staged, 'frames'));
    const frames: { frameId: number; simTick: number; receipt: RendererTimeline; covered: number }[] = [];
    for (let frameId = 0; frameId < header.frameCount; frameId++) {
      const prefix = rawFramePrefix(frameId);
      const frame = JSON.parse((await member(prefix + 'frame.json', header.liveBurst ? rawBurstMetadataLimit : rawMetadataLimit))
        .toString()) as RawFrameIndex;
      const bytes: Buffer[] = [];
      for (const [index, name] of rawFrameFiles.entries()) {
        const limit = header.liveBurst ? rawBurstPayloadLimits[index] : name === 'records.bin' ? rawRecordsLimit : rawAttachmentLimit;
        bytes.push(await member(prefix + name, limit));
      }
      validateRawFrame(expectedRawFrame(header, frameId), frame, bytes.map(payload => payload.byteLength));
      const previous = frames.at(-1)?.receipt;
      if (previous && (previous.frameId >= frame.receipt.frameId || previous.deviceGeneration !== frame.receipt.deviceGeneration)) {
        throw new Error('Raw archive reused a renderer frame or changed device generation');
      }
      const { covered, outputs } = encodeChannels(frame, bytes, idMap, motionCompression);
      const dir = join(staged, prefix);
      await mkdir(dir);
      const channelSha256: Record<string, string> = {};
      for (const [name, body] of Object.entries(outputs)) {
        await writeFile(join(dir, name), body);
        channelSha256[name] = sha256(body);
      }
      await writeFile(join(dir, 'frame.json'), json({ camera: frame.camera, renderer: frame.receipt,
        readbacks: { rgb: frame.rgb, depth: frame.depth, temporal: frame.temporal, visible: frame.visible },
        sourceSha256: Object.fromEntries(rawFrameFiles.map((name, index) => [name, sha256(bytes[index])])),
        channelSha256, covered, background: header.width * header.height - covered,
      }));
      frames.push({ frameId, simTick: frame.camera.simTick, receipt: frame.receipt, covered });
    }
    if ((await readExact(1024)).some(byte => byte !== 0) || position !== stat.size) {
      throw new Error('Raw TAR must end after exactly the declared frames');
    }
    const manifest = { ...header, format: 'elsewhere-render-episode', sourceTarSha256: sourceHash.digest('hex'),
      idMapSha256: sha256(mapBytes), replayVerification: 'pending',
      ...(motionCompression === 'zip' ? { motionCompression } : {}), frames };
    await writeFile(join(staged, 'manifest.json'), json(manifest));
    await mkdir(destination);
    reserved = true;
    await rename(staged, destination);
    return manifest;
  } catch (error) {
    if (staged) await rm(staged, { recursive: true, force: true });
    if (reserved) await rmdir(destination);
    throw error;
  } finally {
    await input.close();
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [source, output, flag, ...extra] = process.argv.slice(2);
  if (!source || !output || (flag && flag !== '--motion-zip') || extra.length) {
    throw new Error('Use: node tools/batch/encode-raw-episode.ts INPUT.tar OUTPUT_DIRECTORY [--motion-zip]');
  }
  const manifest = await encodeRawEpisode(source, output, { motionCompression: flag ? 'zip' : 'none' });
  console.log(JSON.stringify({ output: resolve(output), frames: manifest.frameCount, sourceTarSha256: manifest.sourceTarSha256 }));
}
