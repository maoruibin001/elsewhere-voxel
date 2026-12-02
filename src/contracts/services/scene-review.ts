import { defineService } from '../kernel.ts';
import type { Quaternion, Ref, Vec3 } from '../world.ts';

export interface SceneReviewStamp {
  readonly candidateId: string;
  readonly worldId: string;
  readonly sessionEpoch: number;
  readonly worldRevision: number;
  readonly simTick: number;
}

export interface SceneReviewCamera {
  readonly positionMeters: Vec3;
  /** World-space orientation in xyzw order. */
  readonly orientation: Quaternion;
  readonly verticalFovRadians: number;
  readonly nearMeters: number;
  readonly farMeters: number;
  readonly width: number;
  readonly height: number;
}

export interface SceneReviewFailure {
  readonly ok: false;
  readonly reason: 'INVALID_INPUT' | 'NOT_READY' | 'BUSY' | 'STALE_VIEW' | 'RAYCAST_FAILED' | 'CAPTURE_FAILED' |
    'INVALID_READBACK' | 'CAMERA_MISMATCH' | 'CANCELLED';
  readonly message: string;
}

export type SceneReviewObservation = { readonly ok: true; readonly stamp: SceneReviewStamp; readonly camera: SceneReviewCamera } |
  (SceneReviewFailure & { readonly reason: 'NOT_READY' | 'BUSY' });

export interface SceneReviewRay {
  readonly fromMeters: Vec3;
  /** Unit vector in world coordinates. */
  readonly direction: Vec3;
  readonly distanceMeters: number;
}

export interface SceneReviewRayHit {
  readonly pointMeters: Vec3;
  readonly distanceMeters: number;
  /** Use the active world's stable reference when the native hit has a binding. */
  readonly ref: Ref | null;
}

export type SceneReviewSightline = SceneReviewFailure | {
  readonly ok: true;
  readonly visible: boolean;
  readonly blocked: boolean;
  readonly stamp: SceneReviewStamp;
  readonly cameraKey: string;
  readonly fromMeters: Vec3;
  readonly toMeters: Vec3;
  readonly pointMeters: Vec3;
  readonly distanceMeters: number;
  readonly ref: Ref | null;
};

export interface SceneReviewCaptureFrame {
  readonly stamp: SceneReviewStamp;
  /** Engine render submission that produced both the camera and PNG. */
  readonly frameId: number;
  readonly camera: SceneReviewCamera;
  readonly png: Blob;
}

export interface SceneReviewCapture extends SceneReviewCaptureFrame {
  readonly requestId: string;
  readonly cameraKey: string;
}

export interface SceneReviewHost {
  /** Reports the active committed scene and actual camera. Preview and publication return BUSY. */
  observe(): SceneReviewObservation;
  /** Reads committed native collision. The host excludes the player and non-blocking objects. */
  raycast(ray: SceneReviewRay): { readonly ok: true; readonly hit: SceneReviewRayHit | null } |
    (SceneReviewFailure & { readonly reason: 'RAYCAST_FAILED' });
  /** Captures an actual completed renderer submission at the requested camera. */
  capture(camera: SceneReviewCamera, signal?: AbortSignal): Promise<SceneReviewCaptureFrame>;
}

export interface SceneReviewSession {
  sightline(request: { readonly toMeters: Vec3; readonly fromMeters?: Vec3 }): SceneReviewSightline;
  capture(request: { readonly requestId: string; readonly camera?: SceneReviewCamera; readonly signal?: AbortSignal }):
    Promise<{ readonly ok: true; readonly capture: SceneReviewCapture } | SceneReviewFailure>;
  compare(a: SceneReviewCapture, b: SceneReviewCapture):
    { readonly ok: true; readonly cameraKey: string; readonly a: SceneReviewCapture; readonly b: SceneReviewCapture } | SceneReviewFailure;
}

export interface SceneReviewService {
  bind(host: SceneReviewHost): SceneReviewSession;
}

export const SceneReviewService = defineService<SceneReviewService>('scene-review@1');
