import type { CommandReceipt } from './src/contracts/command.ts';
import { ArenaService, type ArenaMatchReadback } from './src/contracts/services/arena.ts';
import { BehaviorService, type RiderStepResult } from './src/contracts/services/behavior.ts';
import { LiveEightChannelCaptureService, type LiveEightChannelManifest } from './src/contracts/services/capture.ts';
import { EntityTagChangeStreamService } from './src/contracts/services/change-stream.ts';
import { DynamicsService, type ElasticShellState, type ThreeTierPoolSample } from './src/contracts/services/dynamics.ts';
import { ReceiptBannerService, type ReceiptBannerMeta } from './src/contracts/services/presenter.ts';
import { RobocraftService, type VehicleTelemetry, type VoxelDamageReport } from './src/contracts/services/robocraft.ts';
import { RuleService, type RuleRequest } from './src/contracts/services/rules.ts';
import { ViewSelectionService, type SpatialSelectableCandidate, type SpatialSelectorRelation } from './src/contracts/services/selection.ts';
import { WebSandboxService, type CounterfactualBranchReceipt, type WebScenarioEnding, type WebScenarioId } from './src/contracts/services/web-sandbox.ts';
import type { Ref, Vec3 } from './src/contracts/world.ts';
import type { bootstrap } from './src/kernel/index.ts';

type KernelRuntime = Awaited<ReturnType<typeof bootstrap>>;

export interface VisualGameplayActor {
  readonly id: string;
  readonly pos: Vec3;
  readonly size: Vec3;
  readonly colorKey: 'blue' | 'red' | 'gold' | 'teal' | 'bronze' | 'steel' | 'ember' | 'stone';
  readonly yaw: number;
}

