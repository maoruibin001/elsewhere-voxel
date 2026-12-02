export type MatchSide = 0 | 1;

interface MatchPosition {
  readonly session: number;
  readonly tick: number;
}

export type MatchInput = MatchPosition & (
  | { readonly kind: 'start'; readonly durationTicks: number }
  | { readonly kind: 'score'; readonly side: MatchSide; readonly points: number }
  | { readonly kind: 'reset' }
);

export interface MatchReadback {
  readonly tick: number;
  /** Highest session that started. A reset preserves it to exclude stale inputs. */
  readonly session: number;
  readonly phase: 'idle' | 'running' | 'expired';
  readonly deadlineTick: number | null;
  readonly remainingTicks: number;
  readonly scores: readonly [number, number];
  readonly outcome: MatchSide | 'tie' | null;
}
