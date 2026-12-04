import { crc32, deflateSync } from 'node:zlib';
import { resolveVisibleSurface, type FrameDomainObservation, type VisibleSurfaceIdentity } from '@forgeax/engine/render';
import { frameMismatch } from '../../src/capture/internal/frame-identity.ts';
import type { CameraMetadata, FrameMetadata } from '../../src/contracts/capture.ts';
import { checkMediaHeader } from './media-headers.ts';
import type { IdMap } from './webdataset.ts';

type DepthCamera = Pick<CameraMetadata, 'width' | 'height' | 'nearMeters' | 'farMeters'>;

interface TemporalLayout {
  readonly width: number;
  readonly height: number;
  readonly bytesPerRow: number;
}

function checkDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || width < 1 || width > 1920 ||
      !Number.isInteger(height) || height < 1 || height > 1080) {
    throw new RangeError('Capture dimensions must fit within 1920×1080');
  }
}

function pngChunk(type: string, bytes: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + bytes.length);
  chunk.writeUInt32BE(bytes.length, 0);
  chunk.write(type, 4, 'ascii');
  bytes.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, chunk.length - 4)), chunk.length - 4);
  return chunk;
}

function encodeScanlinePng(
  channel: 'rgb' | 'depth' | 'normal' | 'instanceId' | 'partId' | 'semanticId', rows: Buffer, width: number, height: number,
): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = channel === 'rgb' ? 8 : 16;
  header[9] = channel === 'depth' ? 0 : 2;
  const encoded = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0)),
  ]);
  checkMediaHeader(channel, encoded, width, height);
  return encoded;
}

/** Pack tightly packed little-endian f32 view-depth metres using the same frame's camera. */
export function encodeDepthPng(depth: Uint8Array, camera: DepthCamera): Buffer {
  const { width, height, nearMeters, farMeters } = camera;
  checkDimensions(width, height);
  if (depth.byteLength !== width * height * 4 || !Number.isFinite(nearMeters) || !Number.isFinite(farMeters) ||
      nearMeters <= 0 || farMeters <= nearMeters) {
    throw new Error('Invalid linear depth layout or camera interval');
  }
  const source = new DataView(depth.buffer, depth.byteOffset, depth.byteLength);
  const scale = 65534 / (farMeters - nearMeters);
  const minimum = Math.fround(nearMeters);
  const maximum = Math.fround(farMeters);
  if (minimum <= 0 || !Number.isFinite(maximum) || maximum <= minimum) {
    throw new Error('Camera interval does not fit finite f32 depth');
  }
  const stride = width * 2 + 1;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const metres = source.getFloat32((y * width + x) * 4, true);
      if (metres === 0) continue;
      if (!(metres >= minimum && metres <= maximum)) throw new Error(`Invalid linear depth at (${x}, ${y})`);
      const code = 1 + Math.round((Math.min(farMeters, Math.max(nearMeters, metres)) - nearMeters) * scale);
      rows.writeUInt16BE(code, y * stride + 1 + x * 2);
    }
  }

  return encodeScanlinePng('depth', rows, width, height);
}

/** Encode the verified final-display RGB bytes with GPU padding and canvas alpha removed. */
export function encodeDisplayRgbPng(bytes: Uint8Array,
  { width, height, bytesPerRow, bgra }: TemporalLayout & { readonly bgra: boolean }): Buffer {
  checkDimensions(width, height);
  if (!Number.isSafeInteger(bytesPerRow) || bytesPerRow < width * 4 ||
      bytes.byteLength < (height - 1) * bytesPerRow + width * 4 || bytes.byteLength > height * bytesPerRow) {
    throw new Error('Invalid final-display RGBA byte layout');
  }
  const stride = width * 3 + 1;
  const rows = Buffer.alloc(stride * height);
  const red = bgra ? 2 : 0;
  const blue = bgra ? 0 : 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = y * bytesPerRow + x * 4;
      const to = y * stride + 1 + x * 3;
      rows[to] = bytes[from + red];
      rows[to + 1] = bytes[from + 1];
      rows[to + 2] = bytes[from + blue];
    }
  }
  return encodeScanlinePng('rgb', rows, width, height);
}

type VisibleSurfaceObservation = Extract<FrameDomainObservation, { readonly domain: 'visible-surface' }>;
type SurfaceReceipt = Pick<VisibleSurfaceObservation['metadata'], 'frameId' | 'deviceGeneration' | 'graphGeneration' | 'readbackIdentity'>;

export interface VisibleSurfaceInput {
  readonly frame: FrameMetadata;
  /** Pixel bytes and row records must come from the same SDK observation. */
  readonly observation: VisibleSurfaceObservation;
}

type StableSurfaceIds = Readonly<Record<keyof IdMap, number>>;

