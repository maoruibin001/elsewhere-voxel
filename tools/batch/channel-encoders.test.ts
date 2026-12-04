import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, inflateSync } from 'node:zlib';
import { encodeDepthPng, encodeTemporalMotionExr } from './channel-encoders.ts';

test('R16 PNG distinguishes the background and camera endpoints and rejects invalid metres', () => {
  const camera = { width: 2, height: 2, nearMeters: 1, farMeters: 51 };
  const bytes = Buffer.alloc(16);
  [0, 1, 26, 51].forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  const png = encodeDepthPng(bytes, camera);
  assert.equal(png[24], 16);
  assert.equal(png[25], 0);
  const payloads = [];
  for (let offset = 8; offset < png.length;) {
    const size = png.readUInt32BE(offset);
    const end = offset + 8 + size;
    assert.equal(png.readUInt32BE(end), crc32(png.subarray(offset + 4, end)));
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') payloads.push(png.subarray(offset + 8, end));
    offset = end + 4;
  }
  const raw = inflateSync(Buffer.concat(payloads));
  assert.deepEqual(raw, Buffer.from([0, 0, 0, 0, 1, 0, 128, 0, 255, 255]));

  for (const invalid of [NaN, Infinity, -1, .5, 52]) {
    bytes.writeFloatLE(invalid, 4);
    assert.throws(() => encodeDepthPng(bytes, camera), /Invalid linear depth at \(1, 0\)/);
  }
  assert.throws(() => encodeDepthPng(bytes.subarray(0, 15), camera), /layout/);
  assert.throws(() => encodeDepthPng(bytes, { ...camera, farMeters: Number.MAX_VALUE }), /finite f32/);
});

function firstScanlineOffset(exr: Buffer): number {
  let pos = 8;
  while (exr[pos] !== 0) {
    pos = exr.indexOf(0, exr.indexOf(0, pos) + 1) + 1;
    pos += 4 + exr.readUInt32LE(pos);
  }
  return pos + 1;
}

test('motion EXR puts signed X/Y on the correct pixel, leaves static zero, and preserves invalid qNaN', () => {
  const layout = { width: 4, height: 2, bytesPerRow: 48 };
  const packed = Buffer.alloc(80, 0xff);
  const moving = [0x3400, 0xb800, 0x4000, 0];
  const still = [0, 0, 0x4000, 0];
  const background = [0, 0, 0xbc00, 0x3c00];
  const invalidMotion = [0x3400, 0xb800, 0x4000, 0x4000];
  const pixels = [moving, still, background, invalidMotion, still, still, still, moving];
  for (const [pixel, words] of pixels.entries()) {
    const start = Math.floor(pixel / 4) * layout.bytesPerRow + pixel % 4 * 8;
    words.forEach((word, lane) => packed.writeUInt16LE(word, start + lane * 2));
  }

  const image = encodeTemporalMotionExr(packed, layout);
  const table = firstScanlineOffset(image);
  const rowWords = (y: number) => {
    const offset = Number(image.readBigUInt64LE(table + y * 8));
    assert.equal(image.readUInt32LE(offset), y);
    assert.equal(image.readUInt32LE(offset + 4), 16);
    return Array.from({ length: 8 }, (_, index) => image.readUInt16LE(offset + 8 + index * 2));
  };
  assert.deepEqual(rowWords(0), [0x3c00, 0, 0x7e00, 0x7e00, 0xbc00, 0, 0x7e00, 0x7e00]);
  assert.deepEqual(rowWords(1), [0, 0, 0, 0x3c00, 0, 0, 0, 0xbc00]);

  assert.throws(() => encodeTemporalMotionExr(packed.subarray(0, 79), layout), /byte layout/);
  packed.writeUInt16LE(0x3e00, 6);
  assert.throws(() => encodeTemporalMotionExr(packed, layout), /Invalid TemporalV1 packed pixel/);
  packed.writeUInt16LE(0, 6);
  packed.writeUInt16LE(0x7bff, 0);
  assert.throws(() => encodeTemporalMotionExr(packed, layout), /finite half-float range/);
});

