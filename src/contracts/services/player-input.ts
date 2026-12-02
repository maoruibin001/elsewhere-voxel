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
  readInputLog(): PlayerInputLog;
  startReplay(log: PlayerInputLog): void;
  stopReplay(): void;
}

export const PlayerInputService = defineService<PlayerInputService>('player-input@1');
