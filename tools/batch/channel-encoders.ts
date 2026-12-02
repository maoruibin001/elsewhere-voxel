import { crc32, deflateSync } from 'node:zlib';
import type { CameraMetadata } from '../../src/contracts/capture.ts';
import { checkMediaHeader } from './media-headers.ts';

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

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 16;
  const encoded = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0)),
  ]);
  checkMediaHeader('depth', encoded, width, height);
  return encoded;
}

const invalidHalf = 0x7e00;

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

const cstring = (value: string) => Buffer.from(value + '\0', 'ascii');

function word(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

function exrAttribute(name: string, type: string, payload: Buffer): Buffer {
  return Buffer.concat([cstring(name), cstring(type), word(payload.length), payload]);
}

function motionHeader(width: number, height: number): Buffer {
  const windows = Buffer.concat([word(0), word(0), word(width - 1), word(height - 1)]);
  const channel = Buffer.concat([word(1), word(0), word(1), word(1)]);
  const one = Buffer.alloc(4);
  one.writeFloatLE(1);
  return Buffer.concat([
    word(20000630), word(2),
    exrAttribute('channels', 'chlist', Buffer.concat([cstring('X'), channel, cstring('Y'), channel, Buffer.from([0])])),
    exrAttribute('compression', 'compression', Buffer.from([0])),
    exrAttribute('dataWindow', 'box2i', windows),
    exrAttribute('displayWindow', 'box2i', windows),
    exrAttribute('lineOrder', 'lineOrder', Buffer.from([0])),
    exrAttribute('pixelAspectRatio', 'float', one),
    exrAttribute('screenWindowCenter', 'v2f', Buffer.alloc(8)),
    exrAttribute('screenWindowWidth', 'float', one),
    Buffer.from([0]),
  ]);
}

/** Emit X/Y pixel displacement from a receipt-verified TemporalV1 RGBA16F readback. */
export function encodeTemporalMotionExr(temporal: Uint8Array, layout: TemporalLayout): Buffer {
  const { width, height, bytesPerRow } = layout;
  checkDimensions(width, height);
  if (!Number.isSafeInteger(bytesPerRow) || bytesPerRow < width * 8 || bytesPerRow % 8 !== 0 ||
      temporal.byteLength < (height - 1) * bytesPerRow + width * 8 || temporal.byteLength > height * bytesPerRow) {
    throw new Error('Invalid TemporalV1 RGBA16F byte layout');
  }
  const source = new DataView(temporal.buffer, temporal.byteOffset, temporal.byteLength);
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
      const u = halfToNumber(source.getUint16(offset, true));
      const v = halfToNumber(source.getUint16(offset + 2, true));
      const logDepth = halfToNumber(source.getUint16(offset + 4, true));
      const reactive = halfToNumber(source.getUint16(offset + 6, true));
      if (!Number.isFinite(u) || !Number.isFinite(v) || !Number.isFinite(logDepth) ||
          !((reactive >= 0 && reactive <= 1) || (reactive >= 2 && reactive <= 3))) {
        throw new Error(`Invalid TemporalV1 packed pixel at (${x}, ${y})`);
      }
      const missing = logDepth < 0 || reactive >= 2;
      encoded.writeUInt16LE(missing ? invalidHalf : numberToHalf(u * width), xPlane + x * 2);
      encoded.writeUInt16LE(missing ? invalidHalf : numberToHalf(v * height), yPlane + x * 2);
    }
  }
  checkMediaHeader('motionVector', encoded, width, height);
  return encoded;
}
