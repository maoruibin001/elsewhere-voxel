import type { ChunkDiff, WorldPatch } from '../../contracts/command.ts';
import type {
  ChunkPatchCancellation, ChunkPatchFailure, ChunkPatchInitialState, ChunkPatchInspection, ChunkPatchPreparation,
  ChunkPatchPublication, ChunkPatchPublisher, ChunkPatchSnapshot, PreparedChunkPatch,
} from '../../contracts/services/chunk-patch.ts';
import type { ChunkKey, ChunkRecord, MaterialId } from '../../contracts/world.ts';
import { fillChunk, fillInitialChunk } from './chunk-fill.ts';
import { chunkVolume, parseChunkAddress, type ChunkAddress } from './chunk-grid.ts';
import { chunkKeys, lookupChunk, updateChunks, type ChunkChange, type ChunkIndex } from './chunk-index.ts';
import { ChunkPatchRejected, isMaterialId, isRevision, planChunkFills } from './chunk-preflight.ts';

interface PublishedState {
  readonly index: ChunkIndex;
  readonly snapshot: ChunkPatchSnapshot;
}

interface ChunkDependency {
  readonly address: ChunkAddress;
  readonly revision: number | null;
}

interface Candidate {
  readonly dependencies: readonly ChunkDependency[];
  readonly next: PublishedState;
  readonly receipt: Extract<ChunkPatchPublication, { ok: true }>;
  readonly inspection: Extract<ChunkPatchInspection, { ok: true }>;
}

interface PreparedEntry {
  candidate: Candidate | ChunkPatchFailure;
}

const wrongPublisher = failure('PUBLISH_REJECTED', 'Unknown prepared patch for this publisher');
const usedHandle = failure('PUBLISH_REJECTED', 'Prepared patch has already been published');
const cancelledHandle = failure('PUBLISH_REJECTED', 'Prepared patch has been cancelled');
const cancelled = Object.freeze({ ok: true });
const changedWorld = failure('CONFLICT', 'The prepared patch world revision is stale');
const changedChunk = failure('CONFLICT', 'A touched chunk revision is stale');

function failure(code: ChunkPatchFailure['code'], message: string): ChunkPatchFailure {
  return Object.freeze({ ok: false, code, message });
}

function copyChunk(record: ChunkRecord): ChunkRecord {
  const { key, revision, palette, cells } = record;
  return Object.freeze({
    key, revision, palette: Object.freeze([...palette]),
    cells: cells instanceof Uint8Array ? new Uint8Array(cells) : new Uint16Array(cells),
  });
}

function initialIndex({ worldRevision, chunks = [] }: ChunkPatchInitialState): ChunkIndex {
  if (!isRevision(worldRevision)) throw new RangeError('Invalid initial world revision');
  const keys = new Set<ChunkKey>();
  const changes: ChunkChange[] = [];
  for (const record of chunks) {
    const address = typeof record?.key === 'string' ? parseChunkAddress(record.key) : undefined;
    if (!address || keys.has(address.key)) throw new TypeError('Malformed or duplicate initial chunk key');
    const { palette, cells, revision } = record;
    if (!isRevision(revision) || revision > worldRevision) throw new RangeError('Invalid initial chunk revision');
    if (!(cells instanceof Uint8Array || cells instanceof Uint16Array) || cells.length !== chunkVolume ||
        !Array.isArray(palette) || palette.length > (cells instanceof Uint8Array ? 255 : chunkVolume) ||
        [...palette].some(material => !isMaterialId(material)) || new Set(palette).size !== palette.length) {
      throw new TypeError('Invalid initial chunk palette or buffer');
    }
    const copy = copyChunk(record);
    if (copy.cells.some(index => index > copy.palette.length)) throw new RangeError('Initial chunk index is outside its palette');
    keys.add(address.key);
    changes.push({ address, next: copy });
  }
  return updateChunks(new Map(), changes);
}

function publishedState(worldRevision: number, index: ChunkIndex): PublishedState {
  return {
    index,
    snapshot: Object.freeze({
      worldRevision,
      chunkKeys: () => chunkKeys(index),
      readChunk(key: ChunkKey): ChunkRecord | undefined {
        const address = typeof key === 'string' ? parseChunkAddress(key) : undefined;
        const record = address && lookupChunk(index, address);
        return record && copyChunk(record);
      },
    }),
  };
}

