import type { AutonomousMotionIntent, AutonomousMotionSnapshot } from '../autonomous-motion.ts';
import type { CommandEnvelope, CommandReceipt, WorldOp } from '../command.ts';
import { defineService } from '../kernel.ts';
import type { Aabb, ChunkKey, ChunkRecord, EntityRecord, EntitySummary, EnvironmentState, Pose, RayHit, Ref, Vec3, WorldRead } from '../world.ts';
import type { FireWeatherArchive } from './fire-weather.ts';
import type { StoredFireWeatherState } from './stored-fire-weather.ts';
import type { StoredSurfaceState } from './stored-surface.ts';
import type { StoredWaterState } from './stored-water.ts';
import type { WaterWorldArchive } from './water-world.ts';

export interface WorldService {
  read(): WorldRead;
  chunk(key: ChunkKey): ChunkRecord | undefined;
  entity(ref: Ref): EntityRecord | undefined;
  raycast(origin: Vec3, direction: Vec3, maxDistanceMeters: number): RayHit | null;
  inBounds(bounds: Aabb, limit: number): readonly EntitySummary[];
}

export interface CommandBus {
  submit(envelope: CommandEnvelope): Promise<CommandReceipt>;
}

export interface StoredWorldHead {
  readonly slot: string;
  readonly schemaVersion: 2;
  readonly writerEpoch: number;
  readonly worldRevision: number;
  readonly checkpointId: string | null;
  readonly logTail: number;
  readonly seed: number;
}

/** Snapshot shape persisted by the existing prairie editor. The IDB envelope is versioned separately. */
export interface BrowserWorldState {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly houses: readonly StoredHouse[];
  readonly lastHouseId: string | null;
  readonly undo: readonly unknown[];
  /** Immutable revision-zero terrain and exact content identity of a level slot. Absent from legacy saves. */
  readonly levelBase?: StoredLevelBase;
  /** Absent in legacy states and when the structure layer and its edit history are both empty. */
  readonly structureState?: StoredStructureState;
  /** Absent before any persisted lighting edit. The scene supplies its effective starting environment. */
  readonly environmentState?: StoredEnvironmentState;
  /** Authored sources and terrain; elapsed solver arrays are retained separately. */
  readonly waterState?: StoredWaterState;
  /** Versioned, stable-reference surface overrides. Absent from saves with no surface edits. */
  readonly surfaceState?: StoredSurfaceState;
  /** Versioned authored fire sources and weather. Absent from legacy or untouched saves. */
  readonly fireWeatherState?: StoredFireWeatherState;
  /** Optional persisted autonomous motion snapshot for replay and same-slot reload. */
  readonly autonomousMotionState?: AutonomousMotionSnapshot;
}

export interface StoredEnvironmentPreset {
  readonly name: string;
  readonly environment: EnvironmentState;
}

export interface StoredEnvironmentEdit {
  readonly revision: number;
  readonly houseUndoDepth: number;
  readonly before: EnvironmentState | null;
  readonly savedAs?: string;
}

export interface StoredEnvironmentState {
  readonly schemaVersion: 1;
  readonly current: EnvironmentState;
  readonly presets: readonly StoredEnvironmentPreset[];
  readonly edits: readonly StoredEnvironmentEdit[];
}

export type StoredCellFill = Extract<WorldOp, { type: 'fillBox' }>;
export type StoredStructureFill = StoredCellFill & { readonly materialId: string };

export interface StoredLevelBase {
  readonly schemaVersion: 1;
  readonly id: string;
  /** Content revision of this exact level, independent of the world revision. */
  readonly revision: number;
  readonly spawn: Pose;
  /** Authored order. A null material carves air before any player structure is applied. */
  readonly ops: readonly StoredCellFill[];
}

export interface StoredStructure {
  /** Stable identity derived from the creation world revision (with optional batch sub-index for multi-spawn world-batch ops). */
  readonly id: `structure-${number}` | `structure-${number}-${number}`;
  /** Positions the structure among legacy house edits without changing their undo format. */
  readonly houseUndoDepth: number;
  readonly ops: readonly StoredStructureFill[];
  /** Optional durable display name. The creation ID is independent of this label. */
  readonly name?: string;
  /** Present for new model placements and after the first accepted pose edit of an older record. */
  readonly pose?: StoredStructurePose;
  /** Physical mobility mode. Absent or static uses chunk voxel colliders; pushable and flying use separate rigidbodies. */
  readonly mobility?: 'static' | 'pushable' | 'flying';
  /** Mass in kg for pushable dynamic rigidbody props. */
  readonly massKg?: number;
  /** Constrained autonomous motion intent selected by the model; absent or static stays static. */
  readonly motionIntent?: AutonomousMotionIntent;
}

