import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLinearDepth } from './internal/depth-readback.ts';

function fixture() {
  const projection = new Float32Array(16);
  projection[11] = -1;
  projection[14] = .1;
  const frame = { frameId: 3, deviceGeneration: 2, graphGeneration: 1, backendId: 'webgpu' as const };
  const receipt = {
    ...frame, presentation: 'ready' as const,
    barrelDistortion: { width: 2, height: 2, aspect: 1, strength: 0, centerX: .5, centerY: .5, radiusSquared: 1,
      camera: { projectionMatrix: projection, viewMatrix: new Float32Array(16), projection: 'perspective' as const, far: 100 } },
  };
  const bytes = new Uint8Array(24);
  const values = new DataView(bytes.buffer);
  values.setFloat32(0, .05, true);
  values.setFloat32(16, .025, true);
  values.setFloat32(20, .1, true);
  const observation = {
    domain: 'feature-texture' as const, featureIdentity: 'elsewhere-depth-readback',
    name: 'standard-depth-readback', targetName: 'standard-depth-readback', bytes,
    metadata: { ...frame, format: 'r32float' as const, textureIdentity: 1, readbackIdentity: 2,
      width: 2, height: 2, bytesPerRow: 16, footprint: { resourceCount: 1, bindGroupCount: 0 } },
  };
  return { receipt, observation, values };
}

test('inverts a padded reversed-depth attachment in metres, with zero reserved for background', () => {
  const { receipt, observation } = fixture();
  assert.deepEqual([...readLinearDepth(observation, receipt).metres], [2, 0, 4, 1]);
});

test('rejects stale identity, insufficient bytes and invalid pixel values before confirming a depth frame', () => {
  const { receipt, observation, values } = fixture();
  assert.throws(() => readLinearDepth(observation, { ...receipt, graphGeneration: 2 }), /exact ready WebGPU receipt/);
  assert.throws(() => readLinearDepth({ ...observation, bytes: observation.bytes.subarray(0, 23) }, receipt), /byte layout/);
  values.setFloat32(20, Number.NaN, true);
  assert.throws(() => readLinearDepth(observation, receipt), /Out-of-range device depth/);
});