export interface VisibleSurfaceIdBindings {
  readonly frame: FrameMetadata;
  readonly receipt: SurfaceReceipt;
  /** Resolve application IDs from a world snapshot bound to this exact frame and receipt. */
  resolveIds(surface: Readonly<VisibleSurfaceIdentity>): StableSurfaceIds | undefined;
}

function checkVisibleSurface({ frame, observation }: VisibleSurfaceInput): void {
  const { width, height } = frame;
  const { metadata, bytes, records } = observation;
  const { bytesPerRow, readbackIdentity, frameId, graphGeneration, deviceGeneration } = metadata;
  checkDimensions(width, height);
  if (observation.domain !== 'visible-surface' || metadata.backendId !== 'webgpu' || metadata.format !== 'rgba32uint' ||
      metadata.width !== width || metadata.height !== height || !Number.isSafeInteger(frameId) || frameId < 1 ||
      !Number.isSafeInteger(readbackIdentity) || readbackIdentity < 1 ||
      !Number.isSafeInteger(graphGeneration) || graphGeneration < 0 ||
      !Number.isSafeInteger(deviceGeneration) || deviceGeneration < 0 || records.length % 16 !== 0 ||
      !Number.isSafeInteger(bytesPerRow) || bytesPerRow < width * 16 || bytesPerRow % 16 !== 0 ||
      bytes.byteLength < (height - 1) * bytesPerRow + width * 16 || bytes.byteLength > height * bytesPerRow) {
    throw new Error('Invalid visible-surface receipt, records, or RGBA32uint layout');
  }
}

function visitVisibleSurface(
  input: VisibleSurfaceInput,
  visit: (offset: number, normalWord: number, surface: VisibleSurfaceIdentity) => void,
): void {
  const { width, height } = input.frame;
  const { bytes, metadata: { bytesPerRow } } = input.observation;
  const pixels = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let previousRow = 0;
  let previousPrimitive = 0;
  let surface: VisibleSurfaceIdentity | undefined;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const location = y * bytesPerRow + x * 16;
      const row = pixels.getUint32(location, true);
      const covered = (pixels.getUint32(location + 12, true) & 1) !== 0;
      if (covered !== (row > 0)) throw new Error(`Conflicting visible-surface coverage at (${x}, ${y})`);
      if (!covered) continue;

      const primitive = pixels.getUint32(location + 4, true);
      if (!surface || row !== previousRow || primitive !== previousPrimitive) {
        const resolved = resolveVisibleSurface(input.observation, row, primitive);
        if (!resolved.ok || !resolved.value) {
          throw new Error(`Visible-surface record or primitive does not match pixel (${x}, ${y})`);
        }
        surface = resolved.value;
        previousRow = row;
        previousPrimitive = primitive;
      }
      visit(y * (width * 6 + 1) + 1 + x * 6, pixels.getUint32(location + 8, true), surface);
    }
  }
}

/** RGB16 encoded world-space geometric normals. The all-zero pixel is background. */
export function encodeVisibleSurfaceNormalPng(input: VisibleSurfaceInput): Buffer {
  checkVisibleSurface(input);
  const { width, height } = input.frame;
  const rows = Buffer.alloc((width * 6 + 1) * height);
  visitVisibleSurface(input, (offset, word) => {
    const octX = (word & 4095) * (2 / 4095) - 1;
    const octY = ((word >>> 12) & 4095) * (2 / 4095) - 1;
    const z = 1 - Math.abs(octX) - Math.abs(octY);
    const fold = Math.max(0, -z);
    const x = octX + (octX >= 0 ? -fold : fold);
    const y = octY + (octY >= 0 ? -fold : fold);
    const scale = 32767.5 / Math.hypot(x, y, z);
    rows.writeUInt16BE(Math.round(32767.5 + x * scale), offset);
    rows.writeUInt16BE(Math.round(32767.5 + y * scale), offset + 2);
    rows.writeUInt16BE(Math.round(32767.5 + z * scale), offset + 4);
  });
  return encodeScanlinePng('normal', rows, width, height);
}

const idCategories = ['instance', 'part', 'semantic'] as const;

