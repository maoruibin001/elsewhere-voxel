import { module as behaviorModule } from './src/behavior/index.ts';
import { BehaviorService } from './src/contracts/services/behavior.ts';
import { DynamicsService } from './src/contracts/services/dynamics.ts';
import { RuleService } from './src/contracts/services/rules.ts';
import { bootstrap } from './src/kernel/index.ts';
import { module as rulesModule } from './src/rules/index.ts';
import { module as simModule } from './src/sim/index.ts';

export const mechanicsDemoLevelId = 'gravel-court';
export const mechanicsDemoSlotId = 'mechanics-demo';

export function isMechanicsDemo(levelId: string, slotId: string): boolean {
  return levelId === mechanicsDemoLevelId && slotId === mechanicsDemoSlotId;
}

/** A separate instance of the existing services, only for the explicit test slot. */
export async function createMechanicsDemo() {
  const clock = await bootstrap([behaviorModule, simModule, rulesModule]);
  try {
    const behavior = clock.read(BehaviorService);
    const dynamics = clock.read(DynamicsService);
    const rules = clock.read(RuleService);
    // Configure deterministic periodic rules BEFORE the first fixed step (`RL-02..04`)
    rules.configure([
      {
        behaviorId: 'beacon-pulse-rule',
        type: 'periodic-trigger',
        parameters: { firstTick: 30, periodTicks: 60, cooldownTicks: 60 },
      },
      {
        behaviorId: 'arena-supply-rule',
        type: 'periodic-trigger',
        parameters: { firstTick: 60, periodTicks: 120, cooldownTicks: 120 },
      },
    ], { initialTick: 0, requestCapacity: 256 });

    // Test-scene Behavior and Spatial Zone fixtures (`BE-01..05`, `PL-03`, `BL-11`, `RL-02..04`)
    behavior.setActorPose('player', [0.125, 0.54, 6.5], [0, 0, 0]);
    behavior.setActorPose('sentinel-orb', [3, 3.2, -4], [0, 0, 0]);
    behavior.setActorPose('companion-drone', [-2.5, 1.2, 4.5], [0, 0, 0]);
    behavior.setActorPose('courtyard-gate', [0, 1.5, -2], [0, 0, 0]);
    behavior.setActorPose('script-beacon', [-5, 1.5, -2], [0, 0, 0]);

    behavior.upsertBehavior({
      kind: 'orbit',
      id: 'prairie-sentinel-orbit',
      entityId: 'sentinel-orb',
      centerMeters: [0, 3.2, -4],
      radiusMeters: 3.5,
      angularSpeedRadPerSec: 1.2,
    });
    behavior.upsertBehavior({
      kind: 'follow-articulated',
      id: 'prairie-companion-follow',
      entityId: 'companion-drone',
      targetId: 'player',
      stopDistanceMeters: 2.2,
      maxSpeedMetersPerSecond: 3.6,
      jointLimitRadians: 0.65,
    });
    behavior.upsertBehavior({
      kind: 'proximity-threshold',
      id: 'courtyard-auto-gate',
      entityId: 'courtyard-gate',
      targetId: 'player',
      openRadiusMeters: 4.0,
      closeRadiusMeters: 5.5,
      displacementMeters: [0, 2.6, 0],
      speedMetersPerSecond: 2.4,
    });
    behavior.upsertBehavior({
      kind: 'script-rule',
      id: 'beacon-oscillator-script',
      entityId: 'script-beacon',
      source: 'let amp = 1.6; oscillate_vel_y amp 0.6',
      maxOpsPerTick: 64,
    });

    behavior.registerPlatform({
      platformId: 'courtyard-ferry',
      boundsMeters: { min: [3.5, 0.2, 2.5], max: [6.5, 0.8, 5.5] },
      waypointsMeters: [[5, 0.5, 4], [5, 0.5, -5], [5, 2.8, -5], [5, 0.5, 4]],
      speedMetersPerSecond: 2.5,
    });

    behavior.upsertZoneRule({
      id: 'west-low-gravity',
      kind: 'low-gravity',
      boundsMeters: { min: [-14, -1, -8], max: [-6, 8, 2] },
      gravityScale: 0.35,
      priority: 10,
    });
    behavior.upsertZoneRule({
      id: 'east-boost-pad',
      kind: 'modifier-zone',
      boundsMeters: { min: [6, -1, 2], max: [12, 4, 8] },
      speedMultiplier: 1.8,
      accelerationBonus: [0, 0, -4],
      priority: 10,
    });
    behavior.upsertZoneRule({
      id: 'north-portal-arch',
      kind: 'portal-pair',
      entryBoundsMeters: { min: [-2, 0, -14], max: [2, 4, -11] },
      exitPositionMeters: [0.125, 1.2, 6.5],
      cooldownTicks: 120,
      exitBlocked: false,
    });

    // Seed Dynamics fixtures (`DY-01..05`)
    dynamics.configureRibbonPool({
      id: 'prairie-ribbon',
      anchorAMeters: [3, 0.6, -2],
      anchorBMeters: [11, 0.6, -2],
      nodeCount: 9,
      stiffness: 18,
      damping: 0.92,
      poolSurfaceY: 0.4,
    });
    dynamics.upsertElasticShell('prairie-shell', [24, 18, 24]);
    dynamics.upsertEmitter('beacon-emitter', [-5, 2.2, -2], 24);
    dynamics.updateSeekingTarget('player', [0.125, 1.2, 6.5]);

    return { clock, behavior, dynamics, rules };
  } catch (error) {
    clock.dispose();
    throw error;
  }
}

export type MechanicsDemo = Awaited<ReturnType<typeof createMechanicsDemo>>;
