import {
  SCENE_DATA_TEMPORAL_V1_SCHEMA,
  SceneDataUnavailableError,
  type FrameDomainObservation,
  type FrameReceipt,
  type RenderFeature,
} from '@forgeax/engine/render';
import { err, ok } from '@forgeax/engine/types';

const featureIdentity = 'elsewhere-motion-readback';
const textureName = 'standard-temporal-readback';
const schema = SCENE_DATA_TEMPORAL_V1_SCHEMA;
const COPY_SRC = 1;
const STORAGE_BINDING = 8;
const COMPUTE = 4;
const groupSize = 8;
const activeFrame = ok(true);
const inactiveFrame = ok(false);
const inactivePlan = ok({ work: [] });

const copyTemporalWgsl = `
@group(0) @binding(0) var sceneTemporal: texture_2d<f32>;
@group(0) @binding(1) var temporalOutput: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(${groupSize}, ${groupSize})
fn copyTemporal(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(temporalOutput))) { return; }
  let pixel = vec2i(id.xy);
  textureStore(temporalOutput, pixel, textureLoad(sceneTemporal, pixel, 0));
}`;

/** Copy the current renderer-owned TemporalV1 surface, including both validity lanes. */
export function createMotionReadbackFeature(enabled: () => boolean = () => true): RenderFeature<boolean> {
  return {
    identity: featureIdentity,
    inactiveSourceData: false,
    requiredCapabilities: ['compute', 'storageTexture', 'rgba16floatStorage'],
    extract() { return enabled() ? activeFrame : inactiveFrame; },
    plan(active, context) {
      if (!active) return inactivePlan;
      const view = context.views.find(candidate => candidate.render);
      const width = view?.frame.extent?.internalWidth ?? view?.frame.width;
      const height = view?.frame.extent?.internalHeight ?? view?.frame.height;
      if (!view || !width || !height) return ok({ work: [] });
      const temporal = view.sceneData.inspect(schema);
      if (temporal.status !== 'available') {
        const reason = temporal.reason ?? 'producer-missing';
        return err(new SceneDataUnavailableError({
          featureIdentity, schema, lane: temporal.lane, reason,
          missingContributorIds: temporal.missingContributorIds,
          omittedMissingContributorCount: temporal.omittedMissingContributorCount,
          recovery: reason === 'capability-missing' ? 'enable-capability' : 'next-frame',
        }));
      }
      const input = view.sceneData.require(schema);
      return ok({ work: [{
        scope: { view: view.identity },
        submission: 'atomic',
        resources: [
          { kind: 'graph-texture', name: textureName, allocationKey: textureName,
            descriptor: { size: { width, height, depthOrArrayLayers: 1 }, format: 'rgba16float',
              sampleCount: 1, dimension: '2d', usage: COPY_SRC | STORAGE_BINDING, lifetime: 'transient' } },
          { kind: 'prepared-gpu-resource', name: 'temporal-source-view',
            resource: { kind: 'texture-view', value: undefined }, logicalTarget: input },
          { kind: 'prepared-gpu-resource', name: 'temporal-readback-view',
            resource: { kind: 'texture-view', value: undefined }, logicalTarget: textureName },
          { kind: 'compute-program', name: 'copy-temporal-program', preparePipelines: true,
            program: { wgsl: copyTemporalWgsl, entryPoints: ['copyTemporal'], bindings: [{ entries: [
              { binding: 0, visibility: COMPUTE, texture: { sampleType: 'unfilterable-float', viewDimension: '2d' } },
              { binding: 1, visibility: COMPUTE,
                storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
            ] }] } },
          { kind: 'compute-bindings', name: 'copy-temporal-bindings', program: 'copy-temporal-program',
            entries: [{ binding: 0, resource: 'temporal-source-view' }, { binding: 1, resource: 'temporal-readback-view' }] },
        ],
        passes: [
          { kind: 'compute', name: 'copy-current-temporal', program: 'copy-temporal-program',
            bindings: 'copy-temporal-bindings', dispatches: [
              { kind: 'direct', entryPoint: 'copyTemporal', workgroups: [Math.ceil(width / groupSize), Math.ceil(height / groupSize), 1] },
            ] },
          { kind: 'copy', name: 'read-current-temporal', copies: [],
            textureReadbacks: [{ name: textureName, target: textureName }] },
        ],
      }] });
    },
  };
}

type TemporalObservation = Extract<FrameDomainObservation, { domain: 'feature-texture' }>;
type TemporalReceipt = Pick<FrameReceipt, 'barrelDistortion' | 'frameId' | 'deviceGeneration' | 'graphGeneration' | 'backendId' | 'presentation'>;

export function decodeHalf(word: number) {
  const sign = word & 0x8000 ? -1 : 1;
  const exponent = (word >>> 10) & 31;
  const fraction = word & 1023;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction === 0 ? sign * Infinity : NaN;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

/** Read normalized top-left UV displacement, separately classifying background and invalid motion. */
export function readTemporalMotion(observation: TemporalObservation, receipt: TemporalReceipt) {
  const { metadata, bytes } = observation;
  if (observation.featureIdentity !== featureIdentity || observation.name !== textureName ||
      observation.targetName !== textureName || receipt.presentation !== 'ready' || receipt.backendId !== 'webgpu' ||
      metadata.backendId !== 'webgpu' || metadata.format !== 'rgba16float' ||
      metadata.frameId !== receipt.frameId || metadata.deviceGeneration !== receipt.deviceGeneration ||
      metadata.graphGeneration !== receipt.graphGeneration) {
    throw new Error('TemporalV1 must belong to the exact ready WebGPU receipt and feature');
  }
  const { width, height, bytesPerRow } = metadata;
  const view = receipt.barrelDistortion;
  if (!view || view.strength !== 0 || view.width !== width || view.height !== height ||
      !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      !Number.isSafeInteger(bytesPerRow) || bytesPerRow < width * 8 || bytesPerRow % 8 !== 0 ||
      bytes.byteLength < (height - 1) * bytesPerRow + width * 8) {
    throw new Error('TemporalV1 dimensions, unwarped projection or byte layout do not match the draw');
  }
  const pixels = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width, height,
    sample(x: number, y: number) {
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || x >= width || y < 0 || y >= height) {
        throw new RangeError('TemporalV1 pixel lies outside the attachment');
      }
      const offset = y * bytesPerRow + x * 8;
      const u = decodeHalf(pixels.getUint16(offset, true));
      const v = decodeHalf(pixels.getUint16(offset + 2, true));
      const logDepth = decodeHalf(pixels.getUint16(offset + 4, true));
      const packedReactive = decodeHalf(pixels.getUint16(offset + 6, true));
      if (![u, v, logDepth, packedReactive].every(Number.isFinite) ||
          packedReactive < 0 || packedReactive > 3 || (packedReactive > 1 && packedReactive < 2)) {
        throw new Error('Invalid TemporalV1 packed values');
      }
      if (logDepth < 0) return { status: 'background' as const, logDepth, packedReactive };
      if (packedReactive >= 2) return { status: 'motion-invalid' as const, logDepth, packedReactive };
      return { status: 'valid' as const, u, v, xPixels: u * width, yPixels: v * height, logDepth, packedReactive };
    },
  };
}