/** Creates an isolated initial snapshot from the same bounded raster path as a world edit. */
export function prepareInitialChunkSnapshot(patch: WorldPatch, allowedMaterials: ReadonlySet<MaterialId>):
  { readonly ok: true; readonly snapshot: ChunkPatchSnapshot } | ChunkPatchFailure {
  try {
    const plans = planChunkFills(patch, 0, allowedMaterials);
    const changes: ChunkChange[] = [];
    for (const { address, fills } of plans) {
      const edit = fillInitialChunk(address, fills);
      if (edit) changes.push(edit);
    }
    return { ok: true, snapshot: publishedState(0, updateChunks(new Map(), changes)).snapshot };
  } catch (error) {
    if (!(error instanceof ChunkPatchRejected)) throw error;
    return failure(error.code, error.message);
  }
}

export function createChunkPatchPublisher(initial: ChunkPatchInitialState): ChunkPatchPublisher {
  const allowedMaterials = new Set(initial.allowedMaterials);
  let current = publishedState(initial.worldRevision, initialIndex(initial));
  const preparedEntries = new WeakMap<PreparedChunkPatch, PreparedEntry>();

  /** @hot */
  function liveCandidate(prepared: PreparedChunkPatch, entry: PreparedEntry): Candidate | ChunkPatchFailure {
    const candidate = entry.candidate;
    if ('ok' in candidate) return candidate;
    if (prepared.baseRevision !== current.snapshot.worldRevision) return changedWorld;
    return candidate;
  }

  return {
    /** @hot */
    snapshot() {
      return current.snapshot;
    },

    prepare(patch: WorldPatch): ChunkPatchPreparation {
      const base = current;
      const baseRevision = base.snapshot.worldRevision;
      try {
        const plans = planChunkFills(patch, baseRevision, allowedMaterials);
        const before = plans.map(({ address }) => lookupChunk(base.index, address));
        const dependencies: ChunkDependency[] = [];
        for (let index = 0; index < plans.length; index++) {
          const { address } = plans[index]!;
          const priorRevision = before[index]?.revision ?? null;
          const required = patch.dependencies.chunkRevision?.[address.key];
          if (required !== undefined && required !== priorRevision) return changedChunk;
          dependencies.push({ address, revision: priorRevision });
        }

        const nextRevision = baseRevision + 1;
        const changes: ChunkChange[] = [];
        const diffs: ChunkDiff[] = [];
        for (let index = 0; index < plans.length; index++) {
          const { address, fills } = plans[index]!;
          const edit = fillChunk(address, before[index], fills, nextRevision);
          if (!edit) continue;
          changes.push(edit);
          diffs.push(edit.diff);
        }

        const next = publishedState(nextRevision, updateChunks(base.index, changes));
        const prepared = Object.freeze({ baseRevision, nextRevision }) as PreparedChunkPatch;
        const receipt = Object.freeze({ ok: true, snapshot: next.snapshot, chunkDiffs: Object.freeze(diffs) });
        const inspection = Object.freeze({
          ok: true,
          snapshot: next.snapshot,
          changedChunkKeys: Object.freeze(diffs.map(diff => diff.key)),
        });
        preparedEntries.set(prepared, { candidate: { dependencies, next, receipt, inspection } });
        return { ok: true, prepared };
      } catch (error) {
        if (!(error instanceof ChunkPatchRejected)) throw error;
        return failure(error.code, error.message);
      }
    },

    inspectPrepared(prepared: PreparedChunkPatch): ChunkPatchInspection {
      const entry = preparedEntries.get(prepared);
      if (!entry) return wrongPublisher;
      const candidate = liveCandidate(prepared, entry);
      return 'ok' in candidate ? candidate : candidate.inspection;
    },

    cancel(prepared: PreparedChunkPatch): ChunkPatchCancellation {
      const entry = preparedEntries.get(prepared);
      if (!entry) return wrongPublisher;
      const candidate = liveCandidate(prepared, entry);
      if ('ok' in candidate) return candidate;
      entry.candidate = cancelledHandle;
      return cancelled;
    },

    /** @hot */
    publish(prepared: PreparedChunkPatch): ChunkPatchPublication {
      const entry = preparedEntries.get(prepared);
      if (!entry) return wrongPublisher;
      const candidate = liveCandidate(prepared, entry);
      if ('ok' in candidate) return candidate;
      for (let index = 0; index < candidate.dependencies.length; index++) {
        const dependency = candidate.dependencies[index]!;
        const revision = lookupChunk(current.index, dependency.address)?.revision ?? null;
        if (revision !== dependency.revision) return changedChunk;
      }

      current = candidate.next;
      entry.candidate = usedHandle;
      return candidate.receipt;
    },
  };
}
