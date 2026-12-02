import type {
  Aabb, Anchor, BehaviorSpec, BodyKind, CellEdit, ChunkKey, EntityId, EntityRecord,
  EnvironmentState, JsonObject, MaterialId, PartId, Pose, Ref,
} from './world.ts';

export interface LggPlan {
  readonly planId: string;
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

export type Intent =
  | { readonly type: 'setCells'; readonly cells: readonly CellEdit[] }
  | { readonly type: 'spawnFromPrototype'; readonly prototypeId: string; readonly params: JsonObject; readonly anchor: Anchor }
  | { readonly type: 'spawnFromLgg'; readonly plan: LggPlan; readonly modules: readonly LggModule[] }
  | { readonly type: 'editPart'; readonly target: Ref; readonly partId: PartId; readonly material?: MaterialId }
  | { readonly type: 'changeBlueprint'; readonly target: Ref; readonly params: JsonObject; readonly preservePartIds?: readonly PartId[] }
  | { readonly type: 'changePose'; readonly target: Ref; readonly pose: Partial<Pose> }
  | { readonly type: 'removeEntity'; readonly target: Ref }
  | { readonly type: 'setBody'; readonly target: Ref; readonly kind: BodyKind }
  | { readonly type: 'setBehavior'; readonly target: Ref; readonly behavior: BehaviorSpec | null }
  | { readonly type: 'setEnvironment'; readonly env: Partial<EnvironmentState>; readonly preview?: boolean }
  | { readonly type: 'checkpoint'; readonly op: 'create' | 'restore'; readonly name: string }
  | { readonly type: 'composite'; readonly steps: readonly Intent[] }
  | { readonly type: 'undo'; readonly txId?: string };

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

export type WorldOp =
  | { readonly type: 'setCells'; readonly cells: readonly CellEdit[] }
  | { readonly type: 'setEntity'; readonly entity: EntityRecord }
  | { readonly type: 'removeEntity'; readonly entityId: EntityId }
  | { readonly type: 'setEnvironment'; readonly environment: EnvironmentState };

export interface WorldPatch {
  readonly ops: readonly WorldOp[];
  readonly touchedChunks: readonly ChunkKey[];
  readonly touchedEntities: readonly EntityId[];
  readonly dependencies: Preconditions;
}

export interface ChunkDiff {
  readonly key: ChunkKey;
  readonly previousRevision: number | null;
  readonly revision: number | null;
  readonly cells: readonly CellEdit[];
}

export interface WorldCommitted {
  readonly txId: string;
  readonly requestId: string;
  readonly worldRevision: number;
  readonly simTick: number;
  readonly affectedEntityRefs: readonly Ref[];
  readonly chunkDiffs: readonly ChunkDiff[];
  readonly invalidatedTopology: readonly ChunkKey[];
}