/** Write uint32 application IDs exactly as RGB16, with R high word and G low word. */
export function encodeVisibleSurfaceIdPngs(input: VisibleSurfaceInput, bindings: VisibleSurfaceIdBindings, idMap: IdMap) {
  checkVisibleSurface(input);
  const { frameId, graphGeneration, deviceGeneration, readbackIdentity } = input.observation.metadata;
  const mismatch = frameMismatch(input.frame, bindings.frame);
  const receipt = bindings.receipt;
  if (mismatch || receipt.frameId !== frameId || receipt.graphGeneration !== graphGeneration ||
      receipt.deviceGeneration !== deviceGeneration || receipt.readbackIdentity !== readbackIdentity) {
    throw new Error('Stable ID bindings do not match this visible-surface frame and receipt');
  }

  const { width, height } = input.frame;
  const byteCount = (width * 6 + 1) * height;
  const instance = Buffer.alloc(byteCount);
  const part = Buffer.alloc(byteCount);
  const semantic = Buffer.alloc(byteCount);
  let previous: VisibleSurfaceIdentity | undefined;
  let previousIds: StableSurfaceIds | undefined;
  visitVisibleSurface(input, (offset, _word, surface) => {
    if (surface !== previous || !previousIds) {
      const ids = bindings.resolveIds(surface);
      if (!ids) throw new Error(`Visible-surface entity ${surface.entityKey} has no stable ID binding`);
      for (const category of idCategories) {
        const id = ids[category];
        const names = idMap[category];
        if (!Number.isInteger(id) || id < 1 || id > 0xffffffff || !Object.hasOwn(names, id) ||
            typeof names[id] !== 'string' || names[id].trim().length === 0) {
          throw new Error(`Unregistered stable ${category} ID for visible-surface entity ${surface.entityKey}`);
        }
      }
      previous = surface;
      previousIds = ids;
    }
    instance.writeUInt32BE(previousIds.instance, offset);
    part.writeUInt32BE(previousIds.part, offset);
    semantic.writeUInt32BE(previousIds.semantic, offset);
  });
  return {
    instanceId: encodeScanlinePng('instanceId', instance, width, height),
    partId: encodeScanlinePng('partId', part, width, height),
    semanticId: encodeScanlinePng('semanticId', semantic, width, height),
  };
}

const invalidHalf = 0x7e00;
const halfExponentMask = 0x7c00;
const halfWordCount = 0x10000;
const scaledHalfOverflow = halfWordCount;

