import { isStoredStructureSnapshot, sameStoredLevelBase } from './stored-structure-data.ts';
import { isStoredEnvironmentSnapshot } from './stored-environment.ts';
import { isStoredFireWeatherSnapshot, validStoredFireWeatherTransition } from './stored-fire-weather.ts';
import { isStoredSurfaceSnapshot, validStoredSurfaceTransition } from './stored-surface.ts';
import { isStoredWaterSnapshot } from './stored-water.ts';
import type {
  JsonValue, PlayerInputEpisodeMetadata, StoredWorldCheckpointEvent, StoredWorldCommitEvent, StoredWorldCommitPayload,
  StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot, TickHash, WorldEditEpisodeMetadata, WorldEditProjection,
  WorldEditProjectionInterval, WorldEditRecord,
} from '../contracts/index.ts';
import type { PlayerInputLog } from '../contracts/services/player-input.ts';
import type {
  AuthoritativeReplayBase, BrowserWorldState, CheckpointInfo, StoredCheckpointSnapshot,
} from '../contracts/services/world.ts';
import {
  createWorldEditEpisodeRecorder, decodeWorldEditEpisode, encodeWorldEditEpisode, hashWorldEditTimeline,
  replayWorldEditEpisode,
} from './world-edit-episode.ts';

export interface StoredWorldEpisodeRecorder {
  /** A duplicate or a publication after the recording window returns false. */
  recordCommit(event: StoredWorldCommitEvent): boolean;
  /** Capture a successful checkpoint save at the current durable revision. */
  recordCheckpoint(event: StoredWorldCheckpointEvent): boolean;
  /** Seals the recorder and computes hashes outside the live fixed-step path. */
  finish(playerInput: PlayerInputLog): Promise<Blob>;
}

function validateWorld(state: BrowserWorldState, worldId?: string) {
  if (state?.schemaVersion !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 0 ||
      !Array.isArray(state.houses) || !Array.isArray(state.undo) ||
      (state.lastHouseId !== null && typeof state.lastHouseId !== 'string') || !isStoredStructureSnapshot(state) ||
      !isStoredEnvironmentSnapshot(state) || !isStoredWaterSnapshot(state) || !isStoredSurfaceSnapshot(state, worldId) ||
      !isStoredFireWeatherSnapshot(state)) {
    throw new TypeError('Invalid persisted world snapshot for the edit episode');
  }
}

function orderCheckpoints(world: BrowserWorldState, checkpoints: readonly StoredCheckpointSnapshot[], worldId?: string) {
  const names = new Set<string>();
  for (const checkpoint of checkpoints) {
    validateWorld(checkpoint.state, worldId);
    if (typeof checkpoint.name !== 'string' || !checkpoint.name.trim() ||
        names.has(checkpoint.name) || checkpoint.state.revision > world.revision || !sameStoredLevelBase(world, checkpoint.state)) {
      throw new RangeError('Invalid or duplicate checkpoint in the world snapshot');
    }
    names.add(checkpoint.name);
  }
  return [...checkpoints].sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
}

function saveCheckpoint(snapshot: StoredWorldEpisodeSnapshot, checkpoint: CheckpointInfo): StoredWorldEpisodeSnapshot {
  if (checkpoint?.revision !== snapshot.world.revision) {
    throw new RangeError('Checkpoint revision must match the current durable world');
  }
  const checkpoints = orderCheckpoints(snapshot.world, [...snapshot.checkpoints, {
    name: checkpoint.name, state: structuredClone(snapshot.world),
  }]);
  return { world: snapshot.world, checkpoints };
}

function validateCommit(payload: StoredWorldCommitPayload, before: BrowserWorldState, worldId?: string) {
  validateWorld(payload?.state, worldId);
  if (typeof payload.origin !== 'string' || !payload.origin.trim() || payload.receipt?.revision !== payload.state.revision) {
    throw new RangeError('Durable commit receipt and world revision do not match, or origin is missing');
  }
  if (!sameStoredLevelBase(before, payload.state)) throw new RangeError('Durable commit changed the immutable level base');
  if (payload.receipt.type !== 'restore-checkpoint' && payload.receipt.type !== 'undo-checkpoint-restore' &&
      payload.receipt.type !== 'clear-world' && payload.receipt.type !== 'world-batch' &&
      payload.receipt.type !== 'undo-world-batch') {
    if (!validStoredSurfaceTransition(before, payload.state, payload.receipt)) throw new RangeError('Invalid stored surface transition');
    if (!validStoredFireWeatherTransition(before, payload.state, payload.receipt)) throw new RangeError('Invalid stored fire and weather transition');
  }
}

