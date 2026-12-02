export type Vec3 = readonly [x: number, y: number, z: number];
export type Quaternion = readonly [x: number, y: number, z: number, w: number];
export type ChunkKey = `${number},${number},${number}`;
export type CellCoord = Vec3;
export type EntityId = string;
export type PartId = string;
export type MaterialId = string;
export type SemanticClass = string;

export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject;
export type JsonObject = { readonly [key: string]: JsonValue };

export interface Aabb {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface Pose {
  readonly origin: Vec3;
  readonly yawQuarter: 0 | 1 | 2 | 3;
}

export interface Ref {
  readonly worldId: string;
  readonly entityId: EntityId;
  readonly partId?: PartId;
}

export interface Anchor {
  readonly position: Vec3;
  readonly rotation?: Quaternion;
  readonly relativeTo?: Ref;
}

export interface MaterialDef {
  readonly id: MaterialId;
  readonly baseColor: string;
  readonly roughness: number;
  readonly metallic: number;
  readonly semanticClass: SemanticClass;
  /** Kilograms per cubic metre. */
  readonly density: number;
  readonly flammable?: boolean;
}

export interface ChunkRecord {
  readonly key: ChunkKey;
  readonly revision: number;
  /** Occupied cells use 1-based palette indices. The value 0 represents air. */
  readonly palette: readonly MaterialId[];
  /** In x-fastest, then y, then z order. Treat published buffers as immutable. */
  readonly cells: Uint8Array | Uint16Array;
}

export interface CellEdit {
  readonly cell: CellCoord;
  readonly materialId: MaterialId | null;
}

export interface PartDef {
  readonly partId: PartId;
  readonly parentPartId?: PartId;
  readonly meshKey?: string;
  readonly transform: {
    readonly origin: Vec3;
    readonly rotation: Quaternion;
    readonly scale: Vec3;
  };
  readonly bounds: Aabb;
  readonly materialSlots: Readonly<Record<string, MaterialId>>;
  readonly semanticClass: SemanticClass;
  readonly tags: readonly string[];
  readonly occupancy?: {
    readonly cellSizeMeters: number;
    readonly cells: readonly CellCoord[];
  };
  readonly colliderHint?: 'none' | 'occupancy' | 'box' | 'mesh';
  readonly sockets?: Readonly<Record<string, Anchor>>;
}

export interface PrototypeRef {
  readonly prototypeId: string;
  readonly revision: number;
  readonly contentHash: string;
}

export interface PrototypeManifest extends PrototypeRef {
  readonly schemaVersion: 1;
  readonly generatorVersion: string;
  readonly packKey: string;
  readonly unitScale: number;
  readonly localBasis: { readonly right: Vec3; readonly up: Vec3; readonly forward: Vec3 };
  readonly parts: readonly PartDef[];
}

export interface RigidState {
  readonly position: Vec3;
  readonly rotation: Quaternion;
  readonly linearVelocityMetersPerSecond: Vec3;
  readonly angularVelocityRadiansPerSecond: Vec3;
  readonly sleeping: boolean;
}

export type BodyKind = 'static' | 'dynamic' | 'trigger';

export interface BehaviorSpec {
  readonly behaviorId: string;
  readonly type: string;
  readonly parameters: JsonObject;
}

export interface EntityRecord {
  readonly entityId: EntityId;
  readonly revision: number;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly prototype: PrototypeRef;
  readonly params: JsonObject;
  readonly pose: Pose;
  readonly overrides: Readonly<Partial<Record<PartId, { readonly material?: MaterialId }>>>;
  readonly body?: { readonly kind: BodyKind; readonly state?: RigidState };
  readonly behaviors?: readonly BehaviorSpec[];
}

export interface EntityDef extends EntityRecord {
  readonly parts: readonly PartDef[];
}

export interface EnvironmentState {
  readonly preset: string;
  /** Radians, in the simulation's right-handed, Y-up coordinates. */
  readonly sunAzimuth: number;
  readonly sunElevation: number;
  readonly sunIntensity?: number;
  readonly sunColor?: Vec3;
  readonly fog: { readonly density: number; readonly height: number; readonly falloff?: number; readonly color?: Vec3 };
  /** Exposure bias in stops. */
  readonly exposure: number;
  readonly sky: string;
}

export interface EntitySummary {
  readonly ref: Ref;
  readonly revision: number;
  readonly name: string;
  readonly semanticClass?: SemanticClass;
  readonly bounds: Aabb;
  readonly velocity?: Vec3;
  readonly tags: readonly string[];
}

export interface RayHit {
  readonly position: Vec3;
  readonly normal: Vec3;
  readonly distanceMeters: number;
  readonly ref?: Ref;
  readonly materialId?: MaterialId;
}

export interface WorldRead {
  readonly worldId: string;
  readonly sessionEpoch: number;
  readonly worldRevision: number;
  readonly simTick: number;
  readonly actorPose: { readonly feet: Vec3; readonly forward: Vec3; readonly velocity: Vec3 } | null;
  readonly cameraBasis: { readonly origin: Vec3; readonly forward: Vec3; readonly right: Vec3; readonly up: Vec3 } | null;
  readonly selection: Ref | null;
  readonly nearbyEntities: readonly EntitySummary[];
  readonly terrainHits: readonly RayHit[];
}
