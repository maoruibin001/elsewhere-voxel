import { defineService } from '../kernel.ts';
import type { PlayerCameraAnchor, PlayerCameraSnapshot } from './player-camera.ts';
import type { WaterWorldSession } from './water-world.ts';

export interface PlayerMotionPort {
  /** A supplied scale applies to horizontal movement only. Omission uses normal speed. */
  move(keys: Pick<ReadonlySet<string>, 'has'>, horizontalSpeedScale?: number): boolean | void;
  turn(dx: number, dy: number): void;
  /** Copies the actor center and follow-camera yaw. An unready scene returns false. */
  readCameraAnchor?(out: PlayerCameraAnchor): boolean;
  /** Writes the physical capsule's feet in metres, and returns its full height or zero when unavailable. */
  readWaterBody?(feetMeters: [number, number, number]): number;
  /** Supplies the active scene's read-only water sampler for the last completed simulation step. */
  readWaterWorld?(): Pick<WaterWorldSession, 'sampleImmersion'> | undefined;
}

export interface PlayerInputSample {
  readonly simTick: number;
  /**
   * Bits 0–4 are W, A, S, D and Space in that order.
   * Bits 5 (32) and 6 (64) independently track ShiftLeft and ShiftRight.
   * Slow movement stays active while either Shift key is held.
   */
  readonly buttons: number;
  /** Flat sequence of dx, dy pairs in browser event order. */
  readonly look: readonly number[];
  readonly paused: boolean;
  /** One F6 press, excluding autorepeat. Omitted while paused. */
  readonly overviewToggle?: true;
  /** Nonzero signed wheel detents in [-64, 64]. Positive zooms in. Omitted while paused. */
  readonly overviewWheel?: number;
}

export interface PlayerInputLog {
  readonly schemaVersion: 1;
  readonly discardedTicks: number;
  readonly discardedLookEvents: number;
  readonly samples: readonly PlayerInputSample[];
  /** Camera state just before the first sample. Omission means player view with 90° overview FOV. */
  readonly initialCamera?: PlayerCameraSnapshot;
}

export interface PlayerKinematicState {
  x: number;
  y: number;
  z: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  rotationW: number;
  verticalSpeed: number;
  yaw: number;
  pitch: number;
  grounded: boolean;
}

export interface PlayerStateTrace {
  /** Copies the current tick synchronously. The caller can reuse the state object. */
  append(simTick: number, state: Readonly<PlayerKinematicState>): void;
  /** Finishes a complete trace once as EWPS v1. */
  finish(): Blob;
}

export type PlayerStateTraceComparison =
  | { readonly equal: true; readonly comparedTicks: number }
  | { readonly equal: false; readonly divergence: {
    readonly simTick: number;
    readonly field: keyof PlayerKinematicState | 'firstTick' | 'endTick';
    readonly expected: number | boolean;
    readonly actual: number | boolean;
  } };

export interface PlayerInputService {
  bindMotion(port: PlayerMotionPort): () => void;
  setKey(code: string, pressed: boolean): boolean;
  addLookDelta(dx: number, dy: number): void;
  /** Queues signed integer wheel detents for the next fixed input step, when supported. */
  addWheelSteps?(steps: number): boolean;
  clearLiveInput(): void;
  setPaused(paused: boolean): void;
  consumeMotionChange(): boolean;
  /** Returns the recent 4,096-tick history. */
  readInputLog(): PlayerInputLog;
  startReplay(log: PlayerInputLog): void;
  stopReplay(): void;

  /** Begins a single 36,000-tick recording at the next tick, with inclusive endpoints. Recording and replay are exclusive. */
  startEpisodeRecording(): { readonly firstTick: number; readonly endTick: number; readonly tickRateHz: 60 };
  /** Call after the last engine advance returns successfully. An incomplete recording can continue; a lossy one is released. */
  finishEpisodeRecording(): PlayerInputLog;
  /** Releases the active recording and keeps the recent input history. */
  cancelEpisodeRecording(): void;

  /** Optional D2-04 capability. The inclusive range allows tick zero and at most 36,001 rows. */
  createStateTrace?(firstTick: number, endTick: number): PlayerStateTrace;
  /** Checks complete EWPS v1 traces and reports the first exact scalar, grounded or range difference. */
  compareStateTraces?(expected: Blob, actual: Blob): Promise<PlayerStateTraceComparison>;
}

export const PlayerInputService = defineService<PlayerInputService>('player-input@1');
