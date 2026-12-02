import type { World } from '@forgeax/engine/ecs';
import { mat4 } from '@forgeax/engine/math';
import { Camera, type RenderFrameInput, type Renderer } from '@forgeax/engine/render';
import { readPresentationWorldMatrix } from '@forgeax/engine/scene';
import type { CameraMetadata, FrameMetadata } from '../contracts/capture.ts';
import type { SceneCaptureSource } from '../contracts/services/capture.ts';

interface ForgeaxScene {
  readonly renderer: Pick<Renderer, 'requestObservation' | 'draw' | 'observe'>;
  readonly world: World;
  readonly camera: Parameters<typeof readPresentationWorldMatrix>[1];
  readonly source: NonNullable<RenderFrameInput['source']>;
  readonly canvas: Pick<HTMLCanvasElement, 'width' | 'height'>;
  /** Reject stale ticks/revisions and synchronously prepare the camera used by this draw. */
  prepare(frame: FrameMetadata): void;
}

const domains = ['final-display'] as const;

/** Host assembly adapter. The module registry receives only the resulting portable SceneCaptureSource. */
export function createForgeaxSceneCaptureSource(scene: ForgeaxScene): SceneCaptureSource {
  const { renderer, world, camera, source, canvas } = scene;
  const submittedCameraToWorld = mat4.create();
  const renderFrame = { source, camera: { entityKey: camera } };

  return {
    async sample(frame) {
      scene.prepare(frame);
      const { width, height } = frame;
      if (width !== canvas.width || height !== canvas.height || width < 1 || height < 1) {
        throw new Error('Scene drawing size differs from the requested capture frame');
      }
      const settings = world.get(camera, Camera).unwrap();
      const matrix = readPresentationWorldMatrix(world, camera);
      if (!matrix || matrix.length !== 16 || settings.projection !== 0 || settings.antialias !== 0 ||
          Math.abs(settings.aspect - width / height) > .00001) {
        throw new Error('Scene capture requires an unjittered perspective camera at the output size');
      }
      const focalY = height / (2 * Math.tan(settings.fov / 2));
      const cameraMetadata: CameraMetadata = {
        ...frame,
        intrinsics: { fx: width / height / settings.aspect * focalY, fy: focalY, cx: width / 2, cy: height / 2 },
        cameraToWorld: Array.from(matrix) as unknown as CameraMetadata['cameraToWorld'],
        nearMeters: settings.near, farMeters: settings.far,
      };

      if (!renderer.requestObservation) throw new Error('SDK WebGPU observation is unavailable');
      const armed = renderer.requestObservation(domains);
      if (!armed.ok) throw armed.error;
      const submitted = renderer.draw(renderFrame);
      if (!submitted.ok) throw submitted.error;
      const receipt = submitted.value;
      if (receipt.presentation !== 'ready' || receipt.backendId !== 'webgpu' || receipt.graphGeneration === undefined) {
        throw new Error('Captured frame was not a ready WebGPU scene submission');
      }

      const mapping = receipt.barrelDistortion;
      const receiptCamera = mapping?.camera;
      if (!mapping || mapping.strength !== 0 || mapping.width !== width || mapping.height !== height ||
          !receiptCamera || receiptCamera.projection !== 'perspective' || receiptCamera.far !== cameraMetadata.farMeters) {
        throw new Error('SDK draw receipt lacks the requested unwarped perspective camera');
      }
      const projection = receiptCamera.projectionMatrix;
      if (!mat4.equals(mat4.invert(submittedCameraToWorld, receiptCamera.viewMatrix), cameraMetadata.cameraToWorld, .00001) ||
          Math.abs(projection[0] * width / 2 - cameraMetadata.intrinsics.fx) > .001 ||
          Math.abs(projection[5] * height / 2 - cameraMetadata.intrinsics.fy) > .001 ||
          Math.abs(projection[8]) > .00001 || Math.abs(projection[9]) > .00001) {
        throw new Error('SDK draw receipt does not confirm the requested camera pose and intrinsics');
      }

      const output = await renderer.observe(receipt, { include: domains });
      if (!output.ok) throw output.error;
      const sample = output.value.observations?.find(value => value.domain === 'final-display');
      if (!sample || sample.domain !== 'final-display' ||
          sample.metadata.frameId !== receipt.frameId || sample.metadata.deviceGeneration !== receipt.deviceGeneration ||
          sample.metadata.graphGeneration !== receipt.graphGeneration || sample.metadata.backendId !== 'webgpu' ||
          sample.metadata.width !== width || sample.metadata.height !== height ||
          sample.colorSpace !== 'srgb' || !(sample.bytes.buffer instanceof ArrayBuffer)) {
        throw new Error('Final-display readback did not match its capture receipt');
      }
      const format = sample.metadata.format;
      if (format !== 'rgba8unorm' && format !== 'rgba8unorm-srgb' && format !== 'bgra8unorm' && format !== 'bgra8unorm-srgb') {
        throw new Error('Unsupported display attachment format: ' + format);
      }
      return {
        camera: cameraMetadata, rendererFrameId: receipt.frameId,
        deviceGeneration: receipt.deviceGeneration, graphGeneration: receipt.graphGeneration,
        colorSpace: sample.colorSpace, format, bytesPerRow: sample.metadata.bytesPerRow,
        bytes: new Uint8Array(sample.bytes.buffer, sample.bytes.byteOffset, sample.bytes.byteLength),
      };
    },
  };
}