export interface StoredStructurePose {
  /** World-space pivot on quarter-metre integer boundaries. */
  readonly pivotCells: Vec3;
  /** Accumulated positive rotations about +Y, modulo four. */
  readonly yawQuarter: Pose['yawQuarter'];
}

export interface StoredStructureScaleFactor {
  /** Positive safe integers defining an exact uniform ratio. */
  readonly numerator: number;
  readonly denominator: number;
}

export type StoredStructureMutation = { readonly kind: 'pose' | 'delete' | 'rename' | 'motion' | 'patch' }
  | { readonly kind: 'scale'; readonly factor: StoredStructureScaleFactor };

export type StoredStructureEditUndo = StoredStructureMutation & {
  readonly revision: number;
  readonly houseUndoDepth: number;
  /** Exact previous record. The creation revision in its ID determines its insertion order. */
  readonly before: StoredStructure;
};

export interface StoredStructureState {
  readonly schemaVersion: 1;
  /** In creation order. Later boxes take precedence when they overlap. */
  readonly structures: readonly StoredStructure[];
  /** In edit order, including deleted records until undone. Absent before the first such edit. */
  readonly edits?: readonly StoredStructureEditUndo[];
}

export interface StoredHouse {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly floors: number;
  readonly doorColor: string;
}

export interface StructureCompileDiagnostic {
  readonly code: string;
  readonly path: string;
  readonly rawMessage: string;
  readonly overlappingModules?: readonly {
    readonly moduleId: string;
    readonly overlapsWith: string;
    readonly overlapCells: Aabb;
  }[];
}

export interface WorldStoreFailure {
  readonly ok: false;
  readonly reason: string;
  readonly message: string;
  readonly diagnostic?: StructureCompileDiagnostic;
}

export interface StoredEditReceipt {
  readonly revision: number;
  readonly type?: string;
  readonly houseId?: string | null;
  readonly checkpointName?: string;
  readonly structureId?: StoredStructure['id'];
}

export interface StoredEditRequest {
  readonly requestId: string;
  readonly fingerprint: string;
  readonly revision: number;
  readonly receipt: StoredEditReceipt;
}

export interface StoredDynamicPropPose {
  readonly id: StoredStructure['id'];
  readonly opsKey: string;
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number, number];
}

export interface DynamicPropsArchive {
  readonly schemaVersion: 1;
  readonly worldRevision: number;
  readonly props: readonly StoredDynamicPropPose[];
}

export interface WorldStoreCommit {
  readonly requestId: string;
  readonly fingerprint: string;
  readonly expectedRevision: number;
  readonly nextState: BrowserWorldState;
  readonly receipt?: StoredEditReceipt;
  readonly admittedTick?: number;
  /** Optional exact pre-restore solver state used when undoing this checkpoint restore. */
  readonly waterBeforeRestore?: WaterWorldArchive;
  /** Required for restoring away from an authored fire/weather world. Export immediately before the restore. */
  readonly fireWeatherBeforeRestore?: FireWeatherArchive;
  /** Optional exact pre-restore settled dynamic prop poses used when undoing this checkpoint restore. */
  readonly dynamicPropsBeforeRestore?: DynamicPropsArchive;
}

export interface CheckpointInfo {
  readonly name: string;
  readonly revision: number;
}

export interface StoredCheckpointSnapshot {
  readonly name: string;
  readonly state: BrowserWorldState;
}

export interface AuthoritativeReplayBase {
  readonly state: BrowserWorldState;
  /** Slot and writer epoch identify the source session. Exclude them from the semantic world hash. */
  readonly head: StoredWorldHead;
  /** Complete snapshots for this slot, in checkpoint key order. */
  readonly checkpoints: readonly StoredCheckpointSnapshot[];
}

export type CheckpointPlan =
  | WorldStoreFailure
  | { readonly ok: true; readonly nextState: BrowserWorldState; readonly receipt: StoredEditReceipt;
      readonly restoredWater?: WaterWorldArchive; readonly restoredFireWeather?: FireWeatherArchive;
      readonly restoredDynamicProps?: DynamicPropsArchive };

export type StoredWaterArchiveReadback =
  | { readonly status: 'missing'; readonly worldRevision: number }
  | { readonly status: 'stale' | 'settled'; readonly worldRevision: number; readonly archive: WaterWorldArchive };