function halfToNumber(word: number): number {
  const sign = word & 0x8000 ? -1 : 1;
  const exponent = (word >>> 10) & 31;
  const fraction = word & 1023;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction === 0 ? sign * Infinity : NaN;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

function numberToHalf(value: number): number {
  const magnitude = Math.abs(value);
  if (magnitude === 0) return 0;
  if (magnitude > 65504) throw new Error('Pixel motion exceeds the finite half-float range');
  const exponent = Math.floor(Math.log2(magnitude));
  const scaled = magnitude / 2 ** Math.max(-24, exponent - 10);
  const floor = Math.floor(scaled);
  const fraction = scaled - floor;
  const rounded = floor + Number(fraction > 0.5 || (fraction === 0.5 && floor % 2 !== 0));
  const payload = exponent < -14 ? rounded : (exponent + 14) * 1024 + rounded;
  return (value < 0 ? 0x8000 : 0) | payload;
}

const halfValues = Float64Array.from({ length: halfWordCount }, (_, word) => halfToNumber(word));
let motionScale: { width: number; height: number; x: Uint32Array; y: Uint32Array } | undefined;

/** Keep one profile of exact, rounded binary16 UV-to-pixel conversions. */
function getMotionScale(width: number, height: number) {
  if (motionScale?.width === width && motionScale.height === height) return motionScale;
  const x = new Uint32Array(halfWordCount);
  const y = new Uint32Array(halfWordCount);
  for (let word = 0; word < halfWordCount; word++) {
    const horizontal = halfValues[word] * width;
    const vertical = halfValues[word] * height;
    x[word] = Number.isFinite(horizontal) && Math.abs(horizontal) <= 65504 ? numberToHalf(horizontal) : scaledHalfOverflow;
    y[word] = Number.isFinite(vertical) && Math.abs(vertical) <= 65504 ? numberToHalf(vertical) : scaledHalfOverflow;
  }
  motionScale = { width, height, x, y };
  return motionScale;
}

const cstring = (value: string) => Buffer.from(value + '\0', 'ascii');

function word(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

function exrAttribute(name: string, type: string, payload: Buffer): Buffer {
  return Buffer.concat([cstring(name), cstring(type), word(payload.length), payload]);
}

function motionHeader(width: number, height: number, compression = 0): Buffer {
  const windows = Buffer.concat([word(0), word(0), word(width - 1), word(height - 1)]);
  const channel = Buffer.concat([word(1), word(0), word(1), word(1)]);
  const one = Buffer.alloc(4);
  one.writeFloatLE(1);
  return Buffer.concat([
    word(20000630), word(2),
    exrAttribute('channels', 'chlist', Buffer.concat([cstring('X'), channel, cstring('Y'), channel, Buffer.from([0])])),
    exrAttribute('compression', 'compression', Buffer.from([compression])),
    exrAttribute('dataWindow', 'box2i', windows),
    exrAttribute('displayWindow', 'box2i', windows),
    exrAttribute('lineOrder', 'lineOrder', Buffer.from([0])),
    exrAttribute('pixelAspectRatio', 'float', one),
    exrAttribute('screenWindowCenter', 'v2f', Buffer.alloc(8)),
    exrAttribute('screenWindowWidth', 'float', one),
    Buffer.from([0]),
  ]);
}

function compressExrZipBlock(raw: Buffer): Buffer {
  const reordered = Buffer.allocUnsafe(raw.length);
  let even = 0;
  let odd = Math.ceil(raw.length / 2);
  for (let i = 0; i < raw.length; i += 2) {
    reordered[even++] = raw[i];
    if (i + 1 < raw.length) reordered[odd++] = raw[i + 1];
  }
  let previous = reordered[0];
  for (let i = 1; i < reordered.length; i++) {
    const current = reordered[i];
    reordered[i] = (current - previous + 128) & 255;
    previous = current;
  }
  const compressed = deflateSync(reordered);
  return compressed.length < raw.length ? compressed : raw;
}

function zipMotionScanlines(encoded: Buffer, dataStart: number, width: number, height: number): Buffer {
  const linesPerBlock = 16;
  const lineBytes = width * 4;
  const header = motionHeader(width, height, 3); // OpenEXR ZIP, up to 16 scanlines per chunk.
  const table = Buffer.alloc(Math.ceil(height / linesPerBlock) * 8);
  const parts = [header, table];
  let byteOffset = header.length + table.length;
  for (let first = 0; first < height; first += linesPerBlock) {
    const lines = Math.min(linesPerBlock, height - first);
    const raw = Buffer.allocUnsafe(lines * lineBytes);
    for (let row = 0; row < lines; row++) {
      const source = dataStart + (first + row) * (lineBytes + 8) + 8;
      encoded.copy(raw, row * lineBytes, source, source + lineBytes);
    }
    const compressed = compressExrZipBlock(raw);
    table.writeBigUInt64LE(BigInt(byteOffset), first / linesPerBlock * 8);
    parts.push(word(first), word(compressed.length), compressed);
    byteOffset += 8 + compressed.length;
  }
  return Buffer.concat(parts, byteOffset);
}

/** Emit X/Y pixel displacement from a receipt-verified TemporalV1 RGBA16F readback. */
export function encodeTemporalMotionExr(temporal: Uint8Array, layout: TemporalLayout,
  { compression = 'none' }: { readonly compression?: 'none' | 'zip' } = {}): Buffer {
  const { width, height, bytesPerRow } = layout;
  checkDimensions(width, height);
  if (!Number.isSafeInteger(bytesPerRow) || bytesPerRow < width * 8 || bytesPerRow % 8 !== 0 ||
      temporal.byteLength < (height - 1) * bytesPerRow + width * 8 || temporal.byteLength > height * bytesPerRow) {
    throw new Error('Invalid TemporalV1 RGBA16F byte layout');
  }
  const source = new DataView(temporal.buffer, temporal.byteOffset, temporal.byteLength);
  const scale = getMotionScale(width, height);
  const header = motionHeader(width, height);
  const dataStart = header.length + height * 8;
  const scanlineBytes = 8 + width * 4;
  const encoded = Buffer.alloc(dataStart + height * scanlineBytes);
  header.copy(encoded);

  for (let y = 0; y < height; y++) {
    const line = dataStart + y * scanlineBytes;
    encoded.writeBigUInt64LE(BigInt(line), header.length + y * 8);
    encoded.writeUInt32LE(y, line);
    encoded.writeUInt32LE(width * 4, line + 4);
    const xPlane = line + 8;
    const yPlane = xPlane + width * 2;
    for (let x = 0; x < width; x++) {
      const offset = y * bytesPerRow + x * 8;
      const u = source.getUint16(offset, true);
      const v = source.getUint16(offset + 2, true);
      const logDepth = halfValues[source.getUint16(offset + 4, true)];
      const reactive = halfValues[source.getUint16(offset + 6, true)];
      if ((u & halfExponentMask) === halfExponentMask || (v & halfExponentMask) === halfExponentMask || !Number.isFinite(logDepth) ||
          !((reactive >= 0 && reactive <= 1) || (reactive >= 2 && reactive <= 3))) {
        throw new Error(`Invalid TemporalV1 packed pixel at (${x}, ${y})`);
      }
      const missing = logDepth < 0 || reactive >= 2;
      const horizontal = missing ? invalidHalf : scale.x[u];
      const vertical = missing ? invalidHalf : scale.y[v];
      if (horizontal === scaledHalfOverflow || vertical === scaledHalfOverflow) {
        throw new Error('Pixel motion exceeds the finite half-float range');
      }
      encoded.writeUInt16LE(horizontal, xPlane + x * 2);
      encoded.writeUInt16LE(vertical, yPlane + x * 2);
    }
  }
  const image = compression === 'zip' ? zipMotionScanlines(encoded, dataStart, width, height) : encoded;
  checkMediaHeader('motionVector', image, width, height);
  return image;
}
