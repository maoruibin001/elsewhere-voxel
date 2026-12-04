import type { World } from '@forgeax/engine/ecs';
import { mat4 } from '@forgeax/engine/math';
import {
  Camera, DEFAULT_STANDARD_PROFILE,
  type FrameDomainObservation, type FrameReceipt, type RenderFrameInput, type Renderer, type RendererOptions,
} from '@forgeax/engine/render';
import { readPresentationWorldMatrix } from '@forgeax/engine/scene';
import type { CameraMetadata, FrameMetadata } from '../contracts/capture.ts';
import type { SceneCaptureFrame } from '../contracts/services/capture.ts';
import { createDepthReadbackFeature } from './internal/depth-readback.ts';
import { createMotionReadbackFeature } from './internal/motion-readback.ts';

interface ForgeaxAttachmentScene {
  readonly renderer: Pick<Renderer, 'requestObservation' | 'draw' | 'observe'>;
  readonly world: World;
  readonly camera: Parameters<typeof readPresentationWorldMatrix>[1];
  readonly source: NonNullable<RenderFrameInput['source']>;
  readonly canvas: Pick<HTMLCanvasElement, 'width' | 'height'>;
  /** Synchronously prepare the view and snapshot host identities before the one capture draw. */
  prepare(frame: FrameMetadata): void;
}

type AttachmentMetadata = FrameDomainObservation['metadata'];

interface OwnedAttachment {
  readonly metadata: AttachmentMetadata;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export interface ForgeaxAttachmentSample extends SceneCaptureFrame {
  readonly receipt: { readonly frameId: number; readonly deviceGeneration: number; readonly graphGeneration: number };
  readonly projectionMatrix: CameraMetadata['cameraToWorld'];
  readonly rgb: OwnedAttachment & { readonly colorSpace: 'srgb' };
  /** Raw reversed-Z r32float with the original SDK row stride. Use projectionMatrix to obtain metres. */
  readonly depth: OwnedAttachment;
  readonly temporal: OwnedAttachment;
  readonly visible: OwnedAttachment & { readonly records: Uint32Array<ArrayBuffer> };
}

export interface ForgeaxAttachmentWarmupProof {
  readonly camera: CameraMetadata;
  readonly receipt: ForgeaxAttachmentSample['receipt'];
  readonly historyVersion: number;
}

const domains = ['final-display', 'feature-texture', 'visible-surface'] as const;
const maxInFlight = 2;

function ownedAttachment(sample: FrameDomainObservation | undefined, receipt: ForgeaxAttachmentSample['receipt'],
    frame: FrameMetadata, bytesPerPixel: number, description: string): OwnedAttachment {
  if (!sample || sample.metadata.frameId !== receipt.frameId || sample.metadata.deviceGeneration !== receipt.deviceGeneration ||
      sample.metadata.graphGeneration !== receipt.graphGeneration || sample.metadata.backendId !== 'webgpu' ||
      sample.metadata.width !== frame.width || sample.metadata.height !== frame.height ||
      !Number.isSafeInteger(sample.metadata.readbackIdentity) || sample.metadata.readbackIdentity <= 0) {
    throw new Error(description + ' readback did not match the ready WebGPU receipt');
  }
  const { metadata, bytes } = sample;
  const tightRow = frame.width * bytesPerPixel;
  const stride = metadata.bytesPerRow;
  if (!(bytes.buffer instanceof ArrayBuffer) || !Number.isSafeInteger(stride) || stride % bytesPerPixel !== 0 ||
      stride < tightRow || bytes.byteLength < stride * (frame.height - 1) + tightRow ||
      bytes.byteLength > stride * frame.height) {
    throw new Error(description + ' readback has an invalid byte layout');
  }
  return { metadata, bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
}

function verifyCamera(receipt: FrameReceipt, camera: CameraMetadata, submittedCameraToWorld: ReturnType<typeof mat4.create>) {
  const mapping = receipt.barrelDistortion;
  const capturedCamera = mapping?.camera;
  if (!mapping || mapping.strength !== 0 || mapping.width !== camera.width || mapping.height !== camera.height ||
      !capturedCamera || capturedCamera.projection !== 'perspective' || capturedCamera.far !== camera.farMeters) {
    throw new Error('SDK draw receipt lacks the requested unwarped perspective camera');
  }
  const projection = Array.from(capturedCamera.projectionMatrix);
  const near = -(projection[14] - projection[15]) / (projection[11] - projection[10]);
  if (!projection.every(Number.isFinite) ||
      !mat4.equals(mat4.invert(submittedCameraToWorld, capturedCamera.viewMatrix), camera.cameraToWorld, .00001) ||
      !Number.isFinite(near) || Math.abs(near - camera.nearMeters) > 1e-6 ||
      Math.abs(projection[0] * camera.width / 2 - camera.intrinsics.fx) > .001 ||
      Math.abs(projection[5] * camera.height / 2 - camera.intrinsics.fy) > .001 ||
      Math.abs(projection[8]) > .00001 || Math.abs(projection[9]) > .00001) {
    throw new Error('SDK draw receipt does not confirm the requested camera pose and intrinsics');
  }
  return projection as unknown as ForgeaxAttachmentSample['projectionMatrix'];
}

/** An opt-in host profile. The two copies are active only while submitting an armed capture draw. */
export function createForgeaxAttachmentCapture({ width, height }: { readonly width: number; readonly height: number }) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError('Attachment capture requires positive integral dimensions');
  }
  const alignedRow = (bytesPerPixel: number) => Math.ceil(width * bytesPerPixel / 256) * 256;
  const featureTextureReadbackBudgetBytes = maxInFlight * height * (alignedRow(4) + alignedRow(8));
  if (!Number.isSafeInteger(featureTextureReadbackBudgetBytes)) throw new RangeError('Attachment readback dimensions overflow the SDK budget');

