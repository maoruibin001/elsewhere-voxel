import { createHash } from 'node:crypto';
import {
  isReferenceImageBlob, maxReferenceImageEdge, maxReferenceImages, type ReferenceImageMime,
} from '../../src/command/planner/reference-images.ts';
import { PlanningError } from './errors.ts';

export interface ReferenceImage {
  readonly mime: ReferenceImageMime;
  readonly bytes: Uint8Array;
  readonly digest: string;
}

function validDimensions(width: number, height: number): boolean {
  return width > 0 && width <= maxReferenceImageEdge && height > 0 && height <= maxReferenceImageEdge;
}

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const pngChunks = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'sRGB', 'iCCP', 'cHRM', 'pHYs', 'gAMA']);

function isNormalizedPng(bytes: Buffer): boolean {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(pngSignature) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
      !validDimensions(bytes.readUInt32BE(16), bytes.readUInt32BE(20))) return false;
  let imageData = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const next = offset + size + 12;
    if (next > bytes.length || !pngChunks.has(type)) return false;
    if (type === 'IDAT') imageData = true;
    if (type === 'IEND') return imageData && size === 0 && next === bytes.length;
    if (type === 'IHDR' && offset !== 8) return false;
    offset = next;
  }
  return false;
}

function isNormalizedJpeg(bytes: Buffer): boolean {
  if (bytes.length < 16 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;
  let frame = false;
  for (let offset = 2; offset < bytes.length - 2;) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (offset + 2 > bytes.length) return false;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length - 2) return false;
    if (marker === 0xda) return frame && length >= 6;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (frame || length < 8 || !validDimensions(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3))) return false;
      frame = true;
    } else if (marker !== 0xe0 && marker !== 0xe2 && marker !== 0xdb && marker !== 0xc4 && marker !== 0xdd) {
      return false;
    }
    offset += length;
  }
  return false;
}

function invalidImage() {
  return new PlanningError('MODEL_PLAN_INVALID_IMAGE', 400, '参考图不符合规范，请重新添加 PNG、JPEG 或静态 WebP 图片。');
}

export async function readReferenceImages(parts: readonly FormDataEntryValue[]): Promise<readonly ReferenceImage[]> {
  if (!parts.length || parts.length > maxReferenceImages) throw invalidImage();
  const references: ReferenceImage[] = [];
  for (const part of parts) {
    if (!isReferenceImageBlob(part)) throw invalidImage();
    const mime = part.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const bytes = Buffer.from(await part.arrayBuffer());
    const valid = mime === 'image/png' ? isNormalizedPng(bytes) : isNormalizedJpeg(bytes);
    if (!valid) throw invalidImage();
    references.push({ mime, bytes, digest: createHash('sha256').update(bytes).digest('hex') });
  }
  return references;
}
