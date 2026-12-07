import type { AutonomousMotionIntent } from './autonomous-motion.ts';
import type {
  Aabb, Anchor, BehaviorSpec, BodyKind, CellEdit, ChunkKey, EntityId, EntityRecord,
  EnvironmentState, JsonObject, MaterialId, PartId, Pose, Ref,
} from './world.ts';

export type StructureMobility = 'static' | 'pushable' | 'flying';

export interface LggPlanPlacement {
  /** Model-estimated forward offset from the player's facing direction in metres. */
  readonly forwardMeters: number;
  /** Model-estimated rightward offset from the player's facing direction in metres (negative = left). */
  readonly rightMeters: number;
}

export interface LggPlan {
  readonly planId: string;
  readonly title?: string;
  readonly mobility?: StructureMobility;
  readonly massKg?: number;
  readonly motionIntent?: AutonomousMotionIntent;
  readonly placement?: LggPlanPlacement;
  readonly bounds: Aabb;
  readonly modules: readonly {
    readonly moduleId: string;
    readonly bounds: Aabb;
    readonly dependsOn: readonly string[];
  }[];
}

export interface LggModule {
  readonly moduleId: string;
  readonly revision: number;
  /** Serializable description, compiled by the owning content module. */
  readonly description: JsonObject;
}

/** Closed wire fields remain stable. Modules augment the map from their own types.ts. */
export interface IntentMap {
  setCells: { readonly cells: readonly CellEdit[] };
  spawnFromPrototype: { readonly prototypeId: string; readonly params: JsonObject; readonly anchor: Anchor };
  spawnFromLgg: { readonly plan: LggPlan; readonly modules: readonly LggModule[] };
  editPart: { readonly target: Ref; readonly partId: PartId; readonly material?: MaterialId };
  changeBlueprint: { readonly target: Ref; readonly params: JsonObject; readonly preservePartIds?: readonly PartId[] };
  changePose: { readonly target: Ref; readonly pose: Partial<Pose> };
  removeEntity: { readonly target: Ref };
  setBody: { readonly target: Ref; readonly kind: BodyKind };
  setBehavior: { readonly target: Ref; readonly behavior: BehaviorSpec | null };
  setEnvironment: { readonly env: Partial<EnvironmentState>; readonly preview?: boolean };
  checkpoint: { readonly op: 'create' | 'restore'; readonly name: string };
  composite: { readonly steps: readonly Intent[] };
  undo: { readonly txId?: string };
}

export type Intent = { [Kind in keyof IntentMap]: { readonly type: Kind } & IntentMap[Kind] }[keyof IntentMap];

export interface Preconditions {
  readonly worldRevision?: number;
  readonly entityRevision?: Readonly<Partial<Record<EntityId, number>>>;
  readonly chunkRevision?: Readonly<Partial<Record<ChunkKey, number>>>;
  readonly selectionToken?: string;
}

export interface CommandEnvelope {
  readonly schemaVersion: 1;
  readonly worldId: string;
  readonly actorId: string;
  readonly requestId: string;
  readonly sessionEpoch: number;
  readonly origin: 'ui.text' | 'ui.button' | 'planner' | 'bot' | 'system' | 'ui.voice' | 'companion.text';
  readonly rawText?: string;
  readonly intent: Intent;
  readonly preconditions?: Preconditions;
}

export type ErrorCode =
  | 'INVALID_INPUT' | 'AMBIGUOUS_TARGET' | 'CONFLICT' | 'TARGET_GONE' | 'REQUEST_MISMATCH'
  | 'PUBLISH_REJECTED' | 'RECOVERY_REQUIRED' | 'UNSAFE_PLAYER_POSITION' | 'RESOURCE_LIMIT';

export type TimingPoint =
  | 'input_final' | 'received_visible' | 'snapshot_ready' | 'route_selected' | 'first_model_token'
  | 'valid_bounds' | 'mesh_built' | 'physics_admitted' | 'physics_writeback' | 'first_effect_visible'
  | 'first_behavior_observed' | 'ready' | 'rejected';

export type ReceiptStatus =
  | 'received' | 'planning' | 'bounds' | 'growing' | 'clarifying' | 'preview' | 'publishing'
  | 'committed' | 'rejected' | 'cancelled';

export type Observation =
  | { readonly state: 'pending' | 'not-required' }
  | { readonly state: 'observed'; readonly frameId: number; readonly simTick: number };

export interface CommandReceipt {
  readonly requestId: string;
  readonly txId?: string;
  readonly status: ReceiptStatus;
  readonly reason?: ErrorCode;
  readonly worldRevision?: number;
  readonly admittedTick?: number;
  readonly entities: readonly Ref[];
  readonly clarification?: { readonly question: string; readonly candidates: readonly Ref[] };
  /** Milliseconds in the host's monotonic diagnostics time domain. */
  readonly timings?: Readonly<Partial<Record<TimingPoint, number>>>;
  readonly observation?: Observation;
}

export interface ChunkRuns {
  readonly palette: readonly MaterialId[];
  /** Pairs of run length and 1-based palette index. Zero represents air. X is the fastest axis. */
  readonly runs: Uint32Array;
}

export interface ChunkCells {
  readonly palette: readonly MaterialId[];
  /** 1-based palette indices. Zero represents air. X is the fastest axis. */
  readonly cells: Uint8Array | Uint16Array;
}

export interface OpMap {
  /** For small edits of at most 64 cells. The command bus validates the limit. */
  setCells: { readonly cells: readonly CellEdit[] };
  /** World cell coordinates with an exclusive max corner. */
  fillBox: { readonly aabb: Aabb; readonly materialId: MaterialId | null };
  setChunkRuns: ChunkRuns & { readonly key: ChunkKey; readonly baseRevision: number | null };
  setChunkCells: ChunkCells & { readonly key: ChunkKey; readonly baseRevision: number | null };
  setEntity: { readonly entity: EntityRecord };
  removeEntity: { readonly entityId: EntityId };
  setEnvironment: { readonly environment: EnvironmentState };
}

export type WorldOp = { [Kind in keyof OpMap]: { readonly type: Kind } & OpMap[Kind] }[keyof OpMap];

export interface WorldPatch {
  readonly ops: readonly WorldOp[];
  readonly touchedChunks: readonly ChunkKey[];
  readonly touchedEntities: readonly EntityId[];
  readonly dependencies: Preconditions;
}

export type ChunkDiff = {
  readonly key: ChunkKey;
  readonly previousRevision: number | null;
  readonly revision: number | null;
  /** Chunk-local, exclusive max. The payload encodes this box, including air. */
  readonly bounds: Aabb;
} & (
  | ({ readonly encoding: 'runs' } & ChunkRuns)
  | ({ readonly encoding: 'cells' } & ChunkCells)
  | { readonly encoding: 'removed' }
);

export interface WorldCommitted {
  readonly txId: string;
  readonly requestId: string;
  readonly worldRevision: number;
  readonly simTick: number;
  readonly affectedEntityRefs: readonly Ref[];
  readonly chunkDiffs: readonly ChunkDiff[];
  readonly invalidatedTopology: readonly ChunkKey[];
}