  let submitting = false;
  const depthFeature = createDepthReadbackFeature(() => submitting);
  const motionFeature = createMotionReadbackFeature(() => submitting);
  const rendererOptions = {
    renderBackend: 'webgpu',
    standardProfile: {
      ...DEFAULT_STANDARD_PROFILE,
      renderPath: 'deferred',
      visibleSurface: true,
      ambientOcclusion: { enabled: true, method: 'gtao', gtao: { temporalFilter: true } },
    },
    features: [depthFeature, motionFeature],
    featureTextureReadbackBudgetBytes,
  } satisfies RendererOptions;

  function bind(scene: ForgeaxAttachmentScene) {
    const { renderer, world, camera, source, canvas } = scene;
    const submittedCameraToWorld = mat4.create();
    const renderCamera = { entityKey: camera };
    let inFlight = 0;

    function submit(frame: FrameMetadata, historyReset?: number) {
      scene.prepare(frame);
      if (frame.width !== width || frame.height !== height || canvas.width !== width || canvas.height !== height) {
        throw new Error('Scene drawing size differs from the attachment capture profile');
      }
      const settings = world.get(camera, Camera).unwrap();
      const matrix = readPresentationWorldMatrix(world, camera);
      if (!matrix || matrix.length !== 16 || settings.projection !== 0 || settings.antialias !== 0 ||
          !Number.isFinite(settings.aspect) || Math.abs(settings.aspect - width / height) > .00001 ||
          !(settings.fov > 0 && settings.fov < Math.PI) || !(settings.near > 0 && settings.far > settings.near)) {
        throw new Error('Attachment capture requires an unjittered perspective camera at the output size');
      }
      const focalY = height / (2 * Math.tan(settings.fov / 2));
      const cameraMetadata: CameraMetadata = {
        ...frame, intrinsics: { fx: width / settings.aspect * focalY / height, fy: focalY, cx: width / 2, cy: height / 2 },
        cameraToWorld: Array.from(matrix) as unknown as CameraMetadata['cameraToWorld'],
        nearMeters: settings.near, farMeters: settings.far,
      };
      if (historyReset !== undefined) {
        if (historyReset === settings.historyVersion) throw new Error('Attachment pre-roll requires a new camera history version');
        world.set(camera, Camera, { historyVersion: historyReset }).unwrap();
      }
      if (!renderer.requestObservation) throw new Error('SDK WebGPU observation is unavailable');
      const armed = renderer.requestObservation(domains);
      if (!armed.ok) throw armed.error;
      submitting = true;
      try {
        const draw = renderer.draw({ source, camera: renderCamera, sampleTimeSeconds: frame.simTick / 60 });
        if (!draw.ok) throw draw.error;
        return { receipt: draw.value, camera: cameraMetadata, historyVersion: historyReset ?? settings.historyVersion };
      } finally {
        submitting = false;
      }
    }

    async function drain(receipt: FrameReceipt) {
      const available = receipt.observationDomains;
      if (available && available.length > 0) {
        const read = await renderer.observe(receipt, { include: available });
        if (!read.ok) throw read.error;
      } else {
        const completed = await receipt.completed;
        if (!completed.ok) throw completed.error;
      }
    }

    async function read(receipt: FrameReceipt, cameraMetadata: CameraMetadata): Promise<ForgeaxAttachmentSample> {
      if (receipt.presentation !== 'ready' || receipt.backendId !== 'webgpu' || receipt.graphGeneration === undefined ||
          !domains.every(domain => receipt.observationDomains?.includes(domain))) {
        await drain(receipt);
        throw new Error('Captured frame was not a ready WebGPU submission with all attachment domains');
      }
      let projectionMatrix;
      try {
        projectionMatrix = verifyCamera(receipt, cameraMetadata, submittedCameraToWorld);
      } catch (error) {
        await drain(receipt);
        throw error;
      }
      const result = await renderer.observe(receipt, { include: domains });
      if (!result.ok) throw result.error;
      const identity = {
        frameId: receipt.frameId, deviceGeneration: receipt.deviceGeneration, graphGeneration: receipt.graphGeneration,
      };
      if (result.value.frameId !== identity.frameId || result.value.deviceGeneration !== identity.deviceGeneration) {
        throw new Error('Observation did not match the requested submission');
      }
      const observed = result.value.observations;
      const rgbSample = observed?.find(value => value.domain === 'final-display');
      const featureSamples = observed?.filter(value => value.domain === 'feature-texture');
      const depthSample = featureSamples?.find(value => value.featureIdentity === depthFeature.identity);
      const temporalSample = featureSamples?.find(value => value.featureIdentity === motionFeature.identity);
      const visibleSample = observed?.find(value => value.domain === 'visible-surface');
      const rgbFormat = rgbSample?.metadata.format;
      if (!rgbSample || rgbSample.colorSpace !== 'srgb' ||
          (rgbFormat !== 'rgba8unorm' && rgbFormat !== 'bgra8unorm' && rgbFormat !== 'rgba8unorm-srgb' && rgbFormat !== 'bgra8unorm-srgb') ||
          depthSample?.metadata.format !== 'r32float' || temporalSample?.metadata.format !== 'rgba16float' ||
          visibleSample?.metadata.format !== 'rgba32uint' || !(visibleSample.records.buffer instanceof ArrayBuffer) ||
          visibleSample.records.length % 16 !== 0) {
        throw new Error('The renderer did not return the requested RGB, depth, TemporalV1 and visible-surface formats');
      }
      const rgb = ownedAttachment(rgbSample, identity, cameraMetadata, 4, 'RGB');
      const depth = ownedAttachment(depthSample, identity, cameraMetadata, 4, 'Depth');
      const temporal = ownedAttachment(temporalSample, identity, cameraMetadata, 8, 'TemporalV1');
      const visible = ownedAttachment(visibleSample, identity, cameraMetadata, 16, 'Visible surface');
      const records = new Uint32Array(visibleSample.records.buffer, visibleSample.records.byteOffset, visibleSample.records.length);
      if (new Set([rgb, depth, temporal, visible].map(item => item.metadata.readbackIdentity)).size !== 4 ||
          new Set([rgb.bytes.buffer, depth.bytes.buffer, temporal.bytes.buffer, visible.bytes.buffer, records.buffer]).size !== 5) {
        throw new Error('Capture attachments do not have independent transferable ownership');
      }
      return {
        camera: cameraMetadata, receipt: identity, projectionMatrix, rendererFrameId: identity.frameId,
        deviceGeneration: identity.deviceGeneration, graphGeneration: identity.graphGeneration,
        colorSpace: rgbSample.colorSpace, format: rgbFormat, bytesPerRow: rgb.metadata.bytesPerRow, bytes: rgb.bytes,
        rgb: { ...rgb, colorSpace: rgbSample.colorSpace }, depth, temporal, visible: { ...visible, records },
      };
    }

    async function confirmWarmup(submission: ReturnType<typeof submit>): Promise<ForgeaxAttachmentWarmupProof> {
      const { camera, receipt } = await read(submission.receipt, submission.camera);
      return { camera, receipt, historyVersion: submission.historyVersion };
    }

    return {
      /** Prepare, arm and submit synchronously before its asynchronous readback. */
      async sample(frame: FrameMetadata) {
        if (inFlight >= maxInFlight) throw new Error('Attachment capture already has two unfinished frames');
        inFlight++;
        try {
          const submission = submit(frame);
          return await read(submission.receipt, submission.camera);
        } finally {
          inFlight--;
        }
      },
      /**
       * Prepare the renderer before recording. With a new historyVersion, submit exactly one
       * pre-roll at the given tick. Call this form only after normal renderer preparation.
       */
      async warmup(frame: FrameMetadata, { timeoutMs = 16_000, historyVersion }: {
        readonly timeoutMs?: number;
        readonly historyVersion?: number;
      } = {}): Promise<ForgeaxAttachmentWarmupProof> {
        if (inFlight !== 0) throw new Error('Attachment capture cannot warm up during another readback');
        if (historyVersion !== undefined &&
            (!Number.isSafeInteger(historyVersion) || historyVersion < 0 || historyVersion > 0xffffffff)) {
          throw new RangeError('Attachment pre-roll history version must be a uint32');
        }
        const timeout = AbortSignal.timeout(timeoutMs);
        const timeoutError = new Error('Attachment capture warmup did not produce a ready frame');
        inFlight = maxInFlight;
        const prepareRenderer = async () => {
          if (historyVersion !== undefined) return confirmWarmup(submit(frame, historyVersion));
          while (!timeout.aborted) {
            const submission = submit(frame);
            const receipt = submission.receipt;
            if (receipt.presentation === 'ready') return confirmWarmup(submission);
            await drain(receipt);
            if (!timeout.aborted && receipt.preparationCompleted) {
              const prepared = await receipt.preparationCompleted;
              if (!prepared.ok) throw prepared.error;
            }
          }
          throw timeoutError;
        };
        return new Promise<ForgeaxAttachmentWarmupProof>((resolve, reject) => {
          const onTimeout = () => reject(timeoutError);
          timeout.addEventListener('abort', onTimeout, { once: true });
          // Keep the slots reserved until the last SDK read settles, including after a caller timeout.
          void prepareRenderer().finally(() => {
            timeout.removeEventListener('abort', onTimeout);
            inFlight = 0;
          }).then(resolve, reject);
        });
      },
    };
  }

  return { rendererOptions, bind };
}
