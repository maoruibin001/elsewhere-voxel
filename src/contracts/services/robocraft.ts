import { defineService } from '../kernel.ts';
import type { Vec3 } from '../world.ts';

export type RobocraftPrefabCategory =
  | 'chassis'
  | 'cockpit'
  | 'wheel'
  | 'track'
  | 'thruster'
  | 'wing'
  | 'hover'
  | 'joint'
  | 'weapon'
  | 'armor'
  | 'sensor'
  | 'power';

export interface RobocraftPrefabSpec {
  readonly prefabId: string;
  readonly title: string;
  readonly category: RobocraftPrefabCategory;
  readonly sizeCells: readonly [number, number, number];
  readonly massKg: number;
  readonly maxHp: number;
  readonly thrustNewtons?: number;
  readonly liftCoefficient?: number;
  readonly attachFaces: readonly ('+x' | '-x' | '+y' | '-y' | '+z' | '-z')[];
}

export interface BlueprintPartPlacement {
  readonly partId: string;
  readonly prefabId: string;
  readonly minCell: readonly [number, number, number];
  readonly yawQuarter: 0 | 1 | 2 | 3;
}

export interface BlueprintValidationReport {
  readonly valid: boolean;
  readonly occupiedCells: number;
  readonly totalMassKg: number;
  readonly centerOfMassCells: Vec3;
  readonly disconnectedPartIds: readonly string[];
  readonly overlappingPartIds: readonly string[];
  readonly missingCoreRoles: readonly string[];
}

export interface VehicleTelemetry {
  readonly vehicleId: string;
  readonly presetId: string;
  readonly driverActorId: string | null;
  readonly dismountCooldownTicks: number;
  readonly positionMeters: Vec3;
  readonly velocityMetersPerSecond: Vec3;
  readonly altitudeMeters: number;
  readonly groundEffectFactor: number;
  readonly yawRadians: number;
  readonly activePartIds: readonly string[];
  readonly detachedPartIds: readonly string[];
  readonly jointPhasesRadians: Readonly<Record<string, number>>;
  readonly controlWeights: { readonly drive: number; readonly steer: number; readonly lift: number };
}

export interface VoxelDamageReport {
  readonly vehicleId: string;
  readonly hitPartId: string | null;
  readonly destroyedPartIds: readonly string[];
  readonly severedPartIds: readonly string[];
  readonly lostCapabilities: readonly ('cockpit' | 'mobility' | 'flight' | 'weapon')[];
  readonly remainingIntegrityRatio: number;
}

/** Robocraft 34-prefab builder, voxel damage kernel & multi-modal vehicle control (`RC-01..12`). */
export interface RobocraftService {
  /** `RC-01`: Authoritative 34 atomic prefabs catalog. */
  listPrefabs(): readonly RobocraftPrefabSpec[];
  getPrefab(prefabId: string): RobocraftPrefabSpec | null;

  /** `RC-02` & `RC-10`: Grid occupancy & connectivity structural validation (up to 8,192 cells). */
  validateBlueprint(parts: readonly BlueprintPartPlacement[]): BlueprintValidationReport;

  /** `RC-03`: Clearance & hollow-frame passage check for a blueprint along a path. */
  checkClearance(parts: readonly BlueprintPartPlacement[], gapWidthMeters: number, gapHeightMeters: number): {
    readonly passesOuterGap: boolean;
    readonly passesHollowInterior: boolean;
  };

  /** `RC-04`: Preset bay roster & deterministic spawn/reload. */
  listPresets(): readonly { readonly presetId: string; readonly title: string; readonly parts: readonly BlueprintPartPlacement[] }[];
  spawnPreset(vehicleId: string, presetId: string, originMeters: Vec3): VehicleTelemetry | null;

  /** `RC-05`: Cockpit enter/exit with blocked-dismount check & cooldown. */
  boardVehicle(vehicleId: string, actorId: string, simTick: number): { readonly ok: boolean; readonly reason?: 'OCCUPIED' | 'COOLDOWN' | 'NO_COCKPIT' };
  dismountVehicle(vehicleId: string, blockedSides: readonly ('left' | 'right' | 'front' | 'back')[], simTick: number): {
    readonly ok: boolean;
    readonly exitPositionMeters?: Vec3;
    readonly reason?: 'ALL_EXITS_BLOCKED' | 'COOLDOWN' | 'NOT_BOARDED';
  };

  /** `RC-06..09`: Weighted control mix, wheel/track/hover terrain drive, flight ground effect & IK joint phase. */
  driveVehicle(
    vehicleId: string,
    input: { readonly throttle: number; readonly steer: number; readonly lift: number; readonly terrainSlopeDegrees?: number },
    simTick: number,
  ): VehicleTelemetry | null;

  /** `RC-11..12`: Voxel damage propagation, island severing & weapon-fire causal component loss. */
  applyWeaponDamage(vehicleId: string, localHitCell: readonly [number, number, number], damage: number, radiusCells: number): VoxelDamageReport | null;
  readVehicle(vehicleId: string): VehicleTelemetry | null;
}

export const RobocraftService = defineService<RobocraftService>('robocraft@1');
