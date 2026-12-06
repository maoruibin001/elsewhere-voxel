import type { BrowserWorldState, BrowserWorldStore, DynamicPropsArchive } from '../src/contracts/services/world.ts';
import { normalizeStoredDynamicPropsArchive } from '../src/kernel/stored-dynamic-props.ts';

export interface DynamicPropsScenePort {
  snapshotDynamicProps?(worldRevision: number): DynamicPropsArchive | undefined;
  markDynamicPropsSaved?(): void;
  restoreDynamicProps?(archive: DynamicPropsArchive | null): boolean;
  hasUnsavedDynamicProps?(): boolean;
}

export interface DynamicPropsHandoffStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DynamicPropsSaveContext {
  readonly store: Pick<BrowserWorldStore, 'state' | 'saveSettledDynamicProps'>;
  readonly scene: DynamicPropsScenePort;
  readonly slot: string;
  readonly writerEpoch: number | null | undefined;
  readonly isCurrent: () => boolean;
  readonly allowDuringSwitch?: boolean;
}

export interface DynamicPropsSaveResult {
  readonly saved: boolean;
  readonly handoffWritten?: boolean;
  readonly reason?: string;
}

export interface DynamicPropsConsumeHandoffInput {
  readonly slot: string;
  readonly currentWriterEpoch: number | null | undefined;
  readonly worldState: BrowserWorldState;
}

interface DynamicPropsUnloadHandoff {
  readonly schemaVersion: 1;
  readonly slot: string;
  readonly writerEpoch: number | null;
  readonly worldRevision: number;
  readonly archive: DynamicPropsArchive;
}

export interface DynamicPropsPersistenceCoordinator {
  /** Invalidates all queued/in-flight saves (call on slot switch, cancel/rollback, pagehide, close). */
  invalidate(): number;
  currentToken(): number;
  save(context: DynamicPropsSaveContext): Promise<DynamicPropsSaveResult>;
  /**
   * Synchronously invalidates all prior queued saves, writes a tiny slot+epoch+revision-bound
   * synchronous exit handoff (for immediate `pagehide` reloads where async IndexedDB aborts),
   * dispatches best-effort `store.saveSettledDynamicProps`, and seals the session token.
   */
  flushFinal(context: Omit<DynamicPropsSaveContext, 'allowDuringSwitch'>): Promise<DynamicPropsSaveResult>;
  /**
   * One-shot reads, strictly verifies (slot, adjacent writerEpoch, worldRevision, active pushable
   * structure id/opsKey), and deletes any pending unload handoff for `slot`.
   */
  consumeHandoff(input: DynamicPropsConsumeHandoffInput): DynamicPropsArchive | null;
  /** Removes any pending unload handoff for `slot` (e.g. on authoritative world revision commit). */
  clearHandoff(slot: string): void;
}

const HANDOFF_KEY_PREFIX = 'elsewhere:v1:dynamic-props-handoff:';

function handoffKey(slot: string): string {
  return HANDOFF_KEY_PREFIX + slot;
}

function defaultStorage(): DynamicPropsHandoffStorage | undefined {
  try {
    return typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : undefined;
  } catch {
    return undefined;
  }
}