function project(snapshot: StoredWorldEpisodeSnapshot): WorldEditProjection {
  // The JSON episode codec validates the optional and untyped portions of persisted world records.
  return { worldRevision: snapshot.world.revision, state: snapshot as unknown as JsonValue };
}

export function createStoredWorldEpisodeRecorder(
  metadata: PlayerInputEpisodeMetadata, base: AuthoritativeReplayBase,
): StoredWorldEpisodeRecorder {
  validateWorld(base.state, base.head.slot);
  if (base.head.worldRevision !== base.state.revision || base.head.seed !== metadata.seed) {
    throw new RangeError('Initial seed and revision must match the durable replay base');
  }

  const header: WorldEditEpisodeMetadata = {
    ...metadata, initialRevision: base.state.revision, projection: 'authoritative-world',
  };
  const world = structuredClone(base.state);
  let snapshot: StoredWorldEpisodeSnapshot = {
    world, checkpoints: orderCheckpoints(world, structuredClone(base.checkpoints), base.head.slot),
  };
  const journal = createWorldEditEpisodeRecorder<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(header, snapshot);
  const intervals: WorldEditProjectionInterval[] = [{ fromTick: header.firstTick - 1, projection: project(snapshot) }];
  let sealed = false;

  function shouldRecord(admittedTick: number): boolean {
    if (!Number.isSafeInteger(admittedTick) || admittedTick < header.firstTick) {
      throw new RangeError('Publication is earlier than the recording window or has an invalid tick');
    }
    if (admittedTick > header.endTick) return false;
    if (sealed) throw new Error('Stored world recording has ended');
    return true;
  }

  function publish(record: WorldEditRecord<StoredWorldEpisodePayload>, next: StoredWorldEpisodeSnapshot): boolean {
    journal.append(record);
    snapshot = next;
    const interval = { fromTick: record.admittedTick, projection: project(next) };
    if (intervals.at(-1)?.fromTick === record.admittedTick) intervals[intervals.length - 1] = interval;
    else intervals.push(interval);
    return true;
  }

  return {
    recordCommit({ admittedTick, requestId, origin, result, planning }) {
      if (typeof result?.duplicate !== 'boolean') throw new TypeError('A durable commit confirmation is required');
      if (result.duplicate || !shouldRecord(admittedTick)) return false;
      const payload = { origin, state: structuredClone(result.state), receipt: result.receipt };
      validateCommit(payload, snapshot.world, base.head.slot);
      return publish({
        kind: 'commit', admittedTick, requestId, baseRevision: snapshot.world.revision,
        worldRevision: payload.state.revision, payload, ...(planning === undefined ? {} : { planning }),
      }, { world: payload.state, checkpoints: snapshot.checkpoints });
    },
    recordCheckpoint({ admittedTick, requestId, checkpoint }) {
      if (!shouldRecord(admittedTick)) return false;
      const next = saveCheckpoint(snapshot, checkpoint);
      return publish({
        kind: 'checkpoint', admittedTick, requestId, baseRevision: snapshot.world.revision,
        worldRevision: snapshot.world.revision, payload: { checkpoint },
      }, next);
    },
    async finish(playerInput) {
      if (sealed) throw new Error('Stored world recording has ended');
      sealed = true;
      const input = structuredClone(playerInput);
      const hashes = await hashWorldEditTimeline(header, intervals);
      return encodeWorldEditEpisode(journal.finish(input, hashes));
    },
  };
}

/** Verifies the persisted world/checkpoint projection. Player inputs are aligned, with no physical simulation in this adapter. */
export async function replayStoredWorldEpisode(blob: Blob): Promise<TickHash[]> {
  const episode = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(blob);
  return replayWorldEditEpisode(episode, (initial) => {
    validateWorld(initial.world);
    let snapshot: StoredWorldEpisodeSnapshot = {
      world: initial.world, checkpoints: orderCheckpoints(initial.world, initial.checkpoints),
    };
    return {
      worldRevision: () => snapshot.world.revision,
      applyTransaction({ kind, payload, worldRevision }) {
        if (kind === 'commit' && payload && 'state' in payload) {
          validateCommit(payload, snapshot.world);
          if (payload.state.revision !== worldRevision) throw new RangeError('Replay commit carries the wrong world revision');
          snapshot = { world: payload.state, checkpoints: snapshot.checkpoints };
        } else if (kind === 'checkpoint' && payload && 'checkpoint' in payload) {
          snapshot = saveCheckpoint(snapshot, payload.checkpoint);
        } else {
          throw new TypeError('Invalid stored-world transaction payload');
        }
      },
      advance() {},
      projectState: () => project(snapshot),
    };
  });
}
