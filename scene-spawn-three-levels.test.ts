import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { vec3 } from '@forgeax/engine/math';
import {
  CharacterController, Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue,
} from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { scenePlugin, Transform } from '@forgeax/engine/scene';
import { createPrairieLevelHost, startGameModules } from './game.ts';
import type { WorldOp } from './src/contracts/command.ts';
import { ChunkPatchService } from './src/contracts/services/chunk-patch.ts';
import { LevelService, type LevelCatalogEntry } from './src/contracts/services/levels.ts';
import { PlayerSpawnService, type PlayerSpawnProbe } from './src/contracts/services/player-spawn.ts';
import { StoredStructureService } from './src/contracts/services/stored-structures.ts';
import { StoreService } from './src/contracts/services/world.ts';
import type { Vec3 } from './src/contracts/world.ts';
import { initialWorldState, planWorldCommand, validateWorldState } from './world-state.mjs';

const cellMeters = 0.25;
const chunkEdgeCells = 32;
const startOffsetY = 0.54;
const prairieStart: Vec3 = [0.125, 0.54, 6.5];
const playerCapsule = { radiusMeters: 0.23, halfSegmentMeters: 0.26 } as const;

const dummyCaptureSource = {
  async sample() {
    throw new Error('Unused in headless unit test');
  },
};

function installBrowserStorageShim() {
  const tables = new Map<string, Map<string, unknown>>([
    ['worlds', new Map()],
    ['requests', new Map()],
    ['heads', new Map()],
    ['log', new Map()],
    ['checkpoints', new Map()],
    ['episodes', new Map()],
  ]);
  const heldLocks = new Set<string>();

  function asyncReq<T>(fn: () => T) {
    const req: { result?: T; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
    queueMicrotask(() => {
      try {
        req.result = fn();
        req.onsuccess?.();
      } catch (err) {
        req.error = err;
        req.onerror?.();
      }
    });
    return req;
  }

  const fakeIdb = {
    open(_name: string, version = 2) {
      const req: {
        result?: unknown;
        error?: unknown;
        onupgradeneeded?: () => void;
        onsuccess?: () => void;
        onerror?: () => void;
        onblocked?: () => void;
      } = {};
      const db = {
        version,
        objectStoreNames: { contains: (s: string) => tables.has(s) },
        createObjectStore(s: string) {
          if (!tables.has(s)) tables.set(s, new Map());
        },
        transaction(storeNames: string | string[]) {
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          for (const n of names) if (!tables.has(n)) tables.set(n, new Map());
          let aborted = false;
          const tx = {
            error: null as unknown,
            oncomplete: undefined as (() => void) | undefined,
            onabort: undefined as (() => void) | undefined,
            onerror: undefined as (() => void) | undefined,
            abort() {
              aborted = true;
              queueMicrotask(() => tx.onabort?.());
            },
            objectStore(name: string) {
              const tbl = tables.get(name)!;
              const encodeKey = (k: unknown) => JSON.stringify(k);
              return {
                get: (k: unknown) => asyncReq(() => structuredClone(tbl.get(encodeKey(k)))),
                getKey: (k: unknown) => asyncReq(() => (tbl.has(encodeKey(k)) ? k : undefined)),
                count: () => asyncReq(() => tbl.size),
                getAll: () => asyncReq(() => [...tbl.values()].map((v) => structuredClone(v))),
                getAllKeys: () => asyncReq(() => [...tbl.keys()].map((k) => JSON.parse(k))),
                put: (v: unknown, k: unknown) => asyncReq(() => {
                  tbl.set(encodeKey(k), structuredClone(v));
                  return k;
                }),
                add: (v: unknown, k: unknown) => asyncReq(() => {
                  const ek = encodeKey(k);
                  if (tbl.has(ek)) throw new DOMException('Key exists', 'ConstraintError');
                  tbl.set(ek, structuredClone(v));
                  return k;
                }),
                delete: (k: unknown) => asyncReq(() => {
                  tbl.delete(encodeKey(k));
                }),
              };
            },
          };
          setTimeout(() => {
            if (!aborted) tx.oncomplete?.();
          }, 0);
          return tx;
        },
        close() {},
      };
      queueMicrotask(() => {
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  const fakeLocks = {
    async request(name: string, _opts: unknown, cb: (lock: object | null) => Promise<unknown>) {
      if (heldLocks.has(name)) return cb(null);
      heldLocks.add(name);
      try {
        return await cb({ name });
      } finally {
        heldLocks.delete(name);
      }
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: fakeIdb });
  Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: { bound: (lower: unknown, upper: unknown) => ({ lower, upper }) } });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { ...(globalThis.navigator ?? {}), locks: fakeLocks },
  });
}

function splitFillBoxesIntoChunkRegions(ops: readonly WorldOp[]) {
  const byChunk = new Map<string, { origin: Vec3; regions: number[] }>();
  for (const op of ops) {
    if (op.type !== 'fillBox' || op.materialId === null) continue;
    const { min, max } = op.aabb;
    const cx0 = Math.floor(min[0] / chunkEdgeCells);
    const cy0 = Math.floor(min[1] / chunkEdgeCells);
    const cz0 = Math.floor(min[2] / chunkEdgeCells);
    const cx1 = Math.floor((max[0] - 1) / chunkEdgeCells);
    const cy1 = Math.floor((max[1] - 1) / chunkEdgeCells);
    const cz1 = Math.floor((max[2] - 1) / chunkEdgeCells);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const lx0 = Math.max(0, min[0] - cx * chunkEdgeCells);
          const ly0 = Math.max(0, min[1] - cy * chunkEdgeCells);
          const lz0 = Math.max(0, min[2] - cz * chunkEdgeCells);
          const lx1 = Math.min(chunkEdgeCells, max[0] - cx * chunkEdgeCells);
          const ly1 = Math.min(chunkEdgeCells, max[1] - cy * chunkEdgeCells);
          const lz1 = Math.min(chunkEdgeCells, max[2] - cz * chunkEdgeCells);
          if (lx1 <= lx0 || ly1 <= ly0 || lz1 <= lz0) continue;
          const key = `${cx},${cy},${cz}`;
          let entry = byChunk.get(key);
          if (!entry) {
            entry = {
              origin: [cx * chunkEdgeCells * cellMeters, cy * chunkEdgeCells * cellMeters, cz * chunkEdgeCells * cellMeters],
              regions: [],
            };
            byChunk.set(key, entry);
          }
          entry.regions.push(lx0, ly0, lz0, lx1, ly1, lz1);
        }
      }
    }
  }
  return [...byChunk.values()];
}