function normalizeEpoch(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

/**
 * Serializes dynamic-prop pose writes and guarantees that lease loss, cancellation,
 * level/slot switching, revision advance, or page close can never write a stale crate
 * pose into a new slot or new session.
 *
 * Normal gameplay persists asynchronously via IndexedDB only (zero per-frame sync writes).
 * Only `flushFinal` (pagehide) writes a tiny synchronous `sessionStorage` handoff bound to
 * `(slot, writerEpoch, worldRevision, opsKey)` so immediate browser reloads retain the pose
 * even when Chromium aborts in-flight IndexedDB transactions during teardown.
 *
 * Handoff cleanup after an async IDB write uses strict generation + compare-and-swap (CAS)
 * matching so an older in-flight `save()` resolving after a newer `flushFinal()` can never
 * delete the newer emergency handoff.
 */
export function createDynamicPropsPersistenceCoordinator(
  storageOverride?: DynamicPropsHandoffStorage | null,
): DynamicPropsPersistenceCoordinator {
  let sessionToken = 0;
  let handoffGeneration = 0;
  let inFlight: Promise<unknown> = Promise.resolve();

  function getStorage(): DynamicPropsHandoffStorage | undefined {
    return storageOverride === undefined ? defaultStorage() : (storageOverride ?? undefined);
  }

  function clearHandoff(slot: string): void {
    if (!slot) return;
    try {
      getStorage()?.removeItem(handoffKey(slot));
    } catch {}
  }

  function serializeHandoff(slot: string, writerEpoch: number | null, archive: DynamicPropsArchive): string {
    const payload: DynamicPropsUnloadHandoff = {
      schemaVersion: 1,
      slot,
      writerEpoch,
      worldRevision: archive.worldRevision,
      archive,
    };
    return JSON.stringify(payload);
  }

  function writeHandoff(slot: string, writerEpoch: number | null, archive: DynamicPropsArchive): string | null {
    if (!slot) return null;
    const storage = getStorage();
    if (!storage) return null;
    const serialized = serializeHandoff(slot, writerEpoch, archive);
    try {
      handoffGeneration += 1;
      storage.setItem(handoffKey(slot), serialized);
      return serialized;
    } catch {
      return null;
    }
  }

  /**
   * Compare-and-swap cleanup: only removes the stored handoff if it matches the exact
   * serialized `(slot, writerEpoch, worldRevision, archive)` that was just durably committed.
   */
  function clearHandoffIfMatches(slot: string, expectedSerialized: string): void {
    if (!slot) return;
    const storage = getStorage();
    if (!storage) return;
    const key = handoffKey(slot);
    try {
      const currentRaw = storage.getItem(key);
      if (currentRaw === expectedSerialized) {
        storage.removeItem(key);
      }
    } catch {}
  }

  function consumeHandoff(input: DynamicPropsConsumeHandoffInput): DynamicPropsArchive | null {
    const { slot, currentWriterEpoch, worldState } = input;
    if (!slot) return null;
    const storage = getStorage();
    if (!storage) return null;
    const key = handoffKey(slot);
    let raw: string | null = null;
    try {
      raw = storage.getItem(key);
      if (raw !== null) storage.removeItem(key);
    } catch {
      return null;
    }
    if (!raw) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.schemaVersion !== 1 || record.slot !== slot) return null;
    if (record.worldRevision !== worldState.revision) return null;

    const currentEpoch = normalizeEpoch(currentWriterEpoch);
    const savedEpoch = record.writerEpoch === null ? null
      : (typeof record.writerEpoch === 'number' && Number.isSafeInteger(record.writerEpoch) && record.writerEpoch >= 1
          ? record.writerEpoch : undefined);
    if (savedEpoch === undefined) return null;
    if (currentEpoch !== null) {
      // Strict lease continuity: exiting session must be the immediate predecessor epoch (E -> E + 1).
      if (savedEpoch !== currentEpoch - 1) return null;
    } else if (savedEpoch !== null) {
      return null;
    }

    return normalizeStoredDynamicPropsArchive(record.archive, worldState);
  }

  function invalidate(): number {
    sessionToken += 1;
    return sessionToken;
  }

  function currentToken(): number {
    return sessionToken;
  }

  function mapErrorReason(error: unknown): string {
    return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code
      : 'WRITE_FAILED';
  }

  function save(context: DynamicPropsSaveContext): Promise<DynamicPropsSaveResult> {
    const { store, scene, slot, writerEpoch, isCurrent, allowDuringSwitch = false } = context;
    if (!scene?.snapshotDynamicProps || !store?.saveSettledDynamicProps) {
      return Promise.resolve({ saved: false, reason: 'UNAVAILABLE' });
    }
    if (!allowDuringSwitch && !isCurrent()) {
      return Promise.resolve({ saved: false, reason: 'STALE_CONTEXT' });
    }
    const capturedToken = sessionToken;
    const capturedHandoffGeneration = handoffGeneration;
    const expectedRevision = store.state.revision;
    const archive = scene.snapshotDynamicProps(expectedRevision);
    if (!archive) {
      return Promise.resolve({ saved: false, reason: 'EMPTY' });
    }
    const committedSerialized = serializeHandoff(slot, normalizeEpoch(writerEpoch), archive);

    const run = inFlight.then(async () => {
      if (capturedToken !== sessionToken) {
        return { saved: false, reason: 'INVALIDATED' } as const;
      }
      if (!allowDuringSwitch && !isCurrent()) {
        return { saved: false, reason: 'STALE_CONTEXT' } as const;
      }
      if (store.state.revision !== archive.worldRevision) {
        return { saved: false, reason: 'REVISION_CHANGED' } as const;
      }
      const result = await store.saveSettledDynamicProps!(archive);
      if (!result.ok) {
        return { saved: false, reason: result.reason } as const;
      }
      // CAS cleanup: never touch a newer emergency handoff written while this save was in flight.
      if (capturedToken === sessionToken && capturedHandoffGeneration === handoffGeneration) {
        clearHandoffIfMatches(slot, committedSerialized);
        if (allowDuringSwitch || isCurrent()) {
          scene.markDynamicPropsSaved?.();
        }
      }
      return { saved: true } as const;
    }).catch((error: unknown) => ({ saved: false, reason: mapErrorReason(error) } as const));

    inFlight = run.catch(() => {});
    return run;
  }

  function flushFinal(context: Omit<DynamicPropsSaveContext, 'allowDuringSwitch'>): Promise<DynamicPropsSaveResult> {
    // 1. Cancel all previously queued promises immediately so delayed old writes cannot fire.
    invalidate();
    const { store, scene, slot, writerEpoch, isCurrent } = context;
    if (!scene?.snapshotDynamicProps || !store?.saveSettledDynamicProps) {
      invalidate();
      return Promise.resolve({ saved: false, handoffWritten: false, reason: 'UNAVAILABLE' });
    }
    if (!isCurrent()) {
      invalidate();
      return Promise.resolve({ saved: false, handoffWritten: false, reason: 'STALE_CONTEXT' });
    }
    const expectedRevision = store.state.revision;
    const archive = scene.snapshotDynamicProps(expectedRevision);
    if (!archive) {
      invalidate();
      return Promise.resolve({ saved: false, handoffWritten: false, reason: 'EMPTY' });
    }

    // 2. Write tiny synchronous exit handoff keyed by slot + writerEpoch + worldRevision
    //    before async teardown can abort IndexedDB.
    const serialized = writeHandoff(slot, normalizeEpoch(writerEpoch), archive);
    const handoffWritten = serialized !== null;
    const myHandoffGeneration = handoffGeneration;

    // 3. Also dispatch best-effort IndexedDB write synchronously before `store.close()`.
    let writePromise: ReturnType<NonNullable<typeof store.saveSettledDynamicProps>>;
    try {
      writePromise = store.saveSettledDynamicProps(archive);
    } catch (error: unknown) {
      invalidate();
      return Promise.resolve({ saved: false, handoffWritten, reason: mapErrorReason(error) });
    }

    // 4. Seal the coordinator token immediately so no further saves can slip in after pagehide.
    invalidate();

    const settled = Promise.resolve(writePromise).then(result => {
      if (!result.ok) return { saved: false, handoffWritten, reason: result.reason } as const;
      // CAS cleanup: only clear the exact handoff record written by this flushFinal.
      if (serialized !== null && myHandoffGeneration === handoffGeneration) {
        clearHandoffIfMatches(slot, serialized);
      }
      scene.markDynamicPropsSaved?.();
      return { saved: true, handoffWritten } as const;
    }).catch((error: unknown) => ({ saved: false, handoffWritten, reason: mapErrorReason(error) } as const));

    inFlight = settled.catch(() => {});
    return settled;
  }

  return { invalidate, currentToken, save, flushFinal, consumeHandoff, clearHandoff };
}