test('optional ZIP preserves scanline data and stores raw blocks when compression is larger', () => {
  const layout = { width: 4, height: 17, bytesPerRow: 32 };
  const input = Buffer.alloc(layout.bytesPerRow * layout.height);
  for (let i = 0; i < layout.width * layout.height; i += 3) input.writeUInt16LE(0xbc00, i * 8 + 4);
  input.writeUInt16LE(0x3400, 8);
  input.writeUInt16LE(0xb800, 10);
  const none = encodeTemporalMotionExr(input, layout);
  assert.deepEqual(encodeTemporalMotionExr(input, layout, { compression: 'none' }), none);
  const zip = encodeTemporalMotionExr(input, layout, { compression: 'zip' });
  const nTable = firstScanlineOffset(none);
  const zTable = firstScanlineOffset(zip);
  const readZBlock = (index: number, lines: number) => {
    const at = Number(zip.readBigUInt64LE(zTable + index * 8));
    assert.equal(zip.readUInt32LE(at), index * 16);
    const packed = zip.subarray(at + 8, at + 8 + zip.readUInt32LE(at + 4));
    const rawSize = lines * layout.width * 4;
    if (packed.length === rawSize) return packed;
    const shuffled = inflateSync(packed);
    assert.equal(shuffled.length, rawSize);
    for (let i = 1; i < shuffled.length; i++) shuffled[i] = (shuffled[i - 1] + shuffled[i] - 128) & 255;
    const restored = Buffer.alloc(rawSize);
    for (let i = 0; i < rawSize / 2; i++) {
      restored[i * 2] = shuffled[i];
      restored[i * 2 + 1] = shuffled[rawSize / 2 + i];
    }
    return restored;
  };
  const rows = Array.from({ length: layout.height }, (_, y) => {
    const at = Number(none.readBigUInt64LE(nTable + y * 8));
    return none.subarray(at + 8, at + 8 + none.readUInt32LE(at + 4));
  });
  assert.deepEqual(readZBlock(0, 16), Buffer.concat(rows.slice(0, 16)));
  assert.deepEqual(readZBlock(1, 1), rows[16]);
  const small = encodeTemporalMotionExr(Buffer.alloc(8), { width: 1, height: 1, bytesPerRow: 8 }, { compression: 'zip' });
  const at = Number(small.readBigUInt64LE(firstScanlineOffset(small)));
  assert.equal(small.readUInt32LE(at + 4), 4);
  assert.deepEqual(small.subarray(at + 8), Buffer.alloc(4));
});

const halfWords = 65536;
// Positive finite half values in integer units of the smallest subnormal.
const halfMagnitudes = Float64Array.from({ length: 0x7c00 }, (_, bits) => {
  const fraction = bits % 1024;
  const exponent = Math.floor(bits / 1024);
  return exponent === 0 ? fraction : (1024 + fraction) * 2 ** (exponent - 1);
});
const largestHalfMagnitude = halfMagnitudes.at(-1)!;

function referenceMotionWord(bits: number, scale: number): number | undefined {
  const magnitude = halfMagnitudes[bits % 32768] * scale;
  if (!Number.isFinite(magnitude) || magnitude > largestHalfMagnitude) return undefined;
  if (magnitude === 0) return 0;
  let below = 0;
  let above = halfMagnitudes.length - 1;
  while (above - below > 1) {
    const middle = Math.floor((below + above) / 2);
    if (halfMagnitudes[middle] >= magnitude) above = middle;
    else below = middle;
  }
  const toBelow = magnitude - halfMagnitudes[below];
  const toAbove = halfMagnitudes[above] - magnitude;
  const nearest = toBelow < toAbove || (toBelow === toAbove && below % 2 === 0) ? below : above;
  return (bits >= 32768 ? 32768 : 0) + nearest;
}

function referenceHalf(bits: number): number {
  return (bits < 32768 ? 1 : -1) * halfMagnitudes[bits % 32768] / 2 ** 24;
}

