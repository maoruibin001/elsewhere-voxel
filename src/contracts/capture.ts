export type CaptureChannelId =
  | 'rgb' | 'depth' | 'normal' | 'instanceId' | 'partId' | 'semanticId' | 'motionVector' | 'camera';

export interface FrameMetadata {
  readonly candidateId: string;
  readonly episodeId: string;
  readonly frameId: number;
  readonly simTick: number;
  readonly worldRevision: number;
  readonly width: number;
  readonly height: number;
}

export interface FrameChannelMetadata extends FrameMetadata {
  readonly channel: CaptureChannelId;
  readonly encoding: 'png' | 'exr' | 'video' | 'jsonl';
}

export interface CameraMetadata extends FrameMetadata {
  /** Pinhole intrinsics in pixel units, origin at the top-left. */
  readonly intrinsics: {
    readonly fx: number;
    readonly fy: number;
    readonly cx: number;
    readonly cy: number;
  };
  /** Column-major camera-to-world homogeneous transform, in world metres. */
  readonly cameraToWorld: readonly [
    number, number, number, number, number, number, number, number,
    number, number, number, number, number, number, number, number,
  ];
  readonly nearMeters: number;
  readonly farMeters: number;
}

export interface CandidateManifest {
  readonly candidateId: string;
  readonly gameSha: string;
  readonly engineSha: string;
  readonly modelingGitlink: string;
  readonly lockDigest: string;
  readonly cliIdentity: string;
  readonly sdkDigest: string;
  readonly wasmDigests: Readonly<Record<string, string>>;
  readonly packDigests: Readonly<Record<string, string>>;
  readonly browserBackend: string;
}
