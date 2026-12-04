import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import {
  encodeVisibleSurfaceIdPngs, encodeVisibleSurfaceNormalPng, type VisibleSurfaceIdBindings, type VisibleSurfaceInput,
} from './channel-encoders.ts';
import type { IdMap } from './webdataset.ts';

function syntheticSurface(): VisibleSurfaceInput {
  const width = 4;
  const height = 2;
  const bytesPerRow = 80;
  const bytes = Buffer.alloc(bytesPerRow + width * 16);
  bytes.fill(0xff, width * 16, bytesPerRow);
  const recordedFrontWord = 8390656; // Numerically sampled by D3. The attachment and records here are synthetic.
  const pixels = [
    [0, 0, 0, 0], [1, 0, recordedFrontWord, 3], [1, 1, 0xffffff, 1], [2, 0, recordedFrontWord, 3],
    [2, 0, recordedFrontWord, 3], [0, 0, 0, 0], [1, 0, recordedFrontWord, 3], [0, 0, 0, 0],
  ];
  for (const [index, pixel] of pixels.entries()) {
    const offset = Math.floor(index / width) * bytesPerRow + (index % width) * 16;
    pixel.forEach((word, lane) => bytes.writeUInt32LE(word, offset + lane * 4));
  }
  const records = new Uint32Array(32);
  // slot, generation, reserved, entity, instance ordinal/generation, draw, material, asset, first/count/base/indexed
  records.set([2, 4, 0, 99, 0, 0, 0, 27, 15, 3, 6, 0, 1]);
  records.set([3, 5, 0, 99, 1, 6, 2, 27, 15, 9, 3, 0, 1], 16);
  return {
    frame: { candidateId: 'synthetic-fixture', episodeId: 'surface-layout', frameId: 0, simTick: 2, worldRevision: 3, width, height },
    observation: {
      domain: 'visible-surface', bytes, records,
      metadata: { frameId: 7, deviceGeneration: 0, graphGeneration: 4, backendId: 'webgpu', format: 'rgba32uint',
        textureIdentity: 1, readbackIdentity: 2, width, height, bytesPerRow, footprint: { resourceCount: 1, bindGroupCount: 0 } },
    },
  };
}

function decodeRgb16(png: Buffer, width: number, height: number): number[][] {
  assert.equal(png.readUInt32BE(16), width);
  assert.equal(png.readUInt32BE(20), height);
  assert.deepEqual([png[24], png[25], png[28]], [16, 2, 0]);
  const idat = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') idat.push(png.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const rows = inflateSync(Buffer.concat(idat));
  const stride = width * 6 + 1;
  assert.equal(rows.length, stride * height);
  const pixels = [];
  for (let y = 0; y < height; y++) {
    assert.equal(rows[y * stride], 0);
    for (let x = 0; x < width; x++) {
      const offset = y * stride + 1 + x * 6;
      pixels.push([rows.readUInt16BE(offset), rows.readUInt16BE(offset + 2), rows.readUInt16BE(offset + 4)]);
    }
  }
  return pixels;
}

function frameBindings(input: VisibleSurfaceInput): VisibleSurfaceIdBindings {
  return {
    frame: input.frame,
    receipt: input.observation.metadata,
    resolveIds(surface) {
      assert.equal(surface.entityKey, 99);
      assert.equal(surface.materialHandle, 27);
      if (surface.instanceOrdinal === 1) {
        assert.equal(surface.instanceGeneration, 6);
        return { instance: 0x0001ff02, part: 0xfffffffe, semantic: 3 };
      }
      return { instance: 0xffffffff, part: surface.firstElement === 3 ? 0x00120000 : 0x12345678, semantic: 3 };
    },
  };
}

const idMap: IdMap = {
  instance: { [0xffffffff]: 'persistent-first', [0x0001ff02]: 'persistent-second' },
  part: { [0x00120000]: 'first-face', [0x12345678]: 'second-face', [0xfffffffe]: 'second-instance-part' },
  semantic: { 3: 'building-part' },
};

test('world-space normals preserve octahedral signs, position, and background in RGB16', () => {
  const input = syntheticSurface();
  const png = encodeVisibleSurfaceNormalPng(input);
  const pixels = decodeRgb16(png, 4, 2);
  assert.deepEqual(pixels, [
    [0, 0, 0], [32776, 32776, 65535], [32768, 32768, 0], [32776, 32776, 65535],
    [32776, 32776, 65535], [0, 0, 0], [32776, 32776, 65535], [0, 0, 0],
  ]);

  const raw = Buffer.from(input.observation.bytes);
  raw.writeUInt32LE(2, 20); // Record 1 has only two draw-local triangles.
  assert.throws(() => encodeVisibleSurfaceNormalPng({ ...input, observation: { ...input.observation, bytes: raw } }),
    /record or primitive/);
});

test('uses same-frame stable instance, primitive part and semantic IDs as exact uint32 RGB16 samples', () => {
  const input = syntheticSurface();
  const encoded = encodeVisibleSurfaceIdPngs(input, frameBindings(input), idMap);
  const decodeIds = (png: Buffer) => decodeRgb16(png, 4, 2).map(([r, g, b]) => {
    assert.equal(b, 0);
    return r * 65536 + g;
  });
  assert.deepEqual(decodeIds(encoded.instanceId), [0, 0xffffffff, 0xffffffff, 0x0001ff02, 0x0001ff02, 0, 0xffffffff, 0]);
  assert.deepEqual(decodeIds(encoded.partId), [0, 0x00120000, 0x12345678, 0xfffffffe, 0xfffffffe, 0, 0x00120000, 0]);
  assert.deepEqual(decodeIds(encoded.semanticId), [0, 3, 3, 3, 3, 0, 3, 0]);
});

test('fails closed for stale receipts, uncovered flag inconsistencies, and missing visible application IDs', () => {
  const input = syntheticSurface();
  const bindings = frameBindings(input);
  assert.throws(() => encodeVisibleSurfaceIdPngs(input, { ...bindings, frame: { ...bindings.frame, worldRevision: 2 } }, idMap), /do not match/);
  assert.throws(() => encodeVisibleSurfaceIdPngs(input, {
    ...bindings, receipt: { ...bindings.receipt, readbackIdentity: 19 },
  }, idMap), /do not match/);
  assert.throws(() => encodeVisibleSurfaceIdPngs(input, { ...bindings, resolveIds: () => undefined }, idMap), /entity 99 has no stable ID/);
  assert.throws(() => encodeVisibleSurfaceIdPngs(input, bindings, { ...idMap, part: {} }), /Unregistered stable part ID/);
  assert.throws(() => encodeVisibleSurfaceIdPngs(input, {
    ...bindings, resolveIds: () => ({ instance: 0, part: 0x00120000, semantic: 3 }),
  }, { ...idMap, instance: { 0: 'reserved-zero' } }), /Unregistered stable instance ID/);

  const raw = Buffer.from(input.observation.bytes);
  raw.writeUInt32LE(1, 12);
  assert.throws(() => encodeVisibleSurfaceIdPngs({ ...input, observation: { ...input.observation, bytes: raw } }, bindings, idMap),
    /Conflicting visible-surface coverage/);
});