export function createGameplayRuntimeHost(runtime: Pick<KernelRuntime, 'read' | 'tryRead'> & { readonly simTick: number }) {
  const arena = runtime.read(ArenaService);
  const robocraft = runtime.read(RobocraftService);
  const dynamics = runtime.read(DynamicsService);
  const behavior = runtime.read(BehaviorService);
  const rules = runtime.read(RuleService);
  const webSandbox = runtime.read(WebSandboxService);
  const viewSelection = runtime.read(ViewSelectionService);
  const changeStream = runtime.read(EntityTagChangeStreamService);
  const receiptBanner = runtime.tryRead(ReceiptBannerService);
  const liveEightChannel = runtime.read(LiveEightChannelCaptureService);

  // Configure deterministic periodic rules BEFORE the first fixed step (`RL-02..04`)
  try {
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
  } catch {
    // Already started in hot reload or custom test harness
  }

  // Seed default interactive Behavior & Spatial Zone fixtures in main scene (`BE-01..05`, `PL-03`, `BL-11`, `RL-02..04`)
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

  // Active level & mode state
  let activeLevelId = 'prairie';
  let activeSlotId = 'default';
  let activeVehicleId = 'rc-player-1';
  let activePresetId = robocraft.listPresets()[0]?.presetId ?? 'scout-buggy';
  let lastDamageReport: VoxelDamageReport | null = null;
  let lastShellState: ElasticShellState | null = null;
  let lastFluidSample: ThreeTierPoolSample = dynamics.sampleThreeTierPool(0, 1, 0, 0);
  let lastRiderStep: RiderStepResult | null = null;
  let lastZoneEval: ReturnType<typeof behavior.evaluateZonesAt> | null = null;
  const firedRuleEvents: RuleRequest[] = [];
  let cratePosMeters: Vec3 = [0, 0.6, 0];
  let arenaLocomotion: 'foot' | 'wheel' | 'track' = 'foot';
  let arenaVictory: 'ongoing' | 'blue-victory' | 'red-victory' = 'ongoing';
  let lastSelectionToken: { token: string; target: Ref; expiresAtTick: number; relation: SpatialSelectorRelation } | null = null;

  // Ensure initial Robocraft preset vehicle exists for Proving Ground
  robocraft.spawnPreset(activeVehicleId, activePresetId, [0, 1.2, 4]);
  changeStream.openSession('prairie', 1, 0);

  function evaluateArenaVictory(match: ArenaMatchReadback): 'ongoing' | 'blue-victory' | 'red-victory' {
    const allTargetsDown = match.targets.length > 0 && match.targets.every((t) => t.destroyed);
    if (allTargetsDown || (match.crateOnPlatform && match.captureProgress >= 1) || match.score.blue >= 100) {
      return 'blue-victory';
    }
    if (match.score.red >= 100) return 'red-victory';
    return 'ongoing';
  }

  return {
    arena,
    robocraft,
    dynamics,
    behavior,
    rules,
    webSandbox,
    viewSelection,
    changeStream,
    receiptBanner,
    liveEightChannel,

    onLevelActivated(levelId: string, slotId: string, writerEpoch: number, worldRevision: number) {
      activeLevelId = levelId;
      activeSlotId = slotId;
      changeStream.openSession(`${levelId}/${slotId}`, writerEpoch, worldRevision);
      if (levelId === 'combat-arena') {
        arena.resetMatch(0);
        cratePosMeters = [0, 0.6, 0];
        arenaVictory = 'ongoing';
      } else if (levelId === 'robocraft-proving-ground') {
        lastDamageReport = null;
        robocraft.spawnPreset(activeVehicleId, activePresetId, [0, 1.2, 4]);
      } else if (levelId === 'red-cliff' || levelId === 'flood-lab' || levelId === 'flood-town' || levelId === 'prairie') {
        webSandbox.selectScenario(levelId as WebScenarioId, slotId);
      }
    },

    /** Called each animation / fixed step with live player feet & controls to drive real gameplay! */
    syncPlayerTick(
      playerPos: { readonly x: number; readonly y: number; readonly z: number },
      waterDepthMeters: number,
      controls?: { readonly drive: number; readonly steer: number; readonly lift: number },
    ) {
      const simTick = runtime.simTick;
      const feet: Vec3 = [playerPos.x, playerPos.y, playerPos.z];
      behavior.setActorPose('player', feet, [0, 0, 0]);
      dynamics.updateSeekingTarget('player', [playerPos.x, playerPos.y + 0.8, playerPos.z]);
      lastFluidSample = dynamics.sampleThreeTierPool(playerPos.x, playerPos.y, playerPos.z, 0);
      lastRiderStep = behavior.stepRider(feet, [0, 0, 0], false, simTick);
      lastZoneEval = behavior.evaluateZonesAt('player', feet, waterDepthMeters, simTick);

      // Drain periodic rule activations (`RL-02..04`)
      const req: RuleRequest = { ruleId: '', simTick: 0 };
      while (rules.takeRequest(req)) {
        firedRuleEvents.push({ ruleId: req.ruleId, simTick: req.simTick });
        if (firedRuleEvents.length > 32) firedRuleEvents.shift();
        if (req.ruleId === 'beacon-pulse-rule') {
          dynamics.pluckRibbon('prairie-ribbon', 4, 0.35);
        }
      }

      if (activeLevelId === 'combat-arena') {
        arena.moveActor('player', arenaLocomotion, feet);
        const match = arena.readMatch();
        arenaVictory = evaluateArenaVictory(match);
      }

      if (activeLevelId === 'robocraft-proving-ground' && controls) {
        const tel = robocraft.readVehicle(activeVehicleId);
        if (tel && tel.driverActorId === 'player' && (controls.drive !== 0 || controls.steer !== 0 || controls.lift !== 0)) {
          robocraft.driveVehicle(activeVehicleId, { throttle: controls.drive, steer: controls.steer, lift: controls.lift }, simTick);
        }
      }
    },

    // --- Arena Player Actions (`CA-01..06`) ---
    arenaSetLocomotion(mode: 'foot' | 'wheel' | 'track') {
      arenaLocomotion = mode;
      return arenaLocomotion;
    },
    arenaPushCrate(dx: number, dz: number) {
      const res = arena.pushMidfieldCrate([dx, 0, dz]);
      cratePosMeters = res.cratePositionMeters;
      arenaVictory = evaluateArenaVictory(arena.readMatch());
      return res;
    },
    arenaAttackTarget(targetId: string, damage = 55) {
      const hit = arena.hitRangeTarget(targetId, damage);
      arenaVictory = evaluateArenaVictory(arena.readMatch());
      return hit;
    },
    arenaRestartMatch() {
      const m = arena.resetMatch(runtime.simTick);
      cratePosMeters = [0, 0.6, 0];
      arenaVictory = 'ongoing';
      return m;
    },
    readArenaHud() {
      const match = arena.readMatch();
      return {
        ...match,
        locomotion: arenaLocomotion,
        cratePosMeters,
        victory: arenaVictory,
      };
    },

    // --- Robocraft Player Actions (`RC-01..12`) ---
    robocraftSelectPreset(presetId: string): VehicleTelemetry | null {
      activePresetId = presetId;
      lastDamageReport = null;
      return robocraft.spawnPreset(activeVehicleId, presetId, [0, 1.4, 4]);
    },
    robocraftBoard() {
      return robocraft.boardVehicle(activeVehicleId, 'player', runtime.simTick);
    },
    robocraftDismount(exitBlocked = false) {
      const blocked = exitBlocked ? (['left', 'right', 'front', 'back'] as const) : ([] as const);
      return robocraft.dismountVehicle(activeVehicleId, blocked, runtime.simTick);
    },
    robocraftDriveStep(drive: number, steer: number, lift: number) {
      return robocraft.driveVehicle(activeVehicleId, { throttle: drive, steer, lift }, runtime.simTick);
    },
    robocraftImpactPart(partId: string, damage = 900) {
      const tel = robocraft.readVehicle(activeVehicleId);
      const preset = robocraft.listPresets().find((p) => p.presetId === (tel?.presetId ?? activePresetId));
      const targetPart = preset?.parts.find((p) => p.partId === partId) ?? preset?.parts[preset.parts.length - 1];
      const hitCell: readonly [number, number, number] = targetPart
        ? [targetPart.minCell[0], targetPart.minCell[1], targetPart.minCell[2]]
        : [0, 0, 0];
      lastDamageReport = robocraft.applyWeaponDamage(activeVehicleId, hitCell, damage, 1);
      return lastDamageReport;
    },
    readRobocraftHud() {
      const vehicle = robocraft.readVehicle(activeVehicleId);
      const presets = robocraft.listPresets();
      const activeBlueprint = presets.find((p) => p.presetId === (vehicle?.presetId ?? activePresetId));
      const validation = activeBlueprint ? robocraft.validateBlueprint(activeBlueprint.parts) : null;
      const hollowFrame = robocraft.listPrefabs().find((p) => p.prefabId === 'chassis-hollow-frame-5x5');
      const clearance = hollowFrame
        ? robocraft.checkClearance([{ partId: 'frame-1', prefabId: hollowFrame.prefabId, minCell: [0, 0, 0], yawQuarter: 0 }], 0.6, 0.6)
        : null;
      return {
        prefabCount: robocraft.listPrefabs().length,
        presets: presets.map(({ presetId, title, parts }) => ({ presetId, title, partCount: parts.length, partIds: parts.map((p) => p.partId) })),
        vehicle,
        validation,
        clearance,
        lastDamageReport,
      };
    },

    // --- Mechanics (Behavior / Rules / Dynamics) Player Actions (`F` + `J`) ---
    triggerInteractiveSwitch() {
      return behavior.startTimedAction({
        actionId: `switch-lift-${runtime.simTick}`,
        entityId: 'courtyard-gate',
        durationTicks: 90,
        deltaMeters: [0, 2.5, 0],
        revertOnComplete: true,
      }, runtime.simTick);
    },
    applyCustomScript(source: string) {
      return behavior.upsertBehavior({
        kind: 'script-rule',
        id: 'player-custom-script',
        entityId: 'script-beacon',
        source,
        maxOpsPerTick: 64,
      });
    },
    pluckRibbonWave(impulseY = 0.85) {
      return dynamics.pluckRibbon('prairie-ribbon', 4, impulseY);
    },
    toggleShellSoftening(softened: boolean) {
      dynamics.setShellSoftened('prairie-shell', softened);
      lastShellState = dynamics.compressShell('prairie-shell', [12, 16, 8]);
      return lastShellState;
    },
    fireSeekingParticles() {
      const p1 = dynamics.emitSeekingParticle('beacon-emitter', [-5, 2.2, -2], 'player', [1.5, 2.2, 1.0]);
      const p2 = dynamics.emitSeekingParticle('beacon-emitter', [-4.5, 2.5, -2], 'player', [-1.2, 2.4, 1.2]);
      return [p1, p2];
    },
    recallParticles(slot: 1 | 2) {
      return dynamics.recallParticle(slot, [-5, 2.2, -2]);
    },
    extinguishBeaconEmitter() {
      return dynamics.extinguishEmitter('beacon-emitter');
    },
    reigniteBeaconEmitter() {
      dynamics.upsertEmitter('beacon-emitter', [-5, 2.2, -2], 24);
      return dynamics.readEmitter('beacon-emitter');
    },
    readMechanicsHud() {
      return {
        simTick: runtime.simTick,
        behaviors: behavior.listBehaviors(),
        actors: {
          sentinel: behavior.readActorPose('sentinel-orb'),
          companion: behavior.readActorPose('companion-drone'),
          gate: behavior.readActorPose('courtyard-gate'),
          beacon: behavior.readActorPose('script-beacon'),
        },
        rider: lastRiderStep,
        zones: lastZoneEval,
        ruleSchedule: rules.snapshot(),
        recentRuleActivations: firedRuleEvents,
        dynamics: {
          ribbon: dynamics.readRibbonPool('prairie-ribbon'),
          fluidAtFeet: lastFluidSample,
          shell: lastShellState,
          emitter: dynamics.readEmitter('beacon-emitter'),
          particles: dynamics.listParticles(),
        },
      };
    },

    // --- Web Sandbox (`WB-01..16`) ---
    webApplyPreset(presetId: string): WebScenarioEnding {
      return webSandbox.applyScenarioPreset(presetId);
    },
    webSetOverview(cityWide: boolean) {
      return webSandbox.setOverviewMode(cityWide);
    },
    webSaveCheckpoint(label: 'A' | 'B', busy = false) {
      return webSandbox.saveScenarioCheckpoint(label, busy);
    },
    webRestoreCheckpoint(label: 'A' | 'B', busy = false) {
      return webSandbox.restoreScenarioCheckpoint(label, busy);
    },
    webPreviewCounterfactual(presetId: string): CounterfactualBranchReceipt {
      return webSandbox.previewCounterfactual(presetId);
    },
    webCommitCounterfactual(branchId: string) {
      return webSandbox.commitCounterfactual(branchId);
    },
    webCancelCounterfactual(branchId: string) {
      return webSandbox.cancelCounterfactual(branchId);
    },
    webRunPrimitive(
      primitive: 'material-def' | 'nav-link' | 'force-field' | 'hydro-thermal' | 'barrage-swarm' | 'anchored-script',
      params: Readonly<Record<string, string | number | boolean>> = {},
    ) {
      return webSandbox.runControlledPrimitive(primitive, params);
    },
    webStartRecording() {
      webSandbox.startRecording();
    },
    webStopRecording() {
      return webSandbox.stopRecording();
    },

    // --- View Selection (`QS-03`), Change Stream (`QS-04`), & Receipt Banner (`E1`) ---
    resolveViewSelection(
      relation: SpatialSelectorRelation,
      eyeMeters: Vec3,
      yawRadians: number,
      pitchRadians: number,
      worldRevision: number,
      candidates: readonly SpatialSelectableCandidate[],
      filter?: string,
    ) {
      const cosP = Math.cos(pitchRadians);
      const forward: Vec3 = [-Math.sin(yawRadians) * cosP, Math.sin(pitchRadians), -Math.cos(yawRadians) * cosP];
      const right: Vec3 = [Math.cos(yawRadians), 0, -Math.sin(yawRadians)];
      const up: Vec3 = [0, 1, 0];
      const out = viewSelection.resolve({
        relation,
        ...(filter ? { nameOrRoleFilter: filter } : {}),
        camera: {
          eyeMeters,
          forward,
          right,
          up,
          fovDegrees: 65,
          aspect: 1280 / 720,
          simTick: runtime.simTick,
          worldRevision,
        },
        candidates,
      });
      if (out.status === 'selected') {
        lastSelectionToken = {
          token: out.selectionToken,
          target: out.target,
          expiresAtTick: out.expiresAtTick,
          relation,
        };
      }
      return out;
    },
    validateLastSelection(worldRevision: number) {
      if (!lastSelectionToken) return null;
      return {
        ...lastSelectionToken,
        validation: viewSelection.validateToken(lastSelectionToken.token, runtime.simTick, worldRevision),
      };
    },
    recordWorldCommitInStream(
      kind: 'entity-added' | 'entity-updated' | 'entity-removed',
      ref: Ref,
      worldRevision: number,
      summary: string,
    ) {
      changeStream.recordEntityMutation(kind, ref, worldRevision, runtime.simTick, summary);
    },
    recordWorldUndoInStream(revertedAfterRevision: number, newRevision: number, refs: readonly Ref[]) {
      changeStream.recordUndo(revertedAfterRevision, newRevision, runtime.simTick, refs);
    },
    showDarkReceipt(receipt: CommandReceipt, meta?: ReceiptBannerMeta) {
      return receiptBanner?.show(receipt, meta) ?? null;
    },
    openEightChannelRecording(episodeId: string, width = 1280, height = 720) {
      return liveEightChannel.openSession({ episodeId, width, height, targetFps: 30 });
    },
    verifyEightChannelManifest(manifest: LiveEightChannelManifest) {
      let monotonic = true;
      for (let i = 1; i < manifest.frameIndex.length; i++) {
        if (manifest.frameIndex[i]!.simTick <= manifest.frameIndex[i - 1]!.simTick ||
            manifest.frameIndex[i]!.frameId !== manifest.frameIndex[i - 1]!.frameId + 1) {
          monotonic = false;
          break;
        }
      }
      return {
        ok: manifest.frameCount > 0 && manifest.droppedFrames === 0 && monotonic && manifest.channels.length === 8,
        monotonic,
        channelCount: manifest.channels.length,
        frameCount: manifest.frameCount,
        droppedFrames: manifest.droppedFrames,
        sustainedFps: manifest.sustainedFps,
        usagePolicy: manifest.usagePolicy,
        legalReview: manifest.legalReview,
      };
    },

    /** Builds 3D dynamic box markers so Arena, Robocraft, Behavior & Dynamics are visibly rendered in WebGPU! */
    buildVisualActors(): readonly VisualGameplayActor[] {
      const visuals: VisualGameplayActor[] = [];

      if (activeLevelId === 'combat-arena') {
        const match = arena.readMatch();
        visuals.push({ id: 'arena-crate', pos: cratePosMeters, size: [1.1, 1.1, 1.1], colorKey: match.crateOnPlatform ? 'gold' : 'bronze', yaw: 0 });
        for (const t of match.targets) {
          if (t.destroyed) continue;
          visuals.push({ id: `target-${t.targetId}`, pos: t.positionMeters, size: [1.2, 2.0, 0.5], colorKey: 'red', yaw: 0 });
        }
        for (const u of match.patrolUnits) {
          visuals.push({
            id: `unit-${u.unitId}`,
            pos: u.positionMeters,
            size: u.kind === 'turret-tower' ? [1.6, 3.2, 1.6] : [1.0, 0.8, 1.4],
            colorKey: u.alertTargetId ? 'ember' : 'blue',
            yaw: u.headingRadians,
          });
        }
        return visuals;
      }

      if (activeLevelId === 'robocraft-proving-ground') {
        const tel = robocraft.readVehicle(activeVehicleId);
        if (tel) {
          const preset = robocraft.listPresets().find((p) => p.presetId === tel.presetId);
          const cosY = Math.cos(tel.yawRadians);
          const sinY = Math.sin(tel.yawRadians);
          for (const part of preset?.parts ?? []) {
            if (!tel.activePartIds.includes(part.partId)) continue;
            const spec = robocraft.getPrefab(part.prefabId);
            const sx = (spec?.sizeCells[0] ?? 1) * 0.35;
            const sy = (spec?.sizeCells[1] ?? 1) * 0.35;
            const sz = (spec?.sizeCells[2] ?? 1) * 0.35;
            const lx = part.minCell[0] * 0.35;
            const ly = part.minCell[1] * 0.35;
            const lz = part.minCell[2] * 0.35;
            const wx = tel.positionMeters[0] + lx * cosY - lz * sinY;
            const wy = tel.positionMeters[1] + ly;
            const wz = tel.positionMeters[2] + lx * sinY + lz * cosY;
            const colorKey = spec?.category === 'cockpit' ? 'gold'
              : spec?.category === 'weapon' ? 'red'
                : spec?.category === 'wheel' || spec?.category === 'track' ? 'steel'
                  : spec?.category === 'thruster' || spec?.category === 'wing' || spec?.category === 'hover' ? 'teal'
                    : 'blue';
            visuals.push({ id: `rc-${part.partId}`, pos: [wx, wy, wz], size: [sx, sy, sz], colorKey, yaw: tel.yawRadians });
          }
          // Render severed islands resting on ground nearby so disconnection is visually unmistakable!
          tel.detachedPartIds.forEach((pid, idx) => {
            visuals.push({
              id: `rc-severed-${pid}`,
              pos: [tel.positionMeters[0] + 2.2 + idx * 0.7, 0.25, tel.positionMeters[2] + 1.5],
              size: [0.45, 0.45, 0.45],
              colorKey: 'ember',
              yaw: idx * 0.5,
            });
          });
        }
        return visuals;
      }

      // Prairie & Web Sandbox: render Behavior sentinel, companion drone, auto-gate, script beacon, ribbon & particles!
      const sentinel = behavior.readActorPose('sentinel-orb');
      if (sentinel) visuals.push({ id: 'beh-sentinel', pos: sentinel.positionMeters, size: [0.65, 0.65, 0.65], colorKey: 'gold', yaw: sentinel.headingRadians });
      const companion = behavior.readActorPose('companion-drone');
      if (companion) visuals.push({ id: 'beh-companion', pos: companion.positionMeters, size: [0.6, 0.5, 0.8], colorKey: 'teal', yaw: companion.headingRadians });
      const gate = behavior.readActorPose('courtyard-gate');
      if (gate) visuals.push({ id: 'beh-gate', pos: gate.positionMeters, size: [2.4, 2.2, 0.35], colorKey: 'bronze', yaw: 0 });
      const beacon = behavior.readActorPose('script-beacon');
      if (beacon) visuals.push({ id: 'beh-beacon', pos: beacon.positionMeters, size: [0.7, 1.2, 0.7], colorKey: 'ember', yaw: 0 });

      const ribbon = dynamics.readRibbonPool('prairie-ribbon');
      if (ribbon) {
        ribbon.nodeHeightsY.forEach((hy, idx) => {
          visuals.push({
            id: `dyn-ribbon-${idx}`,
            pos: [3 + idx * 1.0, Math.max(0.15, hy), -2],
            size: [0.55, 0.16, 0.55],
            colorKey: 'blue',
            yaw: 0,
          });
        });
      }
      for (const p of dynamics.listParticles()) {
        visuals.push({
          id: `dyn-pt-${p.particleId}`,
          pos: p.positionMeters,
          size: [0.3, 0.3, 0.3],
          colorKey: p.recalledSlot ? 'gold' : 'ember',
          yaw: 0,
        });
      }
      return visuals;
    },
  };
}
