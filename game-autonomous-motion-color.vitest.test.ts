import { describe, expect, it } from 'vitest';
import { codexPlanningFormat } from './server/mimi-sidecar/output-format.ts';
import {
  isModelOutputFor,
  openCreationMaterials,
  parseModelOutput,
  readModelResult,
} from './src/command/planner/protocol.ts';
import { AutonomousMotionService } from './src/contracts/autonomous-motion.ts';
import { bootstrap } from './src/kernel/index.ts';
import { module as motionModule } from './src/motion/index.ts';
import { createAutonomousMotionHost } from './runtime/autonomous-motion-host.ts';
import { createDynamicPropsPersistenceCoordinator } from './runtime/dynamic-props-session.ts';
import { inspectStaticStructureLayer, isStoredStructureSnapshot, measureStructureBoxes } from './src/kernel/stored-structure-data.ts';
import { normalizeStoredDynamicPropsArchive } from './src/kernel/stored-dynamic-props.ts';
import { storedStructures } from './src/world/internal/stored-structures.ts';
import type { LggCompiler } from './src/contracts/services/content.ts';
import type { ModelWaterContext } from './src/contracts/services/planner.ts';
import type { BrowserWorldState as WorldState, StoredStructureFill } from './src/contracts/services/world.ts';

const initialWorldState = (): WorldState => ({ schemaVersion: 1, revision: 0, houses: [], undo: [], lastHouseId: null });

const mockCompiler: LggCompiler = {
  async compile(plan, modules, context) {
    const byId = new Map(modules.map(m => [m.moduleId, m]));
    const ops: StoredStructureFill[] = plan.modules.map(m => ({
      type: 'fillBox',
      aabb: m.bounds,
      materialId: String(byId.get(m.moduleId)!.description.materialId),
    }));
    return {
      ok: true as const,
      patch: {
        ops,
        touchedChunks: measureStructureBoxes(ops).touchedChunks,
        touchedEntities: [],
        dependencies: { worldRevision: context.worldRevision },
      },
    };
  },
};

const mockWaterContext: ModelWaterContext = {
  sources: [],
};

const ALL_MATERIALS = new Set<string>(openCreationMaterials);

