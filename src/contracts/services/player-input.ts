import { defineService } from '../kernel.ts';

export interface PlayerMotionPort {
  move(keys: Pick<ReadonlySet<string>, 'has'>): boolean | void;
  turn(dx: number, dy: number): void;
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
}

export interface PlayerInputLog {
  readonly schemaVersion: 1;
  readonly discardedTicks: number;
  readonly discardedLookEvents: number;
  readonly samples: readonly PlayerInputSample[];
}

export interface PlayerInputService {
  bindMotion(port: PlayerMotionPort): () => void;
  setKey(code: string, pressed: boolean): boolean;
  addLookDelta(dx: number, dy: number): void;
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
}

export const PlayerInputService = defineService<PlayerInputService>('player-input@1');
