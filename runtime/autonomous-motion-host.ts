import type {
  AutonomousMotionIntent,
  AutonomousMotionRecord,
  AutonomousMotionService,
  BirdWingPartId,
  PonyLegPartId,
} from '../src/contracts/autonomous-motion.ts';
import type { StoredStructure, StoredStructureFill } from '../src/contracts/services/world.ts';
import type { Aabb, Vec3 } from '../src/contracts/world.ts';
import {
  birdWingQuaternion,
  composeYawRollQuaternion,
  ponyLegQuaternion,
  splitBirdRig,
  splitPonyRig,
} from './autonomous-motion-rig.ts';

const cellMeters = 0.25;
const storedStructureIdPattern = /^structure-[1-9][0-9]*$/;

export type StoredStructureId = StoredStructure['id'];

/** Strictly validates a runtime string before narrowing it to `structure-${number}`. */
export function isStoredStructureId(value: string): value is StoredStructureId {
  return storedStructureIdPattern.test(value);
}

export interface AutonomousMotionStructure extends StoredStructure {
  readonly motionIntent?: AutonomousMotionIntent;
}

export interface AutonomousMotionSceneAdapter {
  readonly service: AutonomousMotionService;
  readonly worldBoundsMeters: Aabb;
  sampleGroundHeight(xMeters: number, zMeters: number): number | null;
  sweepCuboid(
    origin: Vec3,
    motion: Vec3,
    halfExtents: Vec3,
    excludeBody: number,
    kind?: 'ground-gait' | 'low-flight',
  ): { readonly ok: boolean; readonly blocked: boolean };
  hasBody(body: number): boolean;
  readBodyPos(body: number): Vec3 | null;
  spawnBody(ops: readonly StoredStructureFill[], centerMeters: Vec3, halfExtents: Vec3, id: StoredStructureId, semantic: string): {
    readonly body: number;
    readonly meshHandle: number;
  };
  spawnPart(parentBody: number, ops: readonly StoredStructureFill[], pivotMeters: Vec3, localOffset: Vec3, id: StoredStructureId, partId: string, semantic: string): {
    readonly entity: number;
    readonly meshHandle: number;
  };
  setTransform(entity: number, pos: readonly [number, number, number], quat: readonly [number, number, number, number]): void;
  setLocalQuat(entity: number, quat: readonly [number, number, number, number]): void;
  despawnEntity(entity: number, meshHandle: number): void;
}

interface MountedPart {
  readonly partId: string;
  readonly entity: number;
  readonly meshHandle: number;
  readonly axis: Vec3;
  readonly scratchQuat: [number, number, number, number];
}

interface MountedActor {
  readonly id: StoredStructureId;
  name: string;
  readonly kind: 'ground-gait' | 'low-flight';
  readonly intent: Exclude<AutonomousMotionIntent, { kind: 'static' }>;
  readonly originMeters: Vec3;
  readonly halfExtentsMeters: Vec3;
  readonly body: number;
  readonly meshHandle: number;
  readonly opsKey: string;
  readonly intentKey: string;
  readonly yawQuarter: 0 | 1 | 2 | 3;
  readonly parts: readonly MountedPart[];
  readonly scratchPos: [number, number, number];
  readonly scratchQuat: [number, number, number, number];
}

export interface AutonomousMotionObservation {
  readonly id: StoredStructureId;
  readonly name: string;
  readonly kind: 'ground-gait' | 'low-flight';
  readonly state: AutonomousMotionRecord['state'];
  readonly phaseTick: number;
  readonly hasNativeBody: boolean;
  readonly renderPos: Vec3;
  readonly nativePos: Vec3 | null;
  readonly headingRadians: number;
  readonly partCount: number;
}