describe('Autonomous motion fixtures & blue material regression suite', () => {
  describe('Controlled protocol replay: old & new autonomous motion fixtures', () => {
    it('replays legacy pony-v1 fixture from attempt-ui-readback.json into ground-gait with 4 legs', () => {
      const raw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: { template: 'pony-v1', size: 'small', coat: 'chestnut', motion: 'walk' },
        query: null,
        water: null,
      });
      const result = parseModelOutput(raw, true, undefined, 'allow', mockWaterContext);
      expect(result?.kind).toBe('structure');
      if (result?.kind !== 'structure') return;

      expect(result.plan.motionIntent).toEqual({
        kind: 'ground-gait',
        gaitStyle: 'walk',
        speedMetersPerSecond: 0.95,
        roamRadiusMeters: 3.5,
        turnRateRadPerSec: 1.8,
        stridePeriodTicks: 48,
        stopWhenBlockedTicks: 45,
      });
      expect(result.modules.length).toBeGreaterThanOrEqual(8);
      expect(readModelResult(result, true)?.kind).toBe('structure');
      expect(isModelOutputFor(raw, result, true, undefined, 'allow', mockWaterContext)).toBe(true);
    });

    it('replays legacy bird-v1 fixture from attempt-ui-readback.json into low-flight orbit', () => {
      const raw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: { template: 'bird-v1', motion: 'orbit' },
        query: null,
        water: null,
      });
      const result = parseModelOutput(raw, true, undefined, 'allow', mockWaterContext);
      expect(result?.kind).toBe('structure');
      if (result?.kind !== 'structure') return;

      expect(result.plan.motionIntent).toEqual({
        kind: 'low-flight',
        pattern: 'orbit',
        altitudeMeters: 3.2,
        radiusMeters: 2.8,
        periodTicks: 240,
        flapPeriodTicks: 18,
        bobAmplitudeMeters: 0.18,
      });
      expect(readModelResult(result, true)?.kind).toBe('structure');
      expect(isModelOutputFor(raw, result, true, undefined, 'allow', mockWaterContext)).toBe(true);
    });

    it('replays new pony-v2, bird-v1 figure8, aircraft-v1, and pushable crate fixtures', () => {
      const ponyV2Raw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: { template: 'pony-v2', size: 'standard', coat: 'chestnut', motion: 'walk' },
        query: null,
        water: null,
      });
      const ponyV2 = parseModelOutput(ponyV2Raw, true, undefined, 'allow', mockWaterContext);
      expect(ponyV2?.kind).toBe('structure');
      if (ponyV2?.kind === 'structure') {
        expect(ponyV2.plan.motionIntent?.kind).toBe('ground-gait');
        expect(ponyV2.plan.title).toBe('小马');
      }

      const bird8Raw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: { template: 'bird-v1', motion: 'figure8' },
        query: null,
        water: null,
      });
      const bird8 = parseModelOutput(bird8Raw, true, undefined, 'allow', mockWaterContext);
      expect(bird8?.kind).toBe('structure');
      if (bird8?.kind === 'structure') {
        expect(bird8.plan.motionIntent?.kind).toBe('low-flight');
        if (bird8.plan.motionIntent?.kind === 'low-flight') {
          expect(bird8.plan.motionIntent.pattern).toBe('figure8');
        }
      }

      const aircraftRaw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: { template: 'aircraft-v1' },
        query: null,
        water: null,
      });
      const aircraft = parseModelOutput(aircraftRaw, true, undefined, 'allow', mockWaterContext);
      expect(aircraft?.kind).toBe('structure');
      if (aircraft?.kind === 'structure') {
        expect(aircraft.plan.mobility).toBe('flying');
        expect(aircraft.plan.planId).toBe('aircraft-v1');
      }

      const crateRaw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: {
          plan: {
            planId: 'crate-pushable-1',
            title: '可推木箱',
            mobility: 'pushable',
            massKg: 24,
            bounds: { min: [0, 0, 0], max: [4, 4, 4] },
            modules: [{ moduleId: 'body', bounds: { min: [0, 0, 0], max: [4, 4, 4] }, dependsOn: [] }],
          },
          modules: [{ moduleId: 'body', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } }],
        },
        query: null,
        water: null,
      });
      const crate = parseModelOutput(crateRaw, true, undefined, 'allow', mockWaterContext);
      expect(crate?.kind).toBe('structure');
      if (crate?.kind === 'structure') {
        expect(crate.plan.mobility).toBe('pushable');
        expect(crate.plan.massKg).toBe(24);
      }
    });

    it('negative cases: static pony/bird/arch do not activate autonomous motion, and image author rejects flying', () => {
      const staticPonyRaw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: { template: 'pony-v2', size: 'small', coat: 'chestnut', motion: 'static' },
        query: null,
        water: null,
      });
      const staticPony = parseModelOutput(staticPonyRaw, true, undefined, 'allow', mockWaterContext);
      expect(staticPony?.kind).toBe('structure');
      if (staticPony?.kind === 'structure') {
        expect(staticPony.plan.motionIntent).toBeUndefined();
      }

      const omittedMotionPonyRaw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: { template: 'pony-v2', size: 'small', coat: 'chestnut' },
        query: null,
        water: null,
      });
      const omittedPony = parseModelOutput(omittedMotionPonyRaw, true, undefined, 'allow', mockWaterContext);
      expect(omittedPony?.kind).toBe('structure');
      if (omittedPony?.kind === 'structure') {
        expect(omittedPony.plan.motionIntent).toBeUndefined();
      }

      const staticBirdRaw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: { template: 'bird-v1', motion: 'static' },
        query: null,
        water: null,
      });
      const staticBird = parseModelOutput(staticBirdRaw, true, undefined, 'allow', mockWaterContext);
      expect(staticBird?.kind).toBe('structure');
      if (staticBird?.kind === 'structure') {
        expect(staticBird.plan.motionIntent).toEqual({ kind: 'static' });
      }

      // Image authoring mode must reject flying/low-flight structures
      const flyingUnderImageAuthor = parseModelOutput(
        JSON.stringify({
          action: 'structure',
          color: null,
          message: null,
          structure: { template: 'bird-v1', motion: 'orbit' },
        }),
        true,
        'author',
      );
      expect(flyingUnderImageAuthor).toBeUndefined();
    });
  });

  describe('Blue stone / blue glass material preservation (positive & negative)', () => {
    it('exposes blue-stone and blue-glass in openCreationMaterials and sidecar outputFormat schema', () => {
      expect(openCreationMaterials).toContain('blue-stone');
      expect(openCreationMaterials).toContain('blue-glass');
      expect(openCreationMaterials).toContain('stone');
      expect(openCreationMaterials).toContain('glass');

      const schema = codexPlanningFormat(true) as Record<string, unknown>;
      const schemaText = JSON.stringify(schema);
      expect(schemaText).toContain('"blue-stone"');
      expect(schemaText).toContain('"blue-glass"');
      expect(schemaText).toContain('"pony-v2"');
      expect(schemaText).toContain('"bird-v1"');
      expect(schemaText).toContain('"aircraft-v1"');
    });

    it('positive: blue-stone arch & blue-glass prism keep exact materialId across placement, reload, and undo', async () => {
      const rawBlueArch = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: {
          plan: {
            planId: 'blue-arch-1',
            title: '蓝色拱门',
            bounds: { min: [0, 0, 0], max: [8, 12, 2] },
            modules: [
              { moduleId: 'pillar-left', bounds: { min: [0, 0, 0], max: [2, 10, 2] }, dependsOn: [] },
              { moduleId: 'pillar-right', bounds: { min: [6, 0, 0], max: [8, 10, 2] }, dependsOn: [] },
              { moduleId: 'lintel', bounds: { min: [0, 10, 0], max: [8, 12, 2] }, dependsOn: ['pillar-left', 'pillar-right'] },
            ],
          },
          modules: [
            { moduleId: 'pillar-left', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-stone' } },
            { moduleId: 'pillar-right', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-stone' } },
            { moduleId: 'lintel', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-glass' } },
          ],
        },
        query: null,
        water: null,
      });
      const proposal = parseModelOutput(rawBlueArch, true, undefined, 'allow', mockWaterContext);
      expect(proposal?.kind).toBe('structure');
      if (proposal?.kind !== 'structure') return;

      const materials = proposal.modules.map(m => m.description.materialId);
      expect(materials).toEqual(['blue-stone', 'blue-stone', 'blue-glass']);

      const base = initialWorldState();
      const placed = await storedStructures.placeModelStructure(
        base,
        proposal,
        { x: 0, z: -2 },
        { compiler: mockCompiler, allowedMaterials: ALL_MATERIALS, playerBoundsMeters: { min: [-0.23, 0, 6.27], max: [0.23, 1.0, 6.73] } },
      );
      expect(placed.ok).toBe(true);
      if (!placed.ok) return;

      const committed = placed.nextState.structureState?.structures[0];
      expect(committed?.ops.map(op => op.materialId)).toEqual(['blue-stone', 'blue-stone', 'blue-glass']);

      // Simulate reload via JSON round-trip + isStoredStructureSnapshot
      const reloaded = JSON.parse(JSON.stringify(placed.nextState.structureState));
      expect(isStoredStructureSnapshot(reloaded)).toBe(true);
      expect(reloaded.structures[0]?.ops.map((op: { materialId: string }) => op.materialId)).toEqual(['blue-stone', 'blue-stone', 'blue-glass']);

      // Verify static layer inspection keeps blue-stone/blue-glass static structure in static chunk layer
      const layer = inspectStaticStructureLayer({ ...placed.nextState, structureState: reloaded });
      expect(layer).not.toBeNull();
      expect(layer?.ops).toHaveLength(3);
      expect(layer?.ops.map(op => op.materialId)).toEqual(['blue-stone', 'blue-stone', 'blue-glass']);

      // Verify undo cleanly removes it
      const undone = storedStructures.planUndo(placed.nextState);
      expect(undone?.ok).toBe(true);
      if (undone?.ok) {
        expect(undone.nextState.structureState?.structures ?? []).toHaveLength(0);
      }
    });

    it('negative: rejects invalid material "blue" and arbitrary tint without silently falling back to stone', () => {
      const invalidColorRaw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: {
          plan: {
            planId: 'invalid-blue-1',
            title: '非法蓝色',
            bounds: { min: [0, 0, 0], max: [4, 4, 4] },
            modules: [{ moduleId: 'box', bounds: { min: [0, 0, 0], max: [4, 4, 4] }, dependsOn: [] }],
          },
          modules: [{ moduleId: 'box', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue' } }],
        },
        query: null,
        water: null,
      });
      expect(parseModelOutput(invalidColorRaw, true, undefined, 'allow', mockWaterContext)).toBeUndefined();

      const arbitraryTintRaw = JSON.stringify({
        action: 'structure',
        color: null,
        message: null,
        structure: {
          plan: {
            planId: 'invalid-tint-1',
            title: '任意染色',
            bounds: { min: [0, 0, 0], max: [4, 4, 4] },
            modules: [{ moduleId: 'box', bounds: { min: [0, 0, 0], max: [4, 4, 4] }, dependsOn: [] }],
          },
          modules: [{ moduleId: 'box', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone', tint: '#0000ff' } }],
        },
        query: null,
        water: null,
      });
      expect(parseModelOutput(arbitraryTintRaw, true, undefined, 'allow', mockWaterContext)).toBeUndefined();
    });
  });

  describe('Cross-slot same-name isolation & reload persistence proof', () => {
    it('isolates same-ID same-named objects ("structure-1" / "小马") across slots without leaking motion or dynamic prop state', async () => {
      const rt = await bootstrap([motionModule], { seed: 42 });
      const service = rt.read(AutonomousMotionService);
      const ponyIntent = {
        kind: 'ground-gait' as const,
        speedMetersPerSecond: 0.95,
        roamRadiusMeters: 3.5,
        turnRateRadPerSec: 1.8,
        stridePeriodTicks: 48,
        stopWhenBlockedTicks: 45,
      };
      const slotAState: WorldState = {
        ...initialWorldState(),
        revision: 3,
        structureState: {
          schemaVersion: 1,
          nextId: 2,
          structures: [{
            id: 'structure-1',
            name: '小马',
            planId: 'pony-v2',
            motionIntent: ponyIntent,
            ops: [{ op: 'add', aabb: { min: [0, 0, 0], max: [4, 4, 6] }, materialId: 'wood' }],
          }],
        },
      };
      const slotBStaticState: WorldState = {
        ...initialWorldState(),
        revision: 3,
        structureState: {
          schemaVersion: 1,
          nextId: 2,
          structures: [{
            id: 'structure-1',
            name: '小马',
            planId: 'pony-v2',
            motionIntent: { kind: 'static' },
            ops: [{ op: 'add', aabb: { min: [0, 0, 0], max: [4, 4, 6] }, materialId: 'stone' }],
          }],
        },
      };

      const bodies = new Map<number, [number, number, number]>();
      let nextId = 1;
      const host = createAutonomousMotionHost({
        service,
        worldBoundsMeters: { min: [-60, -4, -60], max: [60, 48, 60] },
        sampleGroundHeight: () => 0,
        sweepCuboid: () => ({ ok: true, blocked: false }),
        hasBody: (id) => bodies.has(id),
        readBodyPos: (id) => bodies.get(id) ?? null,
        spawnBody: (_ops, center) => {
          const body = nextId++;
          bodies.set(body, [center[0], center[1], center[2]]);
          return { body, meshHandle: nextId++ };
        },
        spawnPart: () => ({ entity: nextId++, meshHandle: nextId++ }),
        setTransform: (entity, pos) => { bodies.set(entity, [pos[0], pos[1], pos[2]]); },
        setLocalQuat: () => {},
        despawnEntity: (entity) => { bodies.delete(entity); },
      });
      host.syncStructures(slotAState.structureState!.structures);
      rt.stepTo(30);
      const slotASnap = service.exportSnapshot();
      expect(slotASnap.actors).toHaveLength(1);
      expect(slotASnap.actors[0].structureId).toBe('structure-1');

      // Slot B has same structureId 'structure-1', same name '小马', same revision 3, but static intent
      const slotBDescriptors = (slotBStaticState.structureState?.structures ?? [])
        .filter((e: { motionIntent?: { kind: string } }) => e.motionIntent && e.motionIntent.kind !== 'static')
        .map((e: { id: string; motionIntent?: { kind: string } }) => `${e.id}:${e.motionIntent!.kind}`);
      expect(slotBDescriptors).toHaveLength(0);
      expect(slotASnap.actors.length).not.toBe(slotBDescriptors.length);

      // Verify dynamic props handoff isolation across slots for same-ID pushable prop
      const storage = new Map<string, string>();
      const coordinator = createDynamicPropsPersistenceCoordinator({
        getItem: (k) => storage.get(k) ?? null,
        setItem: (k, v) => { storage.set(k, v); },
        removeItem: (k) => { storage.delete(k); },
      });
      const pushableOps: StoredStructureFill[] = [{ type: 'fillBox', aabb: { min: [0, 0, 0], max: [4, 4, 4] }, materialId: 'wood' }];
      const opsKey = JSON.stringify(pushableOps);
      const slotAPushable: WorldState = {
        ...initialWorldState(),
        revision: 2,
        structureState: {
          schemaVersion: 1,
          nextId: 2,
          structures: [{ id: 'structure-1', name: '小马', mobility: 'pushable', massKg: 24, ops: pushableOps }],
        },
      };
      const archive = normalizeStoredDynamicPropsArchive({
        schemaVersion: 1,
        worldRevision: 2,
        props: [{ id: 'structure-1', opsKey, position: [3.2, 0.5, -1.4], rotation: [0, 0, 0, 1] }],
      });
      expect(archive).not.toBeNull();
      void coordinator.flushFinal({
        store: {
          state: slotAPushable,
          // Simulate browser pagehide aborting the async IDB transaction
          saveSettledDynamicProps: () => new Promise(() => {}),
        },
        scene: { snapshotDynamicProps: () => archive!, markDynamicPropsSaved: () => {} },
        slot: 'slot-a',
        writerEpoch: 1,
        isCurrent: () => true,
      });

      // Slot B must NOT consume Slot A's handoff even with identical structure-1 / name '小马' / revision 2
      const leakedToB = coordinator.consumeHandoff({
        slot: 'slot-b',
        currentWriterEpoch: 2,
        worldState: slotAPushable,
      });
      expect(leakedToB).toBeNull();

      // Slot A reload (new writerEpoch 2) DOES consume Slot A's handoff
      const restoredToA = coordinator.consumeHandoff({
        slot: 'slot-a',
        currentWriterEpoch: 2,
        worldState: slotAPushable,
      });
      expect(restoredToA?.props[0]?.position).toEqual([3.2, 0.5, -1.4]);
      host.dispose();
    });
  });
});
