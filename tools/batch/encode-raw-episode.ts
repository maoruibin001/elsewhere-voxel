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
import { encodeRawFrameChannels } from './raw-frame-encoder.ts';

type RawHeader = RawEpisodePlan & {
  readonly schemaVersion: 1;
  readonly tickRateHz: 60;
  readonly fps: 30;
  readonly dataUse: { readonly status: 'internal-evaluation-only'; readonly decision: 'D-29'; readonly legalReview: 'pending' };
};

type RendererTimeline = { frameId: number; deviceGeneration: number; graphGeneration: number };
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const json = (value: unknown) => Buffer.from(JSON.stringify(value) + '\n', 'utf8');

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
      const { covered, outputs } = encodeRawFrameChannels(frame, bytes, idMap, motionCompression);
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