export type StoredFireWeatherArchiveReadback =
  | { readonly status: 'missing'; readonly worldRevision: number }
  | { readonly status: 'stale' | 'settled'; readonly worldRevision: number; readonly archive: FireWeatherArchive };

export type StoredDynamicPropsArchiveReadback =
  | { readonly status: 'missing'; readonly worldRevision: number }
  | { readonly status: 'stale' | 'settled'; readonly worldRevision: number; readonly archive: DynamicPropsArchive };

export interface BrowserWorldStore {
  readonly state: BrowserWorldState;
  /** Reads one consistent durable world, head and checkpoint set while verifying writer ownership. */
  readAuthoritativeReplayBase(): Promise<AuthoritativeReplayBase>;
  lookup(requestId: string): Promise<StoredEditRequest | null>;
  commit(request: WorldStoreCommit): Promise<WorldStoreFailure | {
    readonly ok: true;
    readonly duplicate: boolean;
    readonly state: BrowserWorldState;
    readonly receipt: StoredEditReceipt;
  }>;
  listCheckpoints(): Promise<readonly CheckpointInfo[]>;
  /** Solver snapshots must reflect the committed revision. An authored fire/weather world requires a fresh export. */
  saveCheckpoint(name: string, water?: WaterWorldArchive, fireWeather?: FireWeatherArchive, dynamicProps?: DynamicPropsArchive):
    Promise<WorldStoreFailure | { readonly ok: true; readonly checkpoint: CheckpointInfo }>;
  planCheckpointRestore(name: string, player?: { readonly x: number; readonly z: number }): Promise<CheckpointPlan>;
  planUndoCheckpointRestore(player?: { readonly x: number; readonly z: number }): Promise<CheckpointPlan | null>;
  planUndoWorldBatch?(player?: { readonly x: number; readonly z: number }): Promise<CheckpointPlan | null>;
  /** Stores a settled solver snapshot without creating an edit or changing the authoritative world projection. */
  saveSettledWater?(archive: WaterWorldArchive): Promise<WorldStoreFailure | { readonly ok: true }>;
  loadSettledWater?(): Promise<StoredWaterArchiveReadback>;
  /** Persists a completed fixed step without advancing the authoritative revision. */
  saveSettledFireWeather?(archive: FireWeatherArchive): Promise<WorldStoreFailure | { readonly ok: true }>;
  loadSettledFireWeather?(): Promise<StoredFireWeatherArchiveReadback>;
  /** Persists settled native dynamic-prop poses without advancing the authoritative revision. */
  saveSettledDynamicProps?(archive: DynamicPropsArchive): Promise<WorldStoreFailure | { readonly ok: true }>;
  loadSettledDynamicProps?(): Promise<StoredDynamicPropsArchiveReadback>;
  close(): Promise<void>;
}

export interface OpenWorldOptions {
  readonly slot?: string;
  /** If this includes levelBase, an existing world must have the same immutable base. */
  readonly initialState: BrowserWorldState;
  readonly validateState: (state: unknown) => { readonly ok: true } | WorldStoreFailure;
  readonly seed?: number;
  /** Optional abort signal to cancel waiting in the exclusive Web Locks queue. */
  readonly signal?: AbortSignal;
  /** Invoked when the slot lock is held by another tab and this caller is queued. */
  readonly onLockWaiting?: (info: { readonly slot: string; readonly elapsedMs: number }) => void;
  /** Milliseconds to wait before notifying onLockWaiting (default 150 ms). */
  readonly lockWaitNoticeMs?: number;
  /** Optional hard timeout in milliseconds for waiting on the exclusive lock. */
  readonly lockWaitTimeoutMs?: number;
}

export interface EpisodePart {
  /** A unique 1–128 character ASCII key matching [A-Za-z0-9][A-Za-z0-9_.-]*. */
  readonly id: string;
  readonly blob: Blob;
}

export interface StoreService {
  openWorld(options: OpenWorldOptions): Promise<BrowserWorldStore>;
  head(slot: string): Promise<StoredWorldHead | null>;
  loadEpisode(slot: string, episodeId: string): Promise<Blob | null>;
  saveEpisode(slot: string, episodeId: string, data: Blob): Promise<void>;
  /** Atomically creates a nonempty group. Existing keys fail with EPISODE_PART_EXISTS; load parts by id. */
  saveEpisodeParts(slot: string, parts: readonly EpisodePart[]): Promise<void>;
}

export const WorldService = defineService<WorldService>('world@1');
export const CommandBus = defineService<CommandBus>('command-bus@1');
export const StoreService = defineService<StoreService>('store@1');
