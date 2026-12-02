import type { BrowserWorldState, CheckpointInfo, StoredCheckpointSnapshot, StoredEditReceipt } from './services/world.ts';
import type { EditPlanningProvenance, WorldEditEpisode } from './world-edit-episode.ts';

/** Current saved world and named snapshots. Store head/session identity is outside this projection. */
export interface StoredWorldEpisodeSnapshot {
  readonly world: BrowserWorldState;
  readonly checkpoints: readonly StoredCheckpointSnapshot[];
}

export interface StoredWorldCommitPayload {
  readonly origin: string;
  readonly state: BrowserWorldState;
  readonly receipt: StoredEditReceipt;
}

export interface StoredWorldCheckpointPayload {
  readonly checkpoint: CheckpointInfo;
}

export type StoredWorldEpisodePayload = StoredWorldCommitPayload | StoredWorldCheckpointPayload;
export type StoredWorldEpisode = WorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>;

export interface StoredWorldCommitEvent {
  readonly admittedTick: number;
  readonly requestId: string;
  readonly origin: string;
  readonly result: {
    readonly duplicate: boolean;
    readonly state: BrowserWorldState;
    readonly receipt: StoredEditReceipt;
  };
  readonly planning?: EditPlanningProvenance;
}

export interface StoredWorldCheckpointEvent {
  readonly admittedTick: number;
  readonly requestId: string;
  readonly checkpoint: CheckpointInfo;
}
