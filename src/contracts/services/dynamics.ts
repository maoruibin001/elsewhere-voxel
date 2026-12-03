import { defineService } from '../kernel.ts';
import type { EntityId, Vec3 } from '../world.ts';

export interface ElasticRibbonPoolConfig {
  readonly id: string;
  readonly anchorAMeters: Vec3;
  readonly anchorBMeters: Vec3;
  readonly nodeCount: number;
  readonly stiffness: number;
  readonly damping: number;
  readonly poolSurfaceY: number;
}

export interface ThreeTierPoolSample {
  readonly tier: 'dry' | 'shallow' | 'deep';
  readonly waterDepthMeters: number;
  readonly buoyancyForceNewtons: number;
  readonly dragMultiplier: number;
  readonly splashEnergy: number;
}

export interface ElasticShellState {
  readonly id: string;
  readonly softened: boolean;
  readonly localCompressionMeters: Vec3;
  readonly reboundVelocityMetersPerSecond: Vec3;
}

export interface DynamicEmitterState {
  readonly sourceId: string;
  readonly anchorMeters: Vec3;
  readonly active: boolean;
  readonly activeParticles: number;
  readonly afterglowTicksRemaining: number;
}

export interface TrajectoryParticleSnapshot {
  readonly particleId: number;
  readonly sourceId: string;
  readonly positionMeters: Vec3;
  readonly velocityMetersPerSecond: Vec3;
  readonly targetId: EntityId | null;
  readonly recalledSlot: 0 | 1 | 2;
}

/** Deterministic physical dynamics suite (`DY-01..05`). */
export interface DynamicsService {
  /** `DY-01`: Dual-anchor elastic ribbon coupled to a wave pool surface. */
  configureRibbonPool(config: ElasticRibbonPoolConfig): void;
  pluckRibbon(id: string, nodeIndex: number, impulseY: number): boolean;
  readRibbonPool(id: string): { readonly nodeHeightsY: readonly number[]; readonly waveEnergy: number } | null;

  /** `DY-02`: Isolated 3-tier pool (`dry` / `shallow` / `deep`) entry & exit fluid response. */
  sampleThreeTierPool(xMeters: number, yMeters: number, zMeters: number, verticalSpeedMetersPerSecond: number): ThreeTierPoolSample;

  /** `DY-03`: Directional elastic shell compression before & after material softening. */
  upsertElasticShell(id: string, stiffnessByAxis: Vec3): void;
  setShellSoftened(id: string, softened: boolean): boolean;
  compressShell(id: string, localImpulse: Vec3): ElasticShellState | null;

  /** `DY-04`: Moving emitter anchor, extinguish, and residual ember afterglow aligned by sourceId. */
  upsertEmitter(sourceId: string, anchorMeters: Vec3, ratePerSecond: number): void;
  moveEmitter(sourceId: string, anchorMeters: Vec3): boolean;
  extinguishEmitter(sourceId: string): boolean;
  readEmitter(sourceId: string): DynamicEmitterState | null;

  /** `DY-05`: Single-source target-seeking particle trajectories with recall #1 & recall #2. */
  emitSeekingParticle(sourceId: string, originMeters: Vec3, targetId: EntityId, initialVelocity: Vec3): number;
  updateSeekingTarget(targetId: EntityId, positionMeters: Vec3): void;
  recallParticle(slot: 1 | 2, returnAnchorMeters: Vec3): boolean;
  listParticles(sourceId?: string): readonly TrajectoryParticleSnapshot[];
}

export const DynamicsService = defineService<DynamicsService>('dynamics@1');
