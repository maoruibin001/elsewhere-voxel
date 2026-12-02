import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTemporalMotion } from './internal/motion-readback.ts';

function fixture() {
  const frame = { frameId: 6, deviceGeneration: 2, graphGeneration: 1, backendId: 'webgpu' as const };
  const receipt = {
    ...frame, presentation: 'ready' as const,
    barrelDistortion: { width: 2, height: 2, aspect: 1, strength: 0, centerX: .5, centerY: .5, radiusSquared: 1 },
  };
  const bytes = new Uint8Array(40);
  const values = new DataView(bytes.buffer);
  // Binary16 words for U=0.125,V=-0.25,log2(1+3)=2,reactive=0.
  [0x3000, 0xb400, 0x4000, 0].forEach((word, index) => values.setUint16(index * 2, word, true));
  // The other valid surface is static; the second row is invalid motion then background.
  values.setUint16(12, 0x4000, true);
  values.setUint16(28, 0x4000, true);
  values.setUint16(30, 0x4000, true);
  values.setUint16(36, 0xbc00, true);
  values.setUint16(38, 0x3c00, true);
  const observation = {
    domain: 'feature-texture' as const, featureIdentity: 'elsewhere-motion-readback',
    name: 'standard-temporal-readback', targetName: 'standard-temporal-readback', bytes,
    metadata: { ...frame, format: 'rgba16float' as const, textureIdentity: 3, readbackIdentity: 7,
      width: 2, height: 2, bytesPerRow: 24, footprint: { resourceCount: 1, bindGroupCount: 0 } },
  };
  return { receipt, observation, values };
}

test('reads signed UV from padded half-float rows and separates static surfaces, invalid motion and background', () => {
  const { receipt, observation } = fixture();
  const sampler = readTemporalMotion(observation, receipt);
  assert.deepEqual(sampler.sample(0, 0), { status: 'valid', u: .125, v: -.25, xPixels: .25, yPixels: -.5,
    logDepth: 2, packedReactive: 0 });
  assert.deepEqual(sampler.sample(1, 0), { status: 'valid', u: 0, v: 0, xPixels: 0, yPixels: 0, logDepth: 2, packedReactive: 0 });
  assert.deepEqual(sampler.sample(0, 1), { status: 'motion-invalid', logDepth: 2, packedReactive: 2 });
  assert.deepEqual(sampler.sample(1, 1), { status: 'background', logDepth: -1, packedReactive: 1 });
});

test('refuses another receipt, truncated rows, unsupported view mapping and nonfinite packed values', () => {
  const { receipt, observation, values } = fixture();
  assert.throws(() => readTemporalMotion(observation, { ...receipt, frameId: 7 }), /exact ready WebGPU receipt/);
  assert.throws(() => readTemporalMotion({ ...observation, bytes: observation.bytes.subarray(0, 39) }, receipt), /byte layout/);
  assert.throws(() => readTemporalMotion(observation, { ...receipt,
    barrelDistortion: { ...receipt.barrelDistortion, strength: .1 } }), /unwarped projection/);
  const sample = readTemporalMotion(observation, receipt).sample;
  assert.throws(() => sample(2, 1), /outside the attachment/);
  values.setUint16(0, 0x7e00, true);
  assert.throws(() => sample(0, 0), /Invalid TemporalV1/);
});
