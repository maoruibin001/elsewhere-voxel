import type { WorldOp, WorldPatch } from '../command.ts';
import { defineRegistry, defineService } from '../kernel.ts';
import type { MaterialId, Pose } from '../world.ts';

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

export interface LevelService {
  /** Stable order by ID, then by numeric content revision. */
  list(): readonly LevelCatalogEntry[];
  /** Looks up the exact revision. Missing revisions return NOT_FOUND. */
  get(id: string, revision: number): LevelLookup;
  /** Checks all dependencies and prepares read-only inputs for separate world admission. */
  prepare(id: string, revision: number, context: LevelPreparationContext): LevelPreparation;
}

export const LevelService = defineService<LevelService>('level@1');
