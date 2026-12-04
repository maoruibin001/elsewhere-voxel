export interface TickHash {
  readonly simTick: number;
  readonly sha256: string;
}

export interface PlayerInputEpisodeMetadata {
  readonly candidateId: string;
  readonly seed: number;
  readonly tickRateHz: number;
  readonly firstTick: number;
  readonly endTick: number;
}
