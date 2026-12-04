import { defineService } from '../kernel.ts';
import type { Ref } from '../world.ts';

export interface EntityTagRecord {
  readonly ref: Ref;
  readonly tags: readonly string[];
  readonly note?: string;
  readonly updatedRevision: number;
}

export interface EntityChangeEvent {
  readonly sequence: number;
  readonly worldRevision: number;
  readonly simTick: number;
  readonly kind: 'entity-added' | 'entity-updated' | 'entity-removed' | 'tag-added' | 'tag-removed' | 'undo-reverted';
  readonly ref: Ref;
  readonly tags: readonly string[];
  readonly summary: string;
}

export type ChangeStreamReadResult =
  | {
      readonly status: 'ok';
      readonly worldId: string;
      readonly sessionEpoch: number;
      readonly worldRevision: number;
      readonly events: readonly EntityChangeEvent[];
      readonly nextCursor: string;
      readonly hasMore: boolean;
    }
  | {
      readonly status: 'resync-required' | 'invalid-cursor';
      readonly message: string;
      readonly latestCursor: string;
      readonly worldRevision: number;
    };

/** Semantic entity tags and revision-locked multi-client cursor change stream (`QS-04`). */
export interface EntityTagChangeStreamService {
  openSession(worldId: string, sessionEpoch: number, initialRevision: number): void;
  setTags(ref: Ref, tags: readonly string[], worldRevision: number, simTick: number, note?: string): EntityTagRecord;
  removeTags(ref: Ref, tags: readonly string[], worldRevision: number, simTick: number): EntityTagRecord;
  readTags(ref: Ref): EntityTagRecord | null;
  findByTag(tag: string): readonly EntityTagRecord[];
  recordEntityMutation(
    kind: 'entity-added' | 'entity-updated' | 'entity-removed' | 'undo-reverted',
    ref: Ref,
    worldRevision: number,
    simTick: number,
    summary: string,
  ): void;
  /** Reverts state to `targetRevision` on undo while appending an explicit `undo-reverted` event at `newRevision`. */
  recordUndo(revertedAfterRevision: number, newRevision: number, simTick: number, affectedRefs: readonly Ref[]): void;
  poll(cursor: string | null, limit?: number): ChangeStreamReadResult;
}

export const EntityTagChangeStreamService = defineService<EntityTagChangeStreamService>('entity-change-stream@1');
