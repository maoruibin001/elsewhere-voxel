import {
  SCENE_DATA_STANDARD_SURFACE_DEPTH_V1_SCHEMA,
  SceneDataUnavailableError,
  type FrameDomainObservation,
  type FrameReceipt,
  type RenderFeature,
} from '@forgeax/engine/render';
import { err, ok } from '@forgeax/engine/types';

const featureIdentity = 'elsewhere-depth-readback';
const textureName = 'standard-depth-readback';
const COPY_SRC = 1;
const STORAGE_BINDING = 8;
const COMPUTE = 4;
const groupSize = 8;
const schema = SCENE_DATA_STANDARD_SURFACE_DEPTH_V1_SCHEMA;
const activeFrame = ok(true);
const inactiveFrame = ok(false);
const inactivePlan = ok({ work: [] });

const copyDepthWgsl = `
@group(0) @binding(0) var sceneDepth: texture_depth_2d;
@group(0) @binding(1) var depthOutput: texture_storage_2d<r32float, write>;

@compute @workgroup_size(${groupSize}, ${groupSize})
fn copyDepth(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(depthOutput))) { return; }
  let pixel = vec2i(id.xy);
  let deviceDepth = textureLoad(sceneDepth, pixel, 0);
  textureStore(depthOutput, pixel, vec4f(deviceDepth, 0.0, 0.0, 1.0));
}`;

/** Capture profile feature. It reads only the current view's authorized Standard surface. */
export function createDepthReadbackFeature(enabled: () => boolean): RenderFeature<boolean> {
  return {
    identity: featureIdentity,
    inactiveSourceData: false,
    placement: 'before-medium',
    requiredCapabilities: ['compute', 'storageTexture', 'depthTextureLoad'],
    extract() { return enabled() ? activeFrame : inactiveFrame; },
    plan(active, context) {
      if (!active) return inactivePlan;
      const view = context.views.find(candidate => candidate.render);
      const width = view?.frame.extent?.internalWidth ?? view?.frame.width;
      const height = view?.frame.extent?.internalHeight ?? view?.frame.height;
      if (!view || !width || !height) return ok({ work: [] });
      const depth = view.sceneData.inspect(schema);
      if (depth.status !== 'available') {
        const reason = depth.reason ?? 'producer-missing';
        return err(new SceneDataUnavailableError({
          featureIdentity, schema, lane: depth.lane, reason,
          missingContributorIds: depth.missingContributorIds,
          omittedMissingContributorCount: depth.omittedMissingContributorCount,
          recovery: reason === 'capability-missing' ? 'enable-capability' : 'next-frame',
        }));
      }
      const input = view.sceneData.require(schema);
      return ok({ work: [{
        scope: { view: view.identity },
        submission: 'atomic',
        resources: [
          { kind: 'graph-texture', name: textureName, allocationKey: textureName,
            descriptor: { size: { width, height, depthOrArrayLayers: 1 }, format: 'r32float',
              sampleCount: 1, dimension: '2d', usage: COPY_SRC | STORAGE_BINDING, lifetime: 'transient' } },
          { kind: 'prepared-gpu-resource', name: 'scene-depth-view',
            resource: { kind: 'texture-view', value: undefined }, logicalTarget: input },
          { kind: 'prepared-gpu-resource', name: 'readback-view',
            resource: { kind: 'texture-view', value: undefined }, logicalTarget: textureName },
          { kind: 'compute-program', name: 'copy-depth-program', preparePipelines: true,
            program: { wgsl: copyDepthWgsl, entryPoints: ['copyDepth'], bindings: [{ entries: [
              { binding: 0, visibility: COMPUTE, texture: { sampleType: 'depth', viewDimension: '2d' } },
              { binding: 1, visibility: COMPUTE,
                storageTexture: { access: 'write-only', format: 'r32float', viewDimension: '2d' } },
            ] }] } },
          { kind: 'compute-bindings', name: 'copy-depth-bindings', program: 'copy-depth-program',
            entries: [{ binding: 0, resource: 'scene-depth-view' }, { binding: 1, resource: 'readback-view' }] },
        ],
        passes: [
          { kind: 'compute', name: 'copy-current-depth', program: 'copy-depth-program',
            bindings: 'copy-depth-bindings', dispatches: [
              { kind: 'direct', entryPoint: 'copyDepth', workgroups: [Math.ceil(width / groupSize), Math.ceil(height / groupSize), 1] },
            ] },
          { kind: 'copy', name: 'read-current-depth', copies: [],
            textureReadbacks: [{ name: textureName, target: textureName }] },
        ],
      }] });
    },
  };
}

type DepthObservation = Extract<FrameDomainObservation, { domain: 'feature-texture' }>;
type DepthReceipt = Pick<FrameReceipt, 'barrelDistortion' | 'frameId' | 'deviceGeneration' | 'graphGeneration' | 'backendId' | 'presentation'>;

/** Convert one actual GPU depth attachment to view-axis metres using its submitted projection. */
export function readLinearDepth(observation: DepthObservation, receipt: DepthReceipt) {
  const { metadata, bytes } = observation;
  if (observation.featureIdentity !== featureIdentity || observation.name !== textureName ||
      observation.targetName !== textureName || receipt.presentation !== 'ready' || receipt.backendId !== 'webgpu' ||
      metadata.backendId !== 'webgpu' || metadata.format !== 'r32float' ||
      metadata.frameId !== receipt.frameId || metadata.deviceGeneration !== receipt.deviceGeneration ||
      metadata.graphGeneration !== receipt.graphGeneration) {
    throw new Error('The depth attachment must belong to the exact ready WebGPU receipt and feature');
  }
  const view = receipt.barrelDistortion;
  const projection = view?.camera?.projectionMatrix;
  const { width, height, bytesPerRow } = metadata;
  if (!view || view.strength !== 0 || !projection || view.width !== width || view.height !== height ||
      !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      !Number.isSafeInteger(bytesPerRow) || bytesPerRow < width * 4 || bytesPerRow % 4 !== 0 ||
      bytes.byteLength < (height - 1) * bytesPerRow + width * 4) {
    throw new Error('Depth dimensions, unwarped projection or byte layout do not match the draw');
  }
  const zScale = projection[10];
  const wScale = projection[11];
  const zOffset = projection[14];
  const wOffset = projection[15];
  if (![zScale, wScale, zOffset, wOffset].every(Number.isFinite)) {
    throw new Error('The depth projection coefficients are not finite');
  }
  const pixels = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const metres = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const raw = pixels.getFloat32(y * bytesPerRow + x * 4, true);
      if (raw === 0) continue; // Standard WebGPU reversed-depth clear; zero metres denotes no hit.
      if (!Number.isFinite(raw) || raw < 0 || raw > 1) throw new Error('Out-of-range device depth');
      // clipZ / clipW = (zScale * viewZ + zOffset) / (wScale * viewZ + wOffset)
      const distance = -(zOffset - raw * wOffset) / (raw * wScale - zScale);
      if (!Number.isFinite(distance) || distance <= 0) throw new Error('Device depth does not invert to positive view distance');
      metres[y * width + x] = distance;
    }
  }
  return { metres, width, height };
}
