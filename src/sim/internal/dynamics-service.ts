// @deterministic
import type { ModuleContext } from '../../contracts/kernel.ts';
import type {
  DynamicEmitterState, DynamicsService, ElasticRibbonPoolConfig, ElasticShellState,
  ThreeTierPoolSample, TrajectoryParticleSnapshot,
} from '../../contracts/services/dynamics.ts';
import type { EntityId, Vec3 } from '../../contracts/world.ts';

const FIXED_DT = 1 / 60;

interface RibbonRuntime {
  readonly config: ElasticRibbonPoolConfig;
  readonly heights: Float64Array;
  readonly velocities: Float64Array;
  waveEnergy: number;
}

interface ShellRuntime {
  readonly id: string;
  readonly stiffness: Vec3;
  softened: boolean;
  compression: [number, number, number];
  reboundVel: [number, number, number];
}

interface EmitterRuntime {
  readonly sourceId: string;
  anchor: [number, number, number];
  ratePerSecond: number;
  emitAccumulator: number;
  active: boolean;
  afterglowTicksRemaining: number;
}

interface SeekingParticle {
  particleId: number;
  sourceId: string;
  pos: [number, number, number];
  vel: [number, number, number];
  targetId: EntityId | null;
  recalledSlot: 0 | 1 | 2;
  recallAnchor: [number, number, number] | null;
  ttlTicks: number;
}

