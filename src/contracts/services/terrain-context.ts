import type { ChunkRuns } from '../command.ts';
import { defineService } from '../kernel.ts';
import type { Aabb, ChunkKey, EnvironmentState, Ref, Vec3 } from '../world.ts';

export interface PrairieTerrainConfig {
  readonly seed: number;
  readonly baseGroundCells?: number;
  readonly hillAmplitudeCells?: number;
  readonly chunkRadius?: number;
}

export interface GeneratedTerrainChunk {
  readonly key: ChunkKey;
  readonly seed: number;
  readonly bounds: Aabb;
  readonly runs: ChunkRuns;
  readonly solidCellCount: number;
  readonly minSurfaceCellY: number;
  readonly maxSurfaceCellY: number;
}

/** Deterministic seeded prairie & hill chunk terrain generator (`FX-01`). */
export interface TerrainGeneratorService {
  sampleSurfaceCellY(cellX: number, cellZ: number, seed: number): number;
  sampleGroundMeters(xMeters: number, zMeters: number, seed: number): number;
  generateChunk(key: ChunkKey, config: PrairieTerrainConfig): GeneratedTerrainChunk;
  generateInitialRegion(config: PrairieTerrainConfig): readonly GeneratedTerrainChunk[];
}

export const TerrainGeneratorService = defineService<TerrainGeneratorService>('terrain-generator@1');

/** Z-up metre coordinates (`[x, y, z]` where Z is up) for turn-level context (`QS-01`). */
export interface TurnContextEntitySummary {
  readonly ref: Ref;
  readonly name: string;
  readonly role: string;
  readonly distanceMeters: number;
  readonly boundsZUpMeters: { readonly min: Vec3; readonly max: Vec3 };
}

export interface TurnContextInput {
  readonly worldId: string;
  readonly worldRevision: number;
  readonly simTick: number;
  /** Y-up world coordinates in metres (`[x, y, z]` where Y is up); service converts to Z-up metres. */
  readonly playerFeetYUpMeters: Vec3;
  readonly yawDegrees: number;
  readonly pitchDegrees: number;
  readonly waterDepthMeters?: number;
  readonly environment?: Partial<EnvironmentState>;
  readonly entities: readonly {
    readonly ref: Ref;
    readonly name: string;
    readonly role: string;
    readonly boundsYUpMeters: { readonly min: Vec3; readonly max: Vec3 };
  }[];
  readonly maxBytes?: number;
}

export interface TurnContextSnapshot {
  readonly schemaVersion: 1;
  readonly coordinateFrame: 'meters-z-up';
  readonly worldId: string;
  readonly worldRevision: number;
  readonly simTick: number;
  readonly playerFeetZUpMeters: Vec3;
  readonly headingDegrees: { readonly yaw: number; readonly pitch: number };
  readonly waterDepthMeters: number;
  readonly environmentPreset: string;
  readonly nearbyEntities: readonly TurnContextEntitySummary[];
  readonly utf8ByteLength: number;
  readonly truncatedCount: number;
  readonly json: string;
}

/** Deterministic per-turn `WorldRead` summary bounded to <= 4 KB (`QS-01`). */
export interface TurnContextService {
  buildContext(input: TurnContextInput): TurnContextSnapshot;
}

export const TurnContextService = defineService<TurnContextService>('turn-context@1');
