import type { WorldOp, WorldPatch } from '../command.ts';
import { defineRegistry, defineService } from '../kernel.ts';
import type { MaterialId, Pose } from '../world.ts';
import type { StoredWorldHead } from './world.ts';

export interface LevelRef {
  readonly id: string;
  /** Positive content revision. Preserve this exact value in saved identities. */
  readonly revision: number;
}

export interface LevelCatalogEntry extends LevelRef {
  /** Manifest schema, versioned separately from the content revision. */
  readonly schemaVersion: 1;
  readonly title: string;
  /** Exact versioned service IDs, such as chunk-patch@1. */
  readonly requires: readonly string[];
  readonly rules: readonly string[];
  readonly panels: readonly string[];
  /** World-space origin in metres, with a quarter-turn yaw. */
  readonly spawn: Pose;
}

export interface LevelDef extends LevelCatalogEntry {
  /** Applied in order. Half-open XYZ bounds use integer world cells at 0.25 m per cell. */
  readonly setup: readonly Extract<WorldOp, { type: 'fillBox' }>[];
}

export type LevelKey = `${string}@${number}`;

/** Register immutable manifests under their exact id@revision identity. */
export const Levels = defineRegistry<LevelKey, LevelDef>('levels@1');

export interface LevelPreparationContext {
  readonly worldRevision: number;
  readonly services: ReadonlySet<string>;
  readonly materials: ReadonlySet<MaterialId>;
  readonly rules: ReadonlySet<string>;
  readonly panels: ReadonlySet<string>;
}

export interface LevelFailure {
  readonly ok: false;
  readonly code: 'INVALID_INPUT' | 'RESOURCE_LIMIT' | 'NOT_FOUND' | 'MISSING_DEPENDENCY';
  readonly path: string;
  readonly message: string;
}

export type LevelLookup = { readonly ok: true; readonly level: LevelCatalogEntry } | LevelFailure;

export type LevelPreparation =
  | {
      readonly ok: true;
      readonly level: LevelCatalogEntry;
      /** Host-observed base world revision, including for an empty setup. */
      readonly worldRevision: number;
      /** An empty setup returns null. */
      readonly patch: WorldPatch | null;
    }
  | LevelFailure;

export interface LevelSaveSelection extends LevelRef {
  /** 1–48 ASCII letters, digits, underscores or dashes, beginning with a letter or digit. */
  readonly slotId: string;
}

export interface LevelSessionTarget {
  readonly level: LevelCatalogEntry;
  readonly slotId: string;
  /** `level:<id>@<revision>:<slotId>`, except `prairie@1/default` keeps `prairie`. */
  readonly storageSlot: string;
}

export interface LevelSwitchCandidate {
  readonly target: LevelSessionTarget;
  /** Version-zero terrain for a fresh save. Existing saves supply their restored world. */
  readonly initialTerrain: WorldPatch | null;
}

export interface LevelSwitchFailure {
  readonly ok: false;
  readonly code: LevelFailure['code'] | 'SAME_SESSION' | 'STALE_CANDIDATE' |
    'INVALID_HEAD' | 'ALREADY_QUEUED' | 'CANCELLED' | 'PUBLISH_REJECTED' | 'SESSION_CLOSED';
  readonly path: string;
  readonly message: string;
}

export interface LevelSwitchReceipt {
  readonly ok: true;
  readonly admittedTick: number;
  readonly previous: LevelSessionTarget | null;
  readonly active: LevelSessionTarget;
  readonly worldRevision: number;
}

export type LevelSwitchHead = Pick<StoredWorldHead, 'slot' | 'worldRevision'>;

export interface LevelSession {
  active(): LevelSessionTarget | null;
  prepare(selection: LevelSaveSelection, context: Omit<LevelPreparationContext, 'worldRevision'>):
    { readonly ok: true; readonly candidate: LevelSwitchCandidate } | LevelSwitchFailure;
  /** In fixed `admit`, publish the prepared scene and durable head together. The callback must not reenter or write storage. */
  queue(candidate: LevelSwitchCandidate, head: LevelSwitchHead, publish: (simTick: number) => boolean):
    Promise<LevelSwitchReceipt | LevelSwitchFailure>;
  cancel(candidate: LevelSwitchCandidate): boolean;
  close(): void;
}

export interface LevelService {
  /** Stable order by ID, then by numeric content revision. */
  list(): readonly LevelCatalogEntry[];
  /** Looks up the exact revision. Missing revisions return NOT_FOUND. */
  get(id: string, revision: number): LevelLookup;
  /** Checks all dependencies and prepares read-only inputs for separate world admission. */
  prepare(id: string, revision: number, context: LevelPreparationContext): LevelPreparation;
  /** A single session per provider. The optional initial head belongs to a restored, ready scene. */
  createSession?(initial?: { readonly selection: LevelSaveSelection; readonly head: LevelSwitchHead }): LevelSession;
}

export const LevelService = defineService<LevelService>('level@1');
