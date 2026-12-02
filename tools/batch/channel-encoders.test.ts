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
