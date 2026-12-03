import type {
  ChangeStreamReadResult, EntityChangeEvent, EntityTagChangeStreamService, EntityTagRecord,
} from '../../contracts/services/change-stream.ts';
import type { Ref } from '../../contracts/world.ts';

const MAX_STREAM_EVENTS = 2048;

function refKey(ref: Ref): string {
  return ref.partId ? `${ref.worldId}::${ref.entityId}::${ref.partId}` : `${ref.worldId}::${ref.entityId}`;
}

function normalizeTags(tags: readonly string[]): readonly string[] {
  const unique = new Set<string>();
  for (const raw of tags) {
    const clean = raw.normalize('NFKC').trim();
    if (clean) unique.add(clean);
  }
  return [...unique].sort();
}

export function createEntityTagChangeStreamService(): EntityTagChangeStreamService {
  let activeWorldId = 'prairie';
  let activeSessionEpoch = 1;
  let activeWorldRevision = 0;
  let nextSequence = 1;
  let minRetainedSequence = 1;

  const events: EntityChangeEvent[] = [];
  const tagMap = new Map<string, EntityTagRecord>();
  // History snapshots by worldRevision for exact undo rollback
  const revisionHistory = new Map<number, Map<string, EntityTagRecord>>();

  function snapshotRevision(rev: number): void {
    const copy = new Map<string, EntityTagRecord>();
    for (const [k, v] of tagMap) copy.set(k, v);
    revisionHistory.set(rev, copy);
  }

  function makeCursor(seq: number): string {
    return `cur:${activeWorldId}:${activeSessionEpoch}:${seq}`;
  }

  function pushEvent(
    kind: EntityChangeEvent['kind'],
    ref: Ref,
    worldRevision: number,
    simTick: number,
    tags: readonly string[],
    summary: string,
  ): void {
    activeWorldRevision = Math.max(activeWorldRevision, worldRevision);
    const ev: EntityChangeEvent = {
      sequence: nextSequence++,
      worldRevision,
      simTick,
      kind,
      ref,
      tags,
      summary,
    };
    events.push(ev);
    if (events.length > MAX_STREAM_EVENTS) {
      const removed = events.shift()!;
      minRetainedSequence = events[0]?.sequence ?? removed.sequence + 1;
    }
  }

  snapshotRevision(0);

  return {
    openSession(worldId, sessionEpoch, initialRevision) {
      activeWorldId = worldId;
      activeSessionEpoch = sessionEpoch;
      activeWorldRevision = initialRevision;
      nextSequence = 1;
      minRetainedSequence = 1;
      events.length = 0;
      tagMap.clear();
      revisionHistory.clear();
      snapshotRevision(initialRevision);
    },

    setTags(ref, tags, worldRevision, simTick, note) {
      const key = refKey(ref);
      const existing = tagMap.get(key);
      const merged = normalizeTags([...(existing?.tags ?? []), ...tags]);
      const record: EntityTagRecord = {
        ref,
        tags: merged,
        updatedRevision: worldRevision,
        ...(note !== undefined ? { note } : existing?.note !== undefined ? { note: existing.note } : {}),
      };
      tagMap.set(key, record);
      snapshotRevision(worldRevision);
      pushEvent('tag-added', ref, worldRevision, simTick, merged, `Added tags [${merged.join(', ')}]`);
      return record;
    },

    removeTags(ref, tags, worldRevision, simTick) {
      const key = refKey(ref);
      const toRemove = new Set(normalizeTags(tags));
      const existing = tagMap.get(key);
      const remaining = (existing?.tags ?? []).filter((t) => !toRemove.has(t));
      const record: EntityTagRecord = {
        ref,
        tags: remaining,
        updatedRevision: worldRevision,
        ...(existing?.note !== undefined ? { note: existing.note } : {}),
      };
      if (remaining.length === 0 && !record.note) tagMap.delete(key);
      else tagMap.set(key, record);
      snapshotRevision(worldRevision);
      pushEvent('tag-removed', ref, worldRevision, simTick, remaining, `Removed tags [${[...toRemove].join(', ')}]`);
      return record;
    },

    readTags(ref) {
      return tagMap.get(refKey(ref)) ?? null;
    },

    findByTag(tag) {
      const target = tag.normalize('NFKC').trim();
      if (!target) return [];
      const matches: EntityTagRecord[] = [];
      for (const rec of tagMap.values()) {
        if (rec.tags.includes(target)) matches.push(rec);
      }
      return matches.sort((a, b) => a.ref.entityId.localeCompare(b.ref.entityId));
    },

    recordEntityMutation(kind, ref, worldRevision, simTick, summary) {
      const tags = tagMap.get(refKey(ref))?.tags ?? [];
      if (kind === 'entity-removed') tagMap.delete(refKey(ref));
      snapshotRevision(worldRevision);
      pushEvent(kind, ref, worldRevision, simTick, tags, summary);
    },

    recordUndo(revertedAfterRevision, newRevision, simTick, affectedRefs) {
      // Restore tag map to the latest snapshot <= revertedAfterRevision
      let bestRev = -1;
      let bestSnap: Map<string, EntityTagRecord> | undefined;
      for (const [rev, snap] of revisionHistory) {
        if (rev <= revertedAfterRevision && rev > bestRev) {
          bestRev = rev;
          bestSnap = snap;
        }
      }
      tagMap.clear();
      if (bestSnap) {
        for (const [k, v] of bestSnap) tagMap.set(k, v);
      }
      for (const rev of [...revisionHistory.keys()]) {
        if (rev > revertedAfterRevision) revisionHistory.delete(rev);
      }
      snapshotRevision(newRevision);
      const targets = affectedRefs.length > 0 ? affectedRefs : [{ worldId: activeWorldId, entityId: 'world-root' }];
      for (const ref of targets) {
        const currentTags = tagMap.get(refKey(ref))?.tags ?? [];
        pushEvent('undo-reverted', ref, newRevision, simTick, currentTags, `Undo reverted state to revision ${revertedAfterRevision}`);
      }
    },

    poll(cursor: string | null, limit = 50): ChangeStreamReadResult {
      const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
      let startSeq = 1;

      if (cursor !== null) {
        const parts = cursor.split(':');
        if (parts.length !== 4 || parts[0] !== 'cur') {
          return {
            status: 'invalid-cursor',
            message: 'Cursor format is invalid',
            latestCursor: makeCursor(nextSequence - 1),
            worldRevision: activeWorldRevision,
          };
        }
        const [, worldId, epochStr, seqStr] = parts;
        const epoch = Number(epochStr);
        const seq = Number(seqStr);
        if (!Number.isInteger(epoch) || !Number.isInteger(seq) || seq < 0) {
          return {
            status: 'invalid-cursor',
            message: 'Cursor sequence or epoch is invalid',
            latestCursor: makeCursor(nextSequence - 1),
            worldRevision: activeWorldRevision,
          };
        }
        if (worldId !== activeWorldId || epoch !== activeSessionEpoch || seq + 1 < minRetainedSequence || seq >= nextSequence) {
          return {
            status: 'resync-required',
            message: 'Client session or cursor fell behind retained stream window; full resync required',
            latestCursor: makeCursor(nextSequence - 1),
            worldRevision: activeWorldRevision,
          };
        }
        startSeq = seq + 1;
      } else if (minRetainedSequence > 1) {
        startSeq = minRetainedSequence;
      }

      const available = events.filter((e) => e.sequence >= startSeq);
      const slice = available.slice(0, safeLimit);
      const lastEmitted = slice.at(-1)?.sequence ?? (startSeq - 1);
      return {
        status: 'ok',
        worldId: activeWorldId,
        sessionEpoch: activeSessionEpoch,
        worldRevision: activeWorldRevision,
        events: slice,
        nextCursor: makeCursor(lastEmitted),
        hasMore: available.length > slice.length,
      };
    },
  };
}