async function verifyLevelSpawnInRapier(
  spawnService: PlayerSpawnService,
  options: {
    readonly hasLevelBase: boolean;
    readonly spawn?: LevelCatalogEntry['spawn'];
    readonly ops: readonly WorldOp[];
  },
) {
  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const release = registerPhysicsSystems(world);

  try {
    const groundTop = options.hasLevelBase ? -0.75 : 0;
    world.spawn(
      { component: Transform, data: { pos: [0, groundTop - 0.125, 0] } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
      { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [64, 0.125, 64] } },
    ).unwrap();

    const originMeters: Vec3 = options.spawn
      ? [options.spawn.origin[0], options.spawn.origin[1] + startOffsetY, options.spawn.origin[2]]
      : prairieStart;

    const player = world.spawn(
      { component: Transform, data: { pos: [...originMeters] } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
      { component: Collider, data: {
        shape: ColliderShapeValue.capsule,
        radius: playerCapsule.radiusMeters,
        halfHeight: playerCapsule.halfSegmentMeters,
      } },
      { component: CharacterController, data: {} },
    ).unwrap();

    const chunks = splitFillBoxesIntoChunkRegions(options.ops);
    const bodies = chunks.map(({ origin }) => world.spawn(
      { component: Transform, data: { pos: [...origin] } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
    ).unwrap());
    world.update(1 / 60).unwrap();

    if (bodies.length > 0) {
      const candidates = physics.prepareDerivedShapeCandidates(bodies.map((entity, index) => ({
        entity,
        revision: 1,
        sourceKey: `level-spawn-test:${index}`,
        worldIdentity: world,
        bodyType: 'static',
        shapes: [{
          id: 'voxels',
          revision: 1,
          kind: 'voxels',
          voxelSize: [cellMeters, cellMeters, cellMeters],
          regions: Int32Array.from(chunks[index]!.regions),
        }],
      }))).unwrap();
      physics.admitDerivedShapeCandidates(candidates).unwrap();
      world.update(1 / 60).unwrap();
    }

    const excludeEntities = [player];
    const probe: PlayerSpawnProbe = {
      sweepCapsule({ centerMeters, motionMeters, capsule }) {
        const query = physics.sweepShape({
          origin: centerMeters,
          motion: motionMeters,
          maxHits: 16,
          shape: { kind: 'capsule', radius: capsule.radiusMeters, halfHeight: capsule.halfSegmentMeters },
          excludeEntities,
          includeSensors: false,
        });
        if (!query.ok) {
          const incompleteOverlap = query.error.code === 'physics-query-failed' &&
            query.error.detail.reason === 'native overlap lacks target contact evidence';
          if (incompleteOverlap) return { ok: true, truncated: true, hits: [] };
          return { ok: false };
        }
        return {
          ok: true,
          truncated: query.value.truncated,
          hits: query.value.hits.map((hit) => ({ fraction: hit.fraction, upNormal: hit.normal[1] })),
        };
      },
    };

    const result = spawnService.choose({ originMeters, capsule: playerCapsule }, probe);
    if (!result.ok) {
      return { result, afterWalk: null as null | { pos: Vec3; grounded: boolean } };
    }

    physics.synchronizeCharacter(player, { position: vec3.create(...result.centerMeters), grounded: true });
    const yaw = (options.spawn?.yawQuarter ?? 0) * (Math.PI / 2);
    const stepSpeed = 0.051;
    const dx = -Math.sin(yaw) * stepSpeed;
    const dz = -Math.cos(yaw) * stepSpeed;
    for (let step = 0; step < 30; step++) {
      physics.moveAndSlide(player, vec3.create(dx, -0.4 / 60, dz));
      world.update(1 / 60).unwrap();
    }
    const pos = world.get(player, Transform).unwrap().pos;
    const grounded = world.get(player, CharacterController).unwrap().grounded;
    return {
      result,
      afterWalk: { pos: [pos[0], pos[1], pos[2]] as Vec3, grounded },
    };
  } finally {
    release();
    physics.dispose();
  }
}

test('three formal scenes land on real Rapier voxel support, walk along intended routes, preserve controls, and reject unsupported spawns', async () => {
  installBrowserStorageShim();
  const runtime = await startGameModules(dummyCaptureSource, () => {});
  try {
    const levels = runtime.read(LevelService);
    const spawns = runtime.read(PlayerSpawnService);
    const stores = runtime.read(StoreService);
    const structures = runtime.read(StoredStructureService);
    const defaults = { slot: 'prairie', initialState: initialWorldState(), validateState: validateWorldState };
    const initialStore = await stores.openWorld(defaults);
    const head = await stores.head('prairie');
    await initialStore.close();
    assert.ok(head);
    const levelHost = createPrairieLevelHost(levels, stores, structures, defaults, head, ChunkPatchService.id)!;
    assert.ok(levelHost);

    // 1. Combat Arena: A/B slots, exact West floor landing, +X movement toward midfield
    for (const slotId of ['A', 'B'] as const) {
      const prepared = await levelHost.prepare({ id: 'combat-arena', revision: 1, slotId });
      try {
        const levelBase = prepared.state.levelBase;
        assert.ok(levelBase);
        assert.deepEqual(levelBase.spawn, { origin: [-26, 0, 0.5], yawQuarter: 3 });
        const check = await verifyLevelSpawnInRapier(spawns, {
          hasLevelBase: true,
          spawn: levelBase.spawn,
          ops: levelBase.ops,
        });
        assert.deepEqual(check.result, { ok: true, centerMeters: [-26, 0.54, 0.5], relocated: false });
        assert.ok(check.afterWalk?.grounded, `combat-arena ${slotId} should stay grounded while walking east`);
        assert.ok(check.afterWalk.pos[0] > -26 + 1.0, `combat-arena ${slotId} should advance +X toward midfield`);
        assert.ok(Math.abs(check.afterWalk.pos[1] - 0.49) < 0.08);
      } finally {
        await prepared.store.close();
        levelHost.session.cancel(prepared.candidate);
      }
    }

    // 2. Robocraft Proving Ground: A/B slots, exact floor landing, -Z movement toward vehicle at [0, 1.2, 4]
    for (const slotId of ['A', 'B'] as const) {
      const prepared = await levelHost.prepare({ id: 'robocraft-proving-ground', revision: 1, slotId });
      try {
        const levelBase = prepared.state.levelBase;
        assert.ok(levelBase);
        assert.deepEqual(levelBase.spawn, { origin: [0.5, 0, 12], yawQuarter: 0 });
        const check = await verifyLevelSpawnInRapier(spawns, {
          hasLevelBase: true,
          spawn: levelBase.spawn,
          ops: levelBase.ops,
        });
        assert.deepEqual(check.result, { ok: true, centerMeters: [0.5, 0.54, 12], relocated: false });
        assert.ok(check.afterWalk?.grounded, `robocraft ${slotId} should stay grounded while walking toward vehicle`);
        assert.ok(check.afterWalk.pos[2] < 12 - 1.0, `robocraft ${slotId} should advance -Z toward vehicle`);
        assert.ok(Math.abs(check.afterWalk.pos[1] - 0.49) < 0.08);
      } finally {
        await prepared.store.close();
        levelHost.session.cancel(prepared.candidate);
      }
    }

    // 3. Flood Town: A/B slots, exact plaza landing, -Z movement along open street
    for (const slotId of ['A', 'B'] as const) {
      const prepared = await levelHost.prepare({ id: 'flood-town', revision: 1, slotId });
      try {
        const levelBase = prepared.state.levelBase;
        assert.ok(levelBase);
        assert.deepEqual(levelBase.spawn, { origin: [-5, 0, -7.5], yawQuarter: 0 });
        const check = await verifyLevelSpawnInRapier(spawns, {
          hasLevelBase: true,
          spawn: levelBase.spawn,
          ops: levelBase.ops,
        });
        assert.deepEqual(check.result, { ok: true, centerMeters: [-5, 0.54, -7.5], relocated: false });
        assert.ok(check.afterWalk?.grounded, `flood-town ${slotId} should stay grounded while walking along street`);
        assert.ok(check.afterWalk.pos[2] < -7.5 - 1.0, `flood-town ${slotId} should advance -Z along open plaza`);
        assert.ok(Math.abs(check.afterWalk.pos[1] - 0.49) < 0.08);
      } finally {
        await prepared.store.close();
        levelHost.session.cancel(prepared.candidate);
      }
    }

    // 4. Controls preserved: Prairie and Gravel Court
    const prairieCheck = await verifyLevelSpawnInRapier(spawns, {
      hasLevelBase: false,
      ops: [],
    });
    assert.deepEqual(prairieCheck.result, { ok: true, centerMeters: prairieStart, relocated: false });
    assert.equal(prairieCheck.afterWalk?.grounded, true);

    const yardPrepared = await levelHost.prepare({ id: 'gravel-court', revision: 1, slotId: 'A' });
    try {
      const yardBase = yardPrepared.state.levelBase!;
      const yardCheck = await verifyLevelSpawnInRapier(spawns, {
        hasLevelBase: true,
        spawn: yardBase.spawn,
        ops: yardBase.ops,
      });
      assert.equal(yardCheck.result.ok, true);
      assert.equal(yardCheck.afterWalk?.grounded, true);
    } finally {
      await yardPrepared.store.close();
      levelHost.session.cancel(yardPrepared.candidate);
    }

    // 5. Safe rejection preserved when there is no supporting surface within drop range
    const emptyFloorRejection = await verifyLevelSpawnInRapier(spawns, {
      hasLevelBase: true,
      spawn: { origin: [0, 0, 0], yawQuarter: 0 },
      ops: [],
    });
    assert.deepEqual(emptyFloorRejection.result, { ok: false, code: 'SPAWN_NO_SAFE_POSITION' });

    const elevatedRejection = await verifyLevelSpawnInRapier(spawns, {
      hasLevelBase: true,
      spawn: { origin: [-5, 2, -7.5], yawQuarter: 0 },
      ops: [{ type: 'fillBox', aabb: { min: [-96, -4, -96], max: [96, 0, 96] }, materialId: 'stone' }],
    });
    assert.deepEqual(elevatedRejection.result, { ok: false, code: 'SPAWN_NO_SAFE_POSITION' });

    // 6. Legacy save preservation: existing committed state in a level slot is retained on reopen
    const firstOpen = await levelHost.prepare({ id: 'combat-arena', revision: 1, slotId: 'A' });
    const plan = planWorldCommand(firstOpen.state, { type: 'build' }, {
      anchor: { x: -18, z: 0 },
      player: { x: -26, y: 0.54, z: 0.5 },
      houseGeometry: { width: 5, depth: 5.5, floorHeight: 2.25, maxFloors: 2 },
    });
    assert.equal(plan.ok, true);
    const committed = await firstOpen.store.commit({
      requestId: 'legacy-save-check',
      fingerprint: 'legacy-save-check',
      expectedRevision: firstOpen.state.revision,
      nextState: plan.nextState,
      receipt: plan.receipt,
      admittedTick: 1,
    });
    assert.equal(committed.ok, true);
    await firstOpen.store.close();
    levelHost.session.cancel(firstOpen.candidate);

    const reopened = await levelHost.prepare({ id: 'combat-arena', revision: 1, slotId: 'A' });
    try {
      assert.equal(reopened.state.revision, 1);
      assert.equal(reopened.state.houses.length, 1);
      assert.deepEqual(reopened.state.levelBase?.spawn, { origin: [-26, 0, 0.5], yawQuarter: 3 });
    } finally {
      await reopened.store.close();
      levelHost.session.cancel(reopened.candidate);
    }
  } finally {
    runtime.dispose();
  }
});