function boundsForOps(ops: readonly StoredStructureFill[]): Aabb {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const op of ops) {
    minX = Math.min(minX, op.aabb.min[0] * cellMeters);
    minY = Math.min(minY, op.aabb.min[1] * cellMeters);
    minZ = Math.min(minZ, op.aabb.min[2] * cellMeters);
    maxX = Math.max(maxX, op.aabb.max[0] * cellMeters);
    maxY = Math.max(maxY, op.aabb.max[1] * cellMeters);
    maxZ = Math.max(maxZ, op.aabb.max[2] * cellMeters);
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/**
 * Minimal normal-entry runtime bridge for scene.mjs.
 * Mounts native kinematic colliders + articulated ChildOf limbs/wings, and binds to the single
 * kernel `motion.fixed-step` clock without touching P0-PUSH pushable bodies or existing aircraft.
 */
export function createAutonomousMotionHost(
  adapter: AutonomousMotionSceneAdapter,
  options: { readonly autoBind?: boolean } = {},
) {
  const mounted = new Map<StoredStructureId, MountedActor>();
  let ownerToken = 0;
  let disposed = false;

  function applyActorVisuals(record: Readonly<AutonomousMotionRecord>): void {
    if (!isStoredStructureId(record.structureId)) return;
    const rec = mounted.get(record.structureId);
    if (!rec || !adapter.hasBody(rec.body)) return;
    rec.scratchPos[0] = record.positionMeters[0];
    rec.scratchPos[1] = record.positionMeters[1] + record.bobOffsetMeters;
    rec.scratchPos[2] = record.positionMeters[2];
    const yaw = record.headingRadians - rec.yawQuarter * (Math.PI * 0.5);
    composeYawRollQuaternion(yaw, record.rollRadians, rec.scratchQuat);
    adapter.setTransform(rec.body, rec.scratchPos, rec.scratchQuat);

    const active = record.state === 'moving' || record.state === 'turning';
    if (record.intent.kind === 'ground-gait') {
      for (let i = 0; i < rec.parts.length; i++) {
        const part = rec.parts[i]!;
        ponyLegQuaternion(
          part.axis,
          part.partId as PonyLegPartId,
          record.phaseTick,
          record.intent.stridePeriodTicks,
          record.intent.gaitStyle,
          active,
          part.scratchQuat,
        );
        adapter.setLocalQuat(part.entity, part.scratchQuat);
      }
    } else if (record.intent.kind === 'low-flight') {
      for (let i = 0; i < rec.parts.length; i++) {
        const part = rec.parts[i]!;
        birdWingQuaternion(
          part.axis,
          part.partId as BirdWingPartId,
          record.phaseTick,
          record.intent.flapPeriodTicks,
          active,
          part.scratchQuat,
        );
        adapter.setLocalQuat(part.entity, part.scratchQuat);
      }
    }
  }

  function unmountLocal(id: StoredStructureId, removeFromService: boolean): void {
    const rec = mounted.get(id);
    if (!rec) return;
    for (const part of rec.parts) adapter.despawnEntity(part.entity, part.meshHandle);
    adapter.despawnEntity(rec.body, rec.meshHandle);
    mounted.delete(id);
    if (removeFromService && ownerToken > 0) adapter.service.removeActor(id);
  }

  const hostBinding = {
    worldBoundsMeters: adapter.worldBoundsMeters,
    sampleGroundHeight: (x: number, z: number) => adapter.sampleGroundHeight(x, z),
    sweepAabb(origin: Vec3, motion: Vec3, halfExtents: Vec3, excludeStructureId: string) {
      if (!isStoredStructureId(excludeStructureId)) return { ok: true, blocked: false };
      const rec = mounted.get(excludeStructureId);
      if (!rec || !adapter.hasBody(rec.body)) return { ok: true, blocked: false };
      return adapter.sweepCuboid(origin, motion, halfExtents, rec.body, rec.kind);
    },
    onActorStepped(record: Readonly<AutonomousMotionRecord>) {
      applyActorVisuals(record);
    },
  };

  function activate(): number {
    if (disposed) return 0;
    ownerToken = adapter.service.bindHost(hostBinding);
    for (const rec of mounted.values()) {
      const existing = adapter.service.readActor(rec.id);
      if (existing) {
        applyActorVisuals(existing);
      } else {
        const upserted = adapter.service.upsertActor({
          structureId: rec.id,
          intent: rec.intent,
          originMeters: rec.originMeters,
          halfExtentsMeters: rec.halfExtentsMeters,
          yawQuarter: rec.yawQuarter,
        });
        if (upserted.ok) applyActorVisuals(upserted.record);
      }
    }
    return ownerToken;
  }

  if (options.autoBind !== false) {
    ownerToken = adapter.service.bindHost(hostBinding);
  }

  function syncStructures(structures: readonly AutonomousMotionStructure[]): boolean {
    const active = structures.filter(
      (entry): entry is AutonomousMotionStructure & { readonly motionIntent: Exclude<AutonomousMotionIntent, { kind: 'static' }> } =>
        isStoredStructureId(entry.id) && Boolean(entry.motionIntent && entry.motionIntent.kind !== 'static'),
    );
    const nextIds = new Map<StoredStructureId, AutonomousMotionStructure & { readonly motionIntent: Exclude<AutonomousMotionIntent, { kind: 'static' }> }>(
      active.map((entry) => [entry.id, entry]),
    );
    let changed = false;

    for (const [id, rec] of [...mounted.entries()]) {
      const next = nextIds.get(id);
      if (!next || JSON.stringify(next.ops) !== rec.opsKey || JSON.stringify(next.motionIntent) !== rec.intentKey) {
        unmountLocal(id, true);
        changed = true;
      }
    }

    for (const entry of active) {
      const existing = mounted.get(entry.id);
      if (existing) {
        existing.name = entry.name ?? entry.id;
        continue;
      }
      const intent = entry.motionIntent;
      const bounds = boundsForOps(entry.ops);
      const halfExtents: Vec3 = [
        Math.max(0.05, (bounds.max[0] - bounds.min[0]) * 0.5),
        Math.max(0.05, (bounds.max[1] - bounds.min[1]) * 0.5),
        Math.max(0.05, (bounds.max[2] - bounds.min[2]) * 0.5),
      ];
      const centerMeters: Vec3 = [
        (bounds.min[0] + bounds.max[0]) * 0.5,
        (bounds.min[1] + bounds.max[1]) * 0.5,
        (bounds.min[2] + bounds.max[2]) * 0.5,
      ];

      const restored = ownerToken > 0 ? adapter.service.readActor(entry.id) : null;
      const spawnCenter: Vec3 = restored
        ? [restored.positionMeters[0], restored.positionMeters[1] + restored.bobOffsetMeters, restored.positionMeters[2]]
        : centerMeters;

      const ponyRig = intent.kind === 'ground-gait' ? splitPonyRig(entry) : undefined;
      const birdRig = intent.kind === 'low-flight' ? splitBirdRig(entry) : undefined;
      const bodyOps = ponyRig?.body ?? birdRig?.body ?? entry.ops;
      const semantic = intent.kind === 'low-flight' ? 'creature/bird' : 'creature/pony';
      const spawned = adapter.spawnBody(bodyOps, spawnCenter, halfExtents, entry.id, semantic);
      const parts: MountedPart[] = [];
      const rigParts = ponyRig?.legs ?? birdRig?.wings ?? [];

      try {
        for (const spec of rigParts) {
          const localOffset: Vec3 = [
            spec.pivotMeters[0] - centerMeters[0],
            spec.pivotMeters[1] - centerMeters[1],
            spec.pivotMeters[2] - centerMeters[2],
          ];
          const child = adapter.spawnPart(spawned.body, spec.ops, spec.pivotMeters, localOffset, entry.id, spec.partId, semantic);
          parts.push({
            partId: spec.partId,
            entity: child.entity,
            meshHandle: child.meshHandle,
            axis: spec.axis,
            scratchQuat: [0, 0, 0, 1],
          });
        }
      } catch (error) {
        for (const p of parts) adapter.despawnEntity(p.entity, p.meshHandle);
        adapter.despawnEntity(spawned.body, spawned.meshHandle);
        throw error;
      }

      const yawQuarter = entry.pose?.yawQuarter ?? 0;
      mounted.set(entry.id, {
        id: entry.id,
        name: entry.name ?? entry.id,
        kind: intent.kind,
        intent,
        originMeters: centerMeters,
        halfExtentsMeters: halfExtents,
        body: spawned.body,
        meshHandle: spawned.meshHandle,
        opsKey: JSON.stringify(entry.ops),
        intentKey: JSON.stringify(intent),
        yawQuarter,
        parts,
        scratchPos: [spawnCenter[0], spawnCenter[1], spawnCenter[2]],
        scratchQuat: [0, 0, 0, 1],
      });

      if (ownerToken > 0) {
        if (restored) {
          applyActorVisuals(restored);
        } else {
          const upserted = adapter.service.upsertActor({
            structureId: entry.id,
            intent,
            originMeters: centerMeters,
            halfExtentsMeters: halfExtents,
            yawQuarter,
          });
          if (upserted.ok) applyActorVisuals(upserted.record);
        }
      }
      changed = true;
    }

    return changed;
  }

  function hasActiveActors(): boolean {
    return mounted.size > 0;
  }

  function observe(): AutonomousMotionObservation[] {
    const out: AutonomousMotionObservation[] = [];
    for (const rec of mounted.values()) {
      const state = adapter.service.readActor(rec.id);
      if (!state) continue;
      out.push({
        id: rec.id,
        name: rec.name,
        kind: rec.kind,
        state: state.state,
        phaseTick: state.phaseTick,
        hasNativeBody: adapter.hasBody(rec.body),
        renderPos: [rec.scratchPos[0], rec.scratchPos[1], rec.scratchPos[2]],
        nativePos: adapter.readBodyPos(rec.body),
        headingRadians: state.headingRadians,
        partCount: rec.parts.length,
      });
    }
    return out;
  }

  function dispose(): void {
    disposed = true;
    for (const id of [...mounted.keys()]) unmountLocal(id, false);
    if (ownerToken > 0) {
      adapter.service.unbindHost(ownerToken);
      ownerToken = 0;
    }
  }

  return { activate, syncStructures, hasActiveActors, observe, dispose };
}