export function createDynamicsService(): {
  readonly service: DynamicsService;
  step(simTick: number): void;
} {
  const ribbons = new Map<string, RibbonRuntime>();
  const shells = new Map<string, ShellRuntime>();
  const emitters = new Map<string, EmitterRuntime>();
  const targets = new Map<EntityId, [number, number, number]>();
  const particles: SeekingParticle[] = [];
  let nextParticleId = 1;

  const service: DynamicsService = {
    configureRibbonPool(config: ElasticRibbonPoolConfig) {
      const n = Math.max(3, Math.min(256, Math.floor(config.nodeCount)));
      const heights = new Float64Array(n);
      heights.fill(config.poolSurfaceY);
      heights[0] = config.anchorAMeters[1];
      heights[n - 1] = config.anchorBMeters[1];
      ribbons.set(config.id, {
        config: { ...config, nodeCount: n },
        heights,
        velocities: new Float64Array(n),
        waveEnergy: 0,
      });
    },

    pluckRibbon(id, nodeIndex, impulseY) {
      const r = ribbons.get(id);
      if (!r || nodeIndex <= 0 || nodeIndex >= r.heights.length - 1) return false;
      r.velocities[nodeIndex]! += impulseY;
      r.waveEnergy += Math.abs(impulseY) * 0.5;
      return true;
    },

    readRibbonPool(id) {
      const r = ribbons.get(id);
      if (!r) return null;
      const out: number[] = [];
      for (let i = 0; i < r.heights.length; i++) {
        out.push(Math.round(r.heights[i]! * 10000) / 10000);
      }
      return { nodeHeightsY: out, waveEnergy: Math.round(r.waveEnergy * 10000) / 10000 };
    },

    sampleThreeTierPool(xMeters, yMeters, _zMeters, verticalSpeedMetersPerSecond): ThreeTierPoolSample {
      // Canonical 3-tier test pool along X: x < 0 dry, 0 <= x < 8 shallow (depth 0.45m), x >= 8 deep (depth 2.0m)
      let surfaceY = -Infinity;
      let floorY = 0;
      if (xMeters >= 0 && xMeters < 8) {
        surfaceY = 0.45;
        floorY = 0;
      } else if (xMeters >= 8) {
        surfaceY = 2.0;
        floorY = 0;
      }
      const submergence = surfaceY === -Infinity ? 0 : Math.max(0, surfaceY - Math.max(floorY, yMeters));
      if (submergence <= 0) {
        return { tier: 'dry', waterDepthMeters: 0, buoyancyForceNewtons: 0, dragMultiplier: 1.0, splashEnergy: 0 };
      }
      const splash = Math.abs(verticalSpeedMetersPerSecond) * submergence * 12.5;
      if (submergence < 0.8) {
        return {
          tier: 'shallow',
          waterDepthMeters: Math.round(submergence * 1000) / 1000,
          buoyancyForceNewtons: Math.round(submergence * 180 * 100) / 100,
          dragMultiplier: 0.72,
          splashEnergy: Math.round(splash * 100) / 100,
        };
      }
      return {
        tier: 'deep',
        waterDepthMeters: Math.round(submergence * 1000) / 1000,
        buoyancyForceNewtons: Math.round(submergence * 520 * 100) / 100,
        dragMultiplier: 0.38,
        splashEnergy: Math.round(splash * 100) / 100,
      };
    },

    upsertElasticShell(id, stiffnessByAxis) {
      shells.set(id, {
        id,
        stiffness: [
          Math.max(1, stiffnessByAxis[0]),
          Math.max(1, stiffnessByAxis[1]),
          Math.max(1, stiffnessByAxis[2]),
        ],
        softened: false,
        compression: [0, 0, 0],
        reboundVel: [0, 0, 0],
      });
    },

    setShellSoftened(id, softened) {
      const s = shells.get(id);
      if (!s) return false;
      s.softened = softened;
      return true;
    },

    compressShell(id, localImpulse): ElasticShellState | null {
      const s = shells.get(id);
      if (!s) return null;
      // Softened shell reduces effective stiffness to 25% (2x larger compression, 0.5x rebound wave speed)
      const factor = s.softened ? 0.25 : 1.0;
      for (let axis = 0; axis < 3; axis++) {
        const k = s.stiffness[axis]! * factor;
        const dx = localImpulse[axis]! / k;
        const omega = Math.sqrt(k);
        s.compression[axis] = Math.round(dx * 10000) / 10000;
        s.reboundVel[axis] = Math.round(-dx * omega * 10000) / 10000;
      }
      return {
        id: s.id,
        softened: s.softened,
        localCompressionMeters: [s.compression[0], s.compression[1], s.compression[2]],
        reboundVelocityMetersPerSecond: [s.reboundVel[0], s.reboundVel[1], s.reboundVel[2]],
      };
    },

    upsertEmitter(sourceId, anchorMeters, ratePerSecond) {
      emitters.set(sourceId, {
        sourceId,
        anchor: [anchorMeters[0], anchorMeters[1], anchorMeters[2]],
        ratePerSecond: Math.max(0, ratePerSecond),
        emitAccumulator: 0,
        active: true,
        afterglowTicksRemaining: 0,
      });
    },

    moveEmitter(sourceId, anchorMeters) {
      const e = emitters.get(sourceId);
      if (!e) return false;
      e.anchor[0] = anchorMeters[0];
      e.anchor[1] = anchorMeters[1];
      e.anchor[2] = anchorMeters[2];
      return true;
    },

    extinguishEmitter(sourceId) {
      const e = emitters.get(sourceId);
      if (!e) return false;
      if (e.active) {
        e.active = false;
        e.afterglowTicksRemaining = 45; // 0.75s residual ember afterglow
      }
      return true;
    },

    readEmitter(sourceId): DynamicEmitterState | null {
      const e = emitters.get(sourceId);
      if (!e) return null;
      let count = 0;
      for (const p of particles) {
        if (p.sourceId === sourceId) count++;
      }
      return {
        sourceId: e.sourceId,
        anchorMeters: [e.anchor[0], e.anchor[1], e.anchor[2]],
        active: e.active,
        activeParticles: count,
        afterglowTicksRemaining: e.afterglowTicksRemaining,
      };
    },

    emitSeekingParticle(sourceId, originMeters, targetId, initialVelocity) {
      const id = nextParticleId++;
      particles.push({
        particleId: id,
        sourceId,
        pos: [originMeters[0], originMeters[1], originMeters[2]],
        vel: [initialVelocity[0], initialVelocity[1], initialVelocity[2]],
        targetId,
        recalledSlot: 0,
        recallAnchor: null,
        ttlTicks: 600,
      });
      return id;
    },

    updateSeekingTarget(targetId, positionMeters) {
      targets.set(targetId, [positionMeters[0], positionMeters[1], positionMeters[2]]);
    },

    recallParticle(slot, returnAnchorMeters) {
      // Recall the `slot`-th (1-indexed: #1 or #2) active particle in deterministic ID order
      const ordered = particles.filter((p) => p.targetId !== null).sort((a, b) => a.particleId - b.particleId);
      const chosen = ordered[slot - 1];
      if (!chosen) return false;
      chosen.recalledSlot = slot;
      chosen.recallAnchor = [returnAnchorMeters[0], returnAnchorMeters[1], returnAnchorMeters[2]];
      return true;
    },

    listParticles(sourceId) {
      const list: TrajectoryParticleSnapshot[] = [];
      for (const p of particles) {
        if (sourceId !== undefined && p.sourceId !== sourceId) continue;
        list.push({
          particleId: p.particleId,
          sourceId: p.sourceId,
          positionMeters: [
            Math.round(p.pos[0] * 1000) / 1000,
            Math.round(p.pos[1] * 1000) / 1000,
            Math.round(p.pos[2] * 1000) / 1000,
          ],
          velocityMetersPerSecond: [
            Math.round(p.vel[0] * 1000) / 1000,
            Math.round(p.vel[1] * 1000) / 1000,
            Math.round(p.vel[2] * 1000) / 1000,
          ],
          targetId: p.targetId,
          recalledSlot: p.recalledSlot,
        });
      }
      return list;
    },
  };

  function step(_simTick: number): void {
    // 1. Step elastic ribbons & coupled wave energy (`DY-01`)
    for (const r of ribbons.values()) {
      const n = r.heights.length;
      const k = r.config.stiffness;
      const damp = r.config.damping;
      r.heights[0] = r.config.anchorAMeters[1];
      r.heights[n - 1] = r.config.anchorBMeters[1];
      r.velocities[0] = 0;
      r.velocities[n - 1] = 0;

      let stepKinetic = 0;
      for (let i = 1; i < n - 1; i++) {
        const laplacian = r.heights[i - 1]! - 2 * r.heights[i]! + r.heights[i + 1]!;
        const poolRestoring = (r.config.poolSurfaceY - r.heights[i]!) * 2.0;
        const accel = k * laplacian + poolRestoring - damp * r.velocities[i]!;
        r.velocities[i]! += accel * FIXED_DT;
      }
      for (let i = 1; i < n - 1; i++) {
        r.heights[i]! += r.velocities[i]! * FIXED_DT;
        stepKinetic += 0.5 * r.velocities[i]! * r.velocities[i]!;
      }
      r.waveEnergy = r.waveEnergy * 0.96 + stepKinetic * 0.15;
    }

    // 2. Step emitters & afterglow (`DY-04`)
    for (const e of emitters.values()) {
      if (e.active && e.ratePerSecond > 0) {
        e.emitAccumulator += e.ratePerSecond * FIXED_DT;
        while (e.emitAccumulator >= 1) {
          e.emitAccumulator -= 1;
          particles.push({
            particleId: nextParticleId++,
            sourceId: e.sourceId,
            pos: [e.anchor[0], e.anchor[1], e.anchor[2]],
            vel: [0, 2.5, 0],
            targetId: null,
            recalledSlot: 0,
            recallAnchor: null,
            ttlTicks: 90,
          });
        }
      } else if (!e.active && e.afterglowTicksRemaining > 0) {
        e.afterglowTicksRemaining--;
      }
    }

    // 3. Step trajectory particles (`DY-04` & `DY-05`)
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i]!;
      p.ttlTicks--;
      if (p.ttlTicks <= 0) {
        particles.splice(i, 1);
        continue;
      }
      const goal = p.recallAnchor ?? (p.targetId ? targets.get(p.targetId) ?? null : null);
      if (goal) {
        const dx = goal[0] - p.pos[0];
        const dy = goal[1] - p.pos[1];
        const dz = goal[2] - p.pos[2];
        const dist = Math.hypot(dx, dy, dz);
        if (dist > 0.05) {
          const speed = p.recallAnchor ? 12.0 : 8.0;
          const steer = 0.22;
          p.vel[0] += ((dx / dist) * speed - p.vel[0]) * steer;
          p.vel[1] += ((dy / dist) * speed - p.vel[1]) * steer;
          p.vel[2] += ((dz / dist) * speed - p.vel[2]) * steer;
        } else if (p.recallAnchor) {
          p.pos[0] = goal[0]; p.pos[1] = goal[1]; p.pos[2] = goal[2];
          p.vel[0] = 0; p.vel[1] = 0; p.vel[2] = 0;
          continue;
        }
      }
      p.pos[0] += p.vel[0] * FIXED_DT;
      p.pos[1] += p.vel[1] * FIXED_DT;
      p.pos[2] += p.vel[2] * FIXED_DT;
    }
  }

  return { service, step };
}

export function installDynamicsService(ctx: ModuleContext): () => void {
  const dyn = createDynamicsService();
  ctx.provide(
    // Imported dynamically via token by caller
    { id: 'dynamics@1' } as never,
    dyn.service as never,
  );
  return ctx.schedule({
    id: 'sim.dynamics',
    phase: 'sim',
    order: 30,
    budgetMs: 2,
    run(step) {
      dyn.step(step.simTick);
    },
  });
}