test('every half lane retains exact scaled words and zero or missing semantics in decoded EXR', () => {
  const width = 640;
  const height = 410;
  const layout = { width, height, bytesPerRow: width * 8 };
  const packed = Buffer.alloc(layout.bytesPerRow * height);
  const expectedX = new Uint16Array(width * height);
  const expectedY = new Uint16Array(width * height);
  for (let bits = 0; bits < halfWords; bits++) {
    const u = referenceMotionWord(bits, width);
    const v = referenceMotionWord(bits, height);
    const half = referenceHalf(bits);
    const reactiveAccepted = (half >= 0 && half <= 1) || (half >= 2 && half <= 3);
    if (u !== undefined) packed.writeUInt16LE(bits, bits * 8);
    if (v !== undefined) packed.writeUInt16LE(bits, bits * 8 + 2);
    expectedX[bits] = u ?? 0;
    expectedY[bits] = v ?? 0;
    if (Number.isFinite(half)) {
      packed.writeUInt16LE(bits, (bits + halfWords) * 8 + 4);
      expectedX[bits + halfWords] = expectedY[bits + halfWords] = half < 0 ? 0x7e00 : 0;
    }
    if (reactiveAccepted) {
      packed.writeUInt16LE(bits, (bits + 2 * halfWords) * 8 + 6);
      expectedX[bits + 2 * halfWords] = expectedY[bits + 2 * halfWords] = half >= 2 ? 0x7e00 : 0;
    }
    // Large finite motion on a missing pixel is represented by NaN before range checking.
    if (Number.isFinite(half)) {
      packed.writeUInt16LE(bits, (bits + 3 * halfWords) * 8);
      packed.writeUInt16LE(bits, (bits + 3 * halfWords) * 8 + 2);
    }
    packed.writeUInt16LE(0xbc00, (bits + 3 * halfWords) * 8 + 4);
    expectedX[bits + 3 * halfWords] = expectedY[bits + 3 * halfWords] = 0x7e00;
  }

  const image = encodeTemporalMotionExr(packed, layout);
  const table = firstScanlineOffset(image);
  const xWords = new Uint16Array(width * height);
  const yWords = new Uint16Array(width * height);
  for (let y = 0; y < height; y++) {
    const data = Number(image.readBigUInt64LE(table + y * 8)) + 8;
    for (let x = 0; x < width; x++) {
      xWords[y * width + x] = image.readUInt16LE(data + x * 2);
      yWords[y * width + x] = image.readUInt16LE(data + (width + x) * 2);
    }
  }
  assert.deepEqual(xWords, expectedX);
  assert.deepEqual(yWords, expectedY);
  const negativeZero = 0x8000;
  assert.equal(xWords[negativeZero], 0);
  assert.equal(yWords[negativeZero], 0);
  assert.equal(xWords[halfWords + negativeZero], 0);
  assert.equal(yWords[2 * halfWords + negativeZero], 0);
});

test('all nonfinite or out-of-contract half patterns still fail at the original checks', () => {
  const layout = { width: 2, height: 3, bytesPerRow: 16 };
  const packed = Buffer.alloc(layout.bytesPerRow * layout.height);
  const badPixel = /Invalid TemporalV1 packed pixel at \(0, 0\)/;
  const badRange = /Pixel motion exceeds the finite half-float range/;
  const reject = (bits: number, lane: number, expected: RegExp) => {
    packed.writeUInt16LE(bits, lane * 2);
    assert.throws(() => encodeTemporalMotionExr(packed, layout), expected);
    packed.writeUInt16LE(0, lane * 2);
  };
  for (let bits = 0; bits < halfWords; bits++) {
    const half = referenceHalf(bits);
    if (!Number.isFinite(half)) {
      for (const lane of [0, 1, 2]) reject(bits, lane, badPixel);
    } else {
      if (referenceMotionWord(bits, layout.width) === undefined) reject(bits, 0, badRange);
      if (referenceMotionWord(bits, layout.height) === undefined) reject(bits, 1, badRange);
    }
    if (!((half >= 0 && half <= 1) || (half >= 2 && half <= 3))) reject(bits, 3, badPixel);
  }
});
