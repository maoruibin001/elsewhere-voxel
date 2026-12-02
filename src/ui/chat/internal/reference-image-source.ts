export const maxSourceBytes = 20 * 1024 * 1024;
const maxSourcePixels = 40_000_000;
const formatError = '仅支持 PNG、JPEG、静态 WebP 图片。';
const invalidError = '参考图已损坏或超过 40 百万像素。';
const animationError = '不支持动画或多页图片。';

type SourceMime = 'image/png' | 'image/jpeg' | 'image/webp';

function label(view: DataView, offset: number): string {
  return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}

function checkSize(width: number, height: number) {
  if (width <= 0 || height <= 0 || width * height > maxSourcePixels) throw new Error(invalidError);
}

function checkPng(view: DataView) {
  if (view.byteLength < 45 || view.getUint32(8) !== 13 || label(view, 12) !== 'IHDR') throw new Error(invalidError);
  checkSize(view.getUint32(16), view.getUint32(20));
  let imageData = false;
  for (let offset = 8; offset + 12 <= view.byteLength;) {
    const type = label(view, offset + 4);
    const length = view.getUint32(offset);
    const next = offset + length + 12;
    if (next > view.byteLength) break;
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') throw new Error(animationError);
    if (type === 'IDAT') imageData = true;
    if (type === 'IEND' && length === 0 && imageData && next === view.byteLength) return;
    offset = next;
  }
  throw new Error(invalidError);
}

function checkJpeg(view: DataView) {
  if (view.byteLength < 16) throw new Error(invalidError);
  for (let offset = 2; offset + 4 < view.byteLength;) {
    if (view.getUint8(offset++) !== 0xff) break;
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset++;
    if (offset + 3 > view.byteLength) break;
    const marker = view.getUint8(offset++);
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > view.byteLength || marker === 0xda) break;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 8) break;
      checkSize(view.getUint16(offset + 5), view.getUint16(offset + 3));
      return;
    }
    offset += length;
  }
  throw new Error(invalidError);
}

function uint24(view: DataView, offset: number): number {
  return view.getUint16(offset, true) + view.getUint8(offset + 2) * 65_536;
}

function checkWebp(view: DataView) {
  if (view.byteLength < 24 || view.getUint32(4, true) + 8 !== view.byteLength) throw new Error(invalidError);
  let hasFrame = false;
  for (let offset = 12; offset + 8 <= view.byteLength;) {
    const type = label(view, offset);
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + length;
    if (end + (length % 2) > view.byteLength) throw new Error(invalidError);
    if (type === 'ANIM' || type === 'ANMF') throw new Error(animationError);
    if (type === 'VP8X' && length >= 10) {
      if (view.getUint8(start) & 2) throw new Error(animationError);
      checkSize(uint24(view, start + 4) + 1, uint24(view, start + 7) + 1);
    } else if (type === 'VP8 ' && length >= 10) {
      if (view.getUint8(start + 3) !== 0x9d || view.getUint16(start + 4) !== 0x012a || hasFrame) throw new Error(invalidError);
      checkSize(view.getUint16(start + 6, true) & 0x3fff, view.getUint16(start + 8, true) & 0x3fff);
      hasFrame = true;
    } else if (type === 'VP8L' && length >= 5) {
      if (view.getUint8(start) !== 0x2f || hasFrame) throw new Error(invalidError);
      const dimensions = view.getUint32(start + 1, true);
      checkSize((dimensions & 0x3fff) + 1, ((dimensions >>> 14) & 0x3fff) + 1);
      hasFrame = true;
    }
    offset = end + (length % 2);
  }
  if (!hasFrame) throw new Error(invalidError);
}

export function inspectReferenceImage(bytes: ArrayBuffer): SourceMime {
  if (bytes.byteLength > maxSourceBytes) throw new Error('单张原图片不能超过 20 MiB。');
  const view = new DataView(bytes);
  if (view.byteLength >= 8 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    checkPng(view);
    return 'image/png';
  }
  if (view.byteLength >= 2 && view.getUint16(0) === 0xffd8) {
    checkJpeg(view);
    return 'image/jpeg';
  }
  if (view.byteLength >= 12 && label(view, 0) === 'RIFF' && label(view, 8) === 'WEBP') {
    checkWebp(view);
    return 'image/webp';
  }
  throw new Error(formatError);
}
