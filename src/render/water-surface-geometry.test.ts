import assert from 'node:assert/strict';
import test from 'node:test';
import type { WaterSurfaceRenderHost } from '../contracts/services/water-surface-render.ts';
import {
  waterDownhillPlusX, waterDownhillPlusZ, type WaterColumnSample,
} from '../contracts/services/water-world.ts';
import { createWaterSurfaceGrid } from './internal/water-surface-geometry.ts';
import { waterSurfaceRender } from './internal/water-surface-render.ts';

const region = { regionId: 'garden', seed: 9, originCellX: -16, originCellZ: -2, width: 17, height: 2,
  metersPerCell: 0.25, metersPerHeightUnit: 0.05 };

test('native indexed tile includes only wet tops and preserves original column height and winding', () => {
  const grid = createWaterSurfaceGrid(region);
  assert.equal(grid.tileCount, 2);
  assert.deepEqual(grid.tileOrigin(0), [-4, 0, -0.5]);
  assert.deepEqual(grid.tileOrigin(1), [0, 0, -0.5]);
  assert.equal(grid.mesh(0), null);
  assert.equal(grid.setColumn(0, true, -0.25), 0);
  assert.equal(grid.setColumn(1, true, 0.3), 0);
  assert.equal(grid.setColumn(16, true, 1), 1);
  assert.equal(grid.setColumn(16, true, 1), -1);
  const mesh = grid.mesh(0);
  assert.ok(mesh?.indices instanceof Uint16Array);
  const { position, normal } = mesh.attributes;
  assert.ok(position instanceof Float32Array && normal instanceof Float32Array);
  assert.deepEqual(Array.from(mesh.indices), [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  assert.deepEqual(Array.from(position.slice(0, 12)), [0, -0.25, 0, 0, -0.25, 0.25,
    0.25, -0.25, 0.25, 0.25, -0.25, 0]);
  assert.deepEqual(Array.from(normal.slice(0, 3)), [0, 1, 0]);
  assert.equal(position[13], Math.fround(0.3));
  assert.equal(grid.setColumn(0, false, 10), 0);
  assert.equal(grid.setColumn(1, false, 10), 0);
  assert.equal(grid.mesh(0), null);
  assert.equal(grid.mesh(1)?.indices?.length, 6);
});

test('bounded native surface rejects invalid coordinates and never rounds wet state into dry state', () => {
  assert.throws(() => createWaterSurfaceGrid({ ...region, width: 100_001 }), /surface grid/u);
  const grid = createWaterSurfaceGrid(region);
  assert.throws(() => grid.setColumn(34, true, 1), /outside/u);
  assert.throws(() => grid.setColumn(0, true, Infinity), /outside/u);
  assert.equal(grid.setColumn(0, true, 0), 0);
  assert.ok(grid.mesh(0));
  assert.equal(grid.setColumn(0, false, 0), 0);
  assert.equal(grid.mesh(0), null);
});

test('gravity waterfall drop emits a vertical curtain between wet cliff top and lower pool and clears when dry', () => {
  const grid = createWaterSurfaceGrid(region);
  // Cell 0 is on top of a 2m stone wall (floor 2.0m, surface 2.08m); cell 1 is the shallow pool below (floor 0.0m, surface 0.25m).
  assert.equal(grid.setColumn(0, true, 2.08, 2.0), 0);
  assert.equal(grid.setColumn(1, true, 0.25, 0.0), 0);
  assert.equal(grid.hasWaterfallFlow(0), true);
  const mesh = grid.mesh(0);
  assert.ok(mesh?.indices instanceof Uint16Array);
  // 2 top quads (12 indices) + 1 vertical waterfall curtain quad facing +X (6 indices) = 18 indices.
  assert.equal(mesh.indices.length, 18);
  const { position, normal } = mesh.attributes;
  assert.ok(position instanceof Float32Array && normal instanceof Float32Array);
  // Curtain quad vertices are indices 4..7 (cell 0 top is 0..3, cell 0 +X curtain is 4..7, cell 1 top is 8..11).
  assert.deepEqual(Array.from(normal.slice(12, 15)), [1, 0, 0]);
  assert.equal(position[13], Math.fround(2.08));
  assert.equal(position[16], Math.fround(0.25));

  // Animated flow phase subdivides the curtain and perturbs plunge-pool normals while keeping exact top/bottom heights.
  const flowA = grid.mesh(0, 0.8);
  const flowB = grid.mesh(0, 2.2);
  assert.ok(flowA && flowB);
  const posA = flowA.attributes.position as Float32Array;
  const posB = flowB.attributes.position as Float32Array;
  const normA = flowA.attributes.normal as Float32Array;
  const normB = flowB.attributes.normal as Float32Array;
  assert.ok(flowA.indices!.length > 18, 'animated waterfall curtain subdivides into flowing vertical bands');
  assert.notDeepEqual(Array.from(posA), Array.from(posB), 'steady-state waterfall geometry advances with flow phase');
  assert.notDeepEqual(Array.from(normA), Array.from(normB), 'steady-state waterfall & plunge-pool normals advance with flow phase');

  // Stopping the source dries cell 0 -> waterfall curtain disappears and plunge-pool flow decays to calm idle.
  assert.equal(grid.setColumn(0, false, 2.0, 2.0), 0);
  assert.equal(grid.hasWaterfallFlow(0), false);
  const afterStop = grid.mesh(0, 2.2);
  assert.equal(afterStop?.indices?.length, 6);
  assert.deepEqual(Array.from((afterStop!.attributes.normal as Float32Array).slice(0, 3)), [0, 1, 0]);
});

function createRecordingRenderHost(options?: { onPreparePipelines?: () => void | Promise<void>; deferredPublish?: boolean }) {
  const ok = <T>(value: T) => ({ ok: true as const, value, unwrap: () => value });
  const err = (message: string) => ({
    ok: false as const,
    error: new Error(message),
    unwrap(): never { throw new Error(message); },
  });
  let nextEntity = 1;
  let nextAsset = 1;
  let nextCandidate = 1;
  let currentTick = 0;
  const entities = new Map<number, { pos: readonly number[] }>();
  const assetData = new Map<number, unknown>();
  const uploadedByEntity = new Map<number, { meshHandle: number; revision: number }>();
  const uploadHistory: Array<{ entity: number; meshHandle: number; revision: number }> = [];
  const acceptedFixedSteps: number[] = [];
  const receipts = new Map<string, { candidateId: string; revision: number }>();
  const pendingDraw = new Map<string, { candidateId: string; entity: number; meshHandle: number; revision: number }>();
  const cancelledCandidates: string[] = [];
  const retiredCandidates: string[] = [];
  const retiredSuperseded: Array<{ prior: string; next: string }> = [];

  const host: WaterSurfaceRenderHost = {
    world: {
      spawn(...components: Array<{ data?: { pos?: readonly number[] } }>) {
        const id = nextEntity++;
        const pos = components[0]?.data?.pos ?? [0, 0, 0];
        entities.set(id, { pos });
        return ok(id);
      },
      despawn(id: number) {
        entities.delete(id);
        return ok(undefined);
      },
      set() { return ok(undefined); },
      getResource() { return { tick: currentTick }; },
    } as unknown as WaterSurfaceRenderHost['world'],
    assets: {
      create(data: unknown) {
        const handle = nextAsset++;
        assetData.set(handle, data);
        return ok(handle);
      },
      release(handle: number) {
        assetData.delete(handle);
        return ok(undefined);
      },
    } as unknown as WaterSurfaceRenderHost['assets'],
    renderer: {
      prepareDynamicGeometryCandidates(requests: ReadonlyArray<{ entity: number; meshHandle: number; revision: number }>) {
        return ok(requests.map(req => ({
          candidateId: `cand-${nextCandidate++}`,
          entity: req.entity,
          meshHandle: req.meshHandle,
          revision: req.revision,
        })));
      },
      async prepareDynamicGeometryPipelines() {
        await options?.onPreparePipelines?.();
        return ok(undefined);
      },
      acceptDynamicGeometryCandidates(
        candidates: ReadonlyArray<{ candidateId: string; entity: number; meshHandle: number; revision: number }>,
        ordering?: { fixedStep?: number },
      ) {
        if (!ordering || ordering.fixedStep !== currentTick) {
          return err(`Stale dynamic geometry acceptance fixedStep=${String(ordering?.fixedStep)} expected current tick=${currentTick}`);
        }
        acceptedFixedSteps.push(ordering.fixedStep);
        for (const cand of candidates) {
          uploadHistory.push({ entity: cand.entity, meshHandle: cand.meshHandle, revision: cand.revision });
          if (options?.deferredPublish) {
            pendingDraw.set(cand.candidateId, cand);
          } else {
            receipts.set(cand.candidateId, { candidateId: cand.candidateId, revision: cand.revision });
            uploadedByEntity.set(cand.entity, { meshHandle: cand.meshHandle, revision: cand.revision });
          }
        }
        return ok(candidates);
      },
      cancelDynamicGeometry(candidate: { candidateId: string }) {
        cancelledCandidates.push(candidate.candidateId);
        pendingDraw.delete(candidate.candidateId);
        return ok(undefined);
      },
      retireDynamicGeometry(candidate: { candidateId: string }) {
        retiredCandidates.push(candidate.candidateId);
        receipts.delete(candidate.candidateId);
        return ok(undefined);
      },
      retireSupersededDynamicGeometry(prior: { candidateId: string }, next: { candidateId: string }) {
        retiredSuperseded.push({ prior: prior.candidateId, next: next.candidateId });
        receipts.delete(prior.candidateId);
        return ok(undefined);
      },
      dynamicGeometryReceipt(candidate: { candidateId: string }) {
        return receipts.get(candidate.candidateId) ?? null;
      },
    } as unknown as WaterSurfaceRenderHost['renderer'],
  };

  return {
    host,
    setTick(tick: number) { currentTick = tick; },
    getTick() { return currentTick; },
    uploadHistory,
    acceptedFixedSteps,
    cancelledCandidates,
    retiredCandidates,
    retiredSuperseded,
    liveEntityCount() { return entities.size; },
    liveAssetCount() { return assetData.size; },
    publishPendingDraw(filterEntity?: number) {
      let publishedCount = 0;
      for (const [id, cand] of pendingDraw) {
        if (filterEntity !== undefined && cand.entity !== filterEntity) continue;
        receipts.set(id, { candidateId: cand.candidateId, revision: cand.revision });
        uploadedByEntity.set(cand.entity, { meshHandle: cand.meshHandle, revision: cand.revision });
        pendingDraw.delete(id);
        publishedCount++;
      }
      return publishedCount;
    },
    meshForEntity(entity: number) {
      const latest = uploadedByEntity.get(entity);
      return latest ? assetData.get(latest.meshHandle) as { attributes: { position: Float32Array; normal: Float32Array }; indices: Uint16Array } : undefined;
    },
    entityPos(entity: number) { return entities.get(entity)?.pos; },
  };
}

function readPlusXCurtainMinBottomY(mesh: { attributes: { position: Float32Array; normal: Float32Array } }): number {
  const { position, normal } = mesh.attributes;
  let minY = Infinity;
  for (let i = 0; i < position.length; i += 3) {
    // +X vertical waterfall curtain vertices (facing x=16 across the 16-cell tile edge) have nx > 0.5.
    if (normal[i]! > 0.5) {
      if (position[i + 1]! < minY) minY = position[i + 1]!;
    }
  }
  return minY;
}

test('cross-tile lower water rise refreshes adjacent high-side tile curtain bottom from 0.25 to 0.75 and decays cleanly on stop', async () => {
  const crossRegion = { regionId: 'cross-tile', seed: 1, originCellX: 0, originCellZ: 0, width: 17, height: 1,
    metersPerCell: 0.25, metersPerHeightUnit: 0.05 };
  const state = [
    // x=15 (tile 0, high cliff side): floor 2.0m, surface 2.25m
    { cell: 15, wet: true, floorMeters: 2.0, surfaceMeters: 2.25 },
    // x=16 (tile 1, lower pool side across 16-cell tile boundary): floor 0.25m, surface starts at 0.25m
    { cell: 16, wet: true, floorMeters: 0.25, surfaceMeters: 0.25 },
  ];
  let dirtyQueue: number[] = [15, 16];
  const field = {
    sampleColumn(cellX: number, cellZ: number, target: WaterColumnSample): boolean {
      if (cellZ !== 0 || cellX < 0 || cellX >= 17) return false;
      const entry = state.find(item => item.cell === cellX);
      target.simTick = 1;
      target.worldRevision = 1;
      target.blocked = false;
      target.wet = entry?.wet ?? false;
      target.floorMeters = entry?.floorMeters ?? 0;
      target.surfaceMeters = entry?.surfaceMeters ?? 0;
      target.depthMeters = target.wet ? Math.max(0, target.surfaceMeters - target.floorMeters) : 0;
      target.depthUnits = Math.round(target.depthMeters / 0.05);
      target.firstWetTick = target.wet ? 1 : -1;
      return true;
    },
    takeChangedColumns(target: Uint32Array): number {
      const count = Math.min(dirtyQueue.length, target.length);
      for (let i = 0; i < count; i++) target[i] = dirtyQueue[i]!;
      dirtyQueue = dirtyQueue.slice(count);
      return count;
    },
  };

  const recorder = createRecordingRenderHost();
  const session = waterSurfaceRender.bind(recorder.host, crossRegion, field);
  try {
    // 1. Initial upload publishes both tile 0 (high side) and tile 1 (low side); high-side curtain bottom is 0.25.
    const initialUpdate = await session.refresh();
    assert.equal(initialUpdate.status, 'updated');
    const tile0Binding = session.bindings().find(b => b.instanceId === 'water/cross-tile/0,0');
    const tile1Binding = session.bindings().find(b => b.instanceId === 'water/cross-tile/1,0');
    assert.ok(tile0Binding && tile1Binding);
    const initialHighMesh = recorder.meshForEntity(tile0Binding.entity)!;
    assert.equal(readPlusXCurtainMinBottomY(initialHighMesh), Math.fround(0.25));

    // 2. Only x=16 (tile 1) rises from 0.25 to 0.75; x=15 (tile 0) stays at floor 2.0 / surface 2.25.
    const uploadsBeforeLowerRise = recorder.uploadHistory.length;
    state[1]!.surfaceMeters = 0.75;
    dirtyQueue = [16];
    const riseUpdate = await session.refresh();
    assert.equal(riseUpdate.status, 'updated');
    const uploadedAfterLowerRise = recorder.uploadHistory.slice(uploadsBeforeLowerRise).map(entry => entry.entity);
    assert.ok(uploadedAfterLowerRise.includes(tile1Binding.entity), 'low-side tile 1 must upload');
    assert.ok(uploadedAfterLowerRise.includes(tile0Binding.entity), 'high-side tile 0 must ALSO upload across tile edge');
    const updatedHighMesh = recorder.meshForEntity(tile0Binding.entity)!;
    assert.equal(readPlusXCurtainMinBottomY(updatedHighMesh), Math.fround(0.75), 'published high-side curtain bottom must update from 0.25 to 0.75');

    // 3. Steady state with advancing fixed ticks still refreshes active waterfall flow.
    recorder.setTick(4);
    const flowTick4 = await session.refresh();
    assert.equal(flowTick4.status, 'updated');
    const meshAtTick4 = Array.from(recorder.meshForEntity(tile0Binding.entity)!.attributes.normal);
    recorder.setTick(8);
    const flowTick8 = await session.refresh();
    assert.equal(flowTick8.status, 'updated');
    const meshAtTick8 = Array.from(recorder.meshForEntity(tile0Binding.entity)!.attributes.normal);
    assert.notDeepEqual(meshAtTick4, meshAtTick8, 'active waterfall refreshes curtain flow normals at steady state');
    assert.equal(readPlusXCurtainMinBottomY(recorder.meshForEntity(tile0Binding.entity)!), Math.fround(0.75));

    // 4. Stopping the waterfall dries x=15 -> curtain clears and steady-state pool settles to idle (0 extra uploads).
    state[0]!.wet = false;
    dirtyQueue = [15];
    recorder.setTick(12);
    const stopUpdate = await session.refresh();
    assert.equal(stopUpdate.status, 'updated');
    assert.equal(session.bindings().some(b => b.instanceId === 'water/cross-tile/0,0'), false);
    recorder.setTick(20);
    const idleUpdate = await session.refresh();
    assert.equal(idleUpdate.status, 'idle', 'stopped residual pool must stop flow-refreshing and return idle');
  } finally {
    session.dispose();
  }
});

test('pure water animation advances geometry and normals with zero dirty columns and zero camera/entity displacement', async () => {
  const animRegion = { regionId: 'pure-anim', seed: 3, originCellX: 0, originCellZ: 0, width: 17, height: 1,
    metersPerCell: 0.25, metersPerHeightUnit: 0.05 };
  // Tile 0 has an active waterfall drop (x=0 -> x=1); Tile 1 has calm flat water (x=16) with no drop.
  const columns = new Map<number, { wet: boolean; floorMeters: number; surfaceMeters: number }>([
    [0, { wet: true, floorMeters: 2.0, surfaceMeters: 2.24 }],
    [1, { wet: true, floorMeters: 0.0, surfaceMeters: 0.25 }],
    [16, { wet: true, floorMeters: 0.0, surfaceMeters: 0.25 }],
  ]);
  let dirtyQueue: number[] = [0, 1, 16];
  const field = {
    sampleColumn(cellX: number, cellZ: number, target: WaterColumnSample): boolean {
      if (cellZ !== 0 || cellX < 0 || cellX >= 17) return false;
      const entry = columns.get(cellX);
      target.simTick = 1;
      target.worldRevision = 1;
      target.blocked = false;
      target.wet = entry?.wet ?? false;
      target.floorMeters = entry?.floorMeters ?? 0;
      target.surfaceMeters = entry?.surfaceMeters ?? 0;
      target.depthMeters = target.wet ? Math.max(0, target.surfaceMeters - target.floorMeters) : 0;
      target.depthUnits = Math.round(target.depthMeters / 0.05);
      target.firstWetTick = target.wet ? 1 : -1;
      return true;
    },
    takeChangedColumns(target: Uint32Array): number {
      const count = Math.min(dirtyQueue.length, target.length);
      for (let i = 0; i < count; i++) target[i] = dirtyQueue[i]!;
      dirtyQueue = dirtyQueue.slice(count);
      return count;
    },
  };

  const recorder = createRecordingRenderHost();
  const session = waterSurfaceRender.bind(recorder.host, animRegion, field);
  try {
    recorder.setTick(1);
    assert.equal((await session.refresh()).status, 'updated');
    const waterfallTile = session.bindings().find(b => b.instanceId === 'water/pure-anim/0,0')!;
    const calmTile = session.bindings().find(b => b.instanceId === 'water/pure-anim/1,0')!;
    assert.ok(waterfallTile && calmTile);
    const initialEntityPos = [...recorder.entityPos(waterfallTile.entity)!];
    const uploadsBeforeAnim = recorder.uploadHistory.length;

    // Zero dirty solver columns: no depth/floor changes, no camera/player/lighting movement.
    assert.equal(dirtyQueue.length, 0);
    recorder.setTick(8);
    assert.equal((await session.refresh()).status, 'updated');
    const meshT8 = recorder.meshForEntity(waterfallTile.entity)!;
    const posT8 = Array.from(meshT8.attributes.position);
    const normT8 = Array.from(meshT8.attributes.normal);

    recorder.setTick(16);
    assert.equal((await session.refresh()).status, 'updated');
    const meshT16 = recorder.meshForEntity(waterfallTile.entity)!;
    const posT16 = Array.from(meshT16.attributes.position);
    const normT16 = Array.from(meshT16.attributes.normal);

    // Pure water animation proof: active waterfall mesh & normals advance while entity transform and calm tile stay untouched.
    assert.notDeepEqual(posT8, posT16, 'waterfall curtain & plunge-pool vertices must animate with zero dirty columns');
    assert.notDeepEqual(normT8, normT16, 'waterfall curtain & plunge-pool normals must animate with zero dirty columns');
    assert.deepEqual(recorder.entityPos(waterfallTile.entity), initialEntityPos, 'water tile entity transform stays fixed');
    assert.equal(readPlusXCurtainMinBottomY(meshT16), Math.fround(0.25), 'curtain bottom height stays exact during animation');
    const animUploads = recorder.uploadHistory.slice(uploadsBeforeAnim).map(u => u.entity);
    assert.equal(animUploads.includes(waterfallTile.entity), true, 'active waterfall tile uploads animated frames');
    assert.equal(animUploads.includes(calmTile.entity), false, 'calm non-waterfall tile stays idle with zero spurious uploads');
  } finally {
    session.dispose();
  }
});

test('accept re-reads current FixedTime tick after async pipeline prepare while preserving pre-read tick for flow phase', async () => {
  const asyncRegion = { regionId: 'async-tick', seed: 5, originCellX: 0, originCellZ: 0, width: 2, height: 1,
    metersPerCell: 0.25, metersPerHeightUnit: 0.05 };
  const columns = new Map<number, { wet: boolean; floorMeters: number; surfaceMeters: number }>([
    [0, { wet: true, floorMeters: 2.0, surfaceMeters: 2.24 }],
    [1, { wet: true, floorMeters: 0.0, surfaceMeters: 0.25 }],
  ]);
  let dirtyQueue: number[] = [0, 1];
  const field = {
    sampleColumn(cellX: number, cellZ: number, target: WaterColumnSample): boolean {
      if (cellZ !== 0 || cellX < 0 || cellX >= 2) return false;
      const entry = columns.get(cellX);
      target.simTick = 1;
      target.worldRevision = 1;
      target.blocked = false;
      target.wet = entry?.wet ?? false;
      target.floorMeters = entry?.floorMeters ?? 0;
      target.surfaceMeters = entry?.surfaceMeters ?? 0;
      target.depthMeters = target.wet ? Math.max(0, target.surfaceMeters - target.floorMeters) : 0;
      target.depthUnits = Math.round(target.depthMeters / 0.05);
      target.firstWetTick = target.wet ? 1 : -1;
      return true;
    },
    takeChangedColumns(target: Uint32Array): number {
      const count = Math.min(dirtyQueue.length, target.length);
      for (let i = 0; i < count; i++) target[i] = dirtyQueue[i]!;
      dirtyQueue = dirtyQueue.slice(count);
      return count;
    },
  };

  // Advance world FixedTime tick inside async prepareDynamicGeometryPipelines to reproduce real WebGPU staging.
  const recorder = createRecordingRenderHost({
    async onPreparePipelines() {
      await Promise.resolve();
      recorder.setTick(recorder.getTick() + 3);
    },
  });

  // Sanity-check that the fixture strictly refuses a stale fixedStep acceptance.
  recorder.setTick(13);
  const staleAttempt = recorder.host.renderer.acceptDynamicGeometryCandidates([], { world: recorder.host.world, fixedStep: 10 });
  assert.equal(staleAttempt.ok, false, 'renderer fixture must reject stale fixedStep acceptance');
  assert.throws(() => staleAttempt.unwrap(), /Stale dynamic geometry acceptance/u);

  // Expected geometry using pre-read tick 10 for flow phase (not post-await tick 13).
  const referenceGrid = createWaterSurfaceGrid(asyncRegion);
  referenceGrid.setColumn(0, true, 2.24, 2.0);
  referenceGrid.setColumn(1, true, 0.25, 0.0);
  const expectedPreReadMesh = referenceGrid.mesh(0, 10 * 0.22)!;
  const postAwaitMesh = referenceGrid.mesh(0, 13 * 0.22)!;
  assert.notDeepEqual(
    Array.from(expectedPreReadMesh.attributes.position as Float32Array),
    Array.from(postAwaitMesh.attributes.position as Float32Array),
    'pre-read and post-await ticks must produce distinguishable flow phases',
  );

  const session = waterSurfaceRender.bind(recorder.host, asyncRegion, field);
  try {
    // 1. Initial dirty-column upload: starts at tick 10, advances to tick 13 during await.
    recorder.setTick(10);
    const firstUpdate = await session.refresh();
    assert.equal(firstUpdate.status, 'updated', 'accept must succeed with post-await current tick');
    assert.deepEqual(recorder.acceptedFixedSteps, [13], 'ordering.fixedStep must match post-await World tick');
    const binding = session.bindings().find(b => b.instanceId === 'water/async-tick/0,0');
    assert.ok(binding, 'water surface binding must be published after async tick advance');
    const uploadedFirst = recorder.meshForEntity(binding.entity)!;
    assert.deepEqual(
      Array.from(uploadedFirst.attributes.position),
      Array.from(expectedPreReadMesh.attributes.position as Float32Array),
      'flow phase must preserve pre-read tick 10 rather than post-await tick 13',
    );

    // 2. Steady-state waterfall flow refresh: starts at tick 18, advances to tick 21 during await.
    recorder.setTick(18);
    const flowUpdate = await session.refresh();
    assert.equal(flowUpdate.status, 'updated');
    assert.deepEqual(recorder.acceptedFixedSteps, [13, 21]);
    const expectedFlow18 = referenceGrid.mesh(0, 18 * 0.22)!;
    const uploadedSecond = recorder.meshForEntity(binding.entity)!;
    assert.deepEqual(
      Array.from(uploadedSecond.attributes.position),
      Array.from(expectedFlow18.attributes.position as Float32Array),
      'steady-state flow refresh must keep pre-read tick 18 for flow phase while accepting at tick 21',
    );
  } finally {
    session.dispose();
  }
});

function countPlusZCurtainVertices(
  mesh: { readonly attributes: { readonly position?: unknown; readonly normal?: unknown } } | null | undefined,
) {
  if (!mesh) return { count: 0, minY: Infinity, maxY: -Infinity, minZ: Infinity };
  const { position, normal } = mesh.attributes;
  assert.ok(position instanceof Float32Array && normal instanceof Float32Array, 'Expected Float32Array mesh attributes');
  let count = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  for (let i = 0; i < position.length; i += 3) {
    if (normal[i + 2]! > 0.5) {
      count++;
      if (position[i + 1]! < minY) minY = position[i + 1]!;
      if (position[i + 1]! > maxY) maxY = position[i + 1]!;
      if (position[i + 2]! < minZ) minZ = position[i + 2]!;
    }
  }
  return { count, minY, maxY, minZ };
}

test('dry-at-step-end cliff crest emits visible +Z falling curtain from real downhill outflow and clears on dry/stop', () => {
  const cliffRegion = { regionId: 'cliff-flux', seed: 11, originCellX: 0, originCellZ: 0, width: 6, height: 6,
    metersPerCell: 0.25, metersPerHeightUnit: 0.01 };
  const grid = createWaterSurfaceGrid(cliffRegion);
  const crestCell = 2 * 6 + 2; // x=2, z=2 (front edge of 2m cliff at z=3*0.25=0.75m)
  const poolCell = 3 * 6 + 2;  // x=2, z=3 (pool below)

  // 1. Dry / no-flow cliff: crest and pool both dry, downhillFlowMask = 0 -> zero vertices.
  grid.setColumn(crestCell, false, 2.0, 2.0, 0);
  grid.setColumn(poolCell, false, 0.0, 0.0, 0);
  assert.equal(grid.hasWaterfallFlow(0), false);
  assert.equal(grid.mesh(0), null);

  // 2. Positive downhill flow with empty crest at step end (wet=false, downhillFlowMask=+Z) and shallow pool (0.15m).
  assert.equal(grid.setColumn(crestCell, false, 2.0, 2.0, waterDownhillPlusZ), 0);
  assert.equal(grid.setColumn(poolCell, true, 0.15, 0.0, 0), 0);
  assert.equal(grid.isWet(crestCell), false);
  assert.equal(grid.hasDownhillFlow(crestCell), true);
  assert.equal(grid.hasWaterfallFlow(0), true);

  const staticMesh = grid.mesh(0, 0);
  const staticCurtain = countPlusZCurtainVertices(staticMesh);
  assert.equal(staticCurtain.count, 4, 'dry-at-step-end crest with +Z downhill flow emits +Z curtain quad');
  assert.equal(staticCurtain.maxY, Math.fround(2.0), 'curtain starts at 2.0m cliff crest lip');
  assert.equal(staticCurtain.minY, Math.fround(0.15), 'curtain terminates cleanly at pool surface');
  assert.ok(staticCurtain.minZ > Math.fround(0.75), 'curtain is offset slightly forward of cliff face to prevent Z-fighting');

  const animA = grid.mesh(0, 0.8);
  const animB = grid.mesh(0, 2.4);
  assert.ok(animA && animB);
  assert.ok(countPlusZCurtainVertices(animA).count > 4, 'animated +Z curtain subdivides into flowing vertical bands');
  assert.notDeepEqual(
    Array.from(animA.attributes.position as Float32Array),
    Array.from(animB.attributes.position as Float32Array),
    'empty-crest downhill curtain animates continuously with flow phase',
  );

  // 3. Stopping downhill flow turns off the +Z curtain while retaining the calm settled pool.
  assert.equal(grid.setColumn(crestCell, false, 2.0, 2.0, 0), 0);
  assert.equal(grid.hasDownhillFlow(crestCell), false);
  assert.equal(grid.hasWaterfallFlow(0), false);
  const stoppedMesh = grid.mesh(0, 2.4);
  assert.equal(countPlusZCurtainVertices(stoppedMesh).count, 0, 'stopped crest emits zero +Z curtain vertices');
  assert.equal(stoppedMesh?.indices?.length, 6, 'settled pool quad remains intact');
});

test('cross-tile dry-at-step-end crest refreshes curtain bottom on lower pool rise and clears cleanly on stop', async () => {
  const crossRegion = { regionId: 'cross-tile-flux', seed: 2, originCellX: 0, originCellZ: 0, width: 17, height: 1,
    metersPerCell: 0.25, metersPerHeightUnit: 0.05 };
  const state = [
    { cell: 15, wet: false, floorMeters: 2.0, surfaceMeters: 2.0, downhillFlowMask: waterDownhillPlusX },
    { cell: 16, wet: true, floorMeters: 0.25, surfaceMeters: 0.25, downhillFlowMask: 0 },
  ];
  let dirtyQueue: number[] = [15, 16];
  const field = {
    sampleColumn(cellX: number, cellZ: number, target: WaterColumnSample): boolean {
      if (cellZ !== 0 || cellX < 0 || cellX >= 17) return false;
      const entry = state.find(item => item.cell === cellX);
      target.simTick = 1;
      target.worldRevision = 1;
      target.blocked = false;
      target.wet = entry?.wet ?? false;
      target.floorMeters = entry?.floorMeters ?? 0;
      target.surfaceMeters = entry?.surfaceMeters ?? 0;
      target.depthMeters = target.wet ? Math.max(0, target.surfaceMeters - target.floorMeters) : 0;
      target.depthUnits = Math.round(target.depthMeters / 0.05);
      target.firstWetTick = target.wet ? 1 : -1;
      target.downhillFlowMask = entry?.downhillFlowMask ?? 0;
      return true;
    },
    takeChangedColumns(target: Uint32Array): number {
      const count = Math.min(dirtyQueue.length, target.length);
      for (let i = 0; i < count; i++) target[i] = dirtyQueue[i]!;
      dirtyQueue = dirtyQueue.slice(count);
      return count;
    },
  };

  const recorder = createRecordingRenderHost();
  const session = waterSurfaceRender.bind(recorder.host, crossRegion, field);
  try {
    assert.equal((await session.refresh()).status, 'updated');
    const tile0 = session.bindings().find(b => b.instanceId === 'water/cross-tile-flux/0,0');
    const tile1 = session.bindings().find(b => b.instanceId === 'water/cross-tile-flux/1,0');
    assert.ok(tile0 && tile1, 'dry-at-step-end crest tile 0 must publish its +X waterfall curtain');
    assert.equal(readPlusXCurtainMinBottomY(recorder.meshForEntity(tile0.entity)!), Math.fround(0.25));

    // Lower pool (x=16 in tile 1) rises to 0.75 while high-side crest (x=15 in tile 0) remains dry-at-step-end with +X flow.
    state[1]!.surfaceMeters = 0.75;
    dirtyQueue = [16];
    assert.equal((await session.refresh()).status, 'updated');
    assert.equal(readPlusXCurtainMinBottomY(recorder.meshForEntity(tile0.entity)!), Math.fround(0.75),
      'cross-tile dry-crest curtain bottom must track lower pool rise');

    // Stop downhill flow -> tile 0 despawns, tile 1 settled pool stays idle.
    state[0]!.downhillFlowMask = 0;
    dirtyQueue = [15];
    recorder.setTick(8);
    assert.equal((await session.refresh()).status, 'updated');
    assert.equal(session.bindings().some(b => b.instanceId === 'water/cross-tile-flux/0,0'), false);
    assert.equal(session.bindings().some(b => b.instanceId === 'water/cross-tile-flux/1,0'), true);
    recorder.setTick(16);
    assert.equal((await session.refresh()).status, 'idle');
  } finally {
    session.dispose();
  }
});

test('preserves accepted candidate per tile until draw receipt, coalesces pending updates, avoids starving other tiles, and releases handles on empty/dispose', async () => {
  const multiRegion = { regionId: 'deferred-draw', seed: 7, originCellX: 0, originCellZ: 0, width: 32, height: 1,
    metersPerCell: 0.25, metersPerHeightUnit: 0.05 };
  // Tile 0 (x=0..15): active waterfall drop x=0 -> x=1.
  // Tile 1 (x=16..31): independent pool column x=16.
  const columns = new Map<number, { wet: boolean; floorMeters: number; surfaceMeters: number; downhillFlowMask?: number }>([
    [0, { wet: false, floorMeters: 2.0, surfaceMeters: 2.0, downhillFlowMask: waterDownhillPlusX }],
    [1, { wet: true, floorMeters: 0.0, surfaceMeters: 0.20, downhillFlowMask: 0 }],
    [16, { wet: true, floorMeters: 0.0, surfaceMeters: 0.30, downhillFlowMask: 0 }],
  ]);
  let dirtyQueue: number[] = [0, 1];
  const field = {
    sampleColumn(cellX: number, cellZ: number, target: WaterColumnSample): boolean {
      if (cellZ !== 0 || cellX < 0 || cellX >= 32) return false;
      const entry = columns.get(cellX);
      target.simTick = 1;
      target.worldRevision = 1;
      target.blocked = false;
      target.wet = entry?.wet ?? false;
      target.floorMeters = entry?.floorMeters ?? 0;
      target.surfaceMeters = entry?.surfaceMeters ?? 0;
      target.depthMeters = target.wet ? Math.max(0, target.surfaceMeters - target.floorMeters) : 0;
      target.depthUnits = Math.round(target.depthMeters / 0.05);
      target.firstWetTick = target.wet ? 1 : -1;
      target.downhillFlowMask = entry?.downhillFlowMask ?? 0;
      return true;
    },
    takeChangedColumns(target: Uint32Array): number {
      const count = Math.min(dirtyQueue.length, target.length);
      for (let i = 0; i < count; i++) target[i] = dirtyQueue[i]!;
      dirtyQueue = dirtyQueue.slice(count);
      return count;
    },
  };

  const recorder = createRecordingRenderHost({ deferredPublish: true });
  const session = waterSurfaceRender.bind(recorder.host, multiRegion, field);
  try {
    // 1. Tile 0 accepts candidate 1; draw has not consumed it yet.
    recorder.setTick(1);
    const first = await session.refresh();
    assert.equal(first.status, 'updated');
    assert.equal(recorder.uploadHistory.length, 1);
    assert.equal(recorder.cancelledCandidates.length, 0);
    assert.equal(session.bindings().length, 0, 'unpublished candidate is not reported as published binding yet');

    // 2. Multiple dirty ticks hit Tile 0 before draw consumes candidate 1 -> must NOT cancel candidate 1, must coalesce.
    columns.get(1)!.surfaceMeters = 0.35;
    dirtyQueue = [1];
    recorder.setTick(2);
    assert.equal((await session.refresh()).status, 'idle');
    columns.get(1)!.surfaceMeters = 0.50;
    dirtyQueue = [1];
    recorder.setTick(6);
    assert.equal((await session.refresh()).status, 'idle');
    assert.equal(recorder.cancelledCandidates.length, 0, 'accepted candidate must never be cancelled before draw receipt');
    assert.equal(recorder.uploadHistory.length, 1, 'pending updates on Tile 0 must coalesce while awaiting draw receipt');

    // 3. Meanwhile Tile 1 becomes dirty -> Tile 1 must upload immediately without starving behind Tile 0.
    dirtyQueue = [16];
    recorder.setTick(7);
    assert.equal((await session.refresh()).status, 'updated');
    assert.equal(recorder.uploadHistory.length, 2, 'other tile must not starve while Tile 0 waits for draw receipt');
    assert.equal(recorder.cancelledCandidates.length, 0);

    // 4. Draw consumes Tile 0's first candidate -> next refresh reconciles it AND publishes the coalesced 0.50m update!
    const tile0Entity = recorder.uploadHistory[0]!.entity;
    const tile1Entity = recorder.uploadHistory[1]!.entity;
    assert.equal(recorder.publishPendingDraw(tile0Entity), 1);
    recorder.setTick(8);
    const afterDraw = await session.refresh();
    assert.equal(afterDraw.status, 'updated');
    assert.equal(recorder.uploadHistory.length, 3, 'coalesced Tile 0 update publishes right after draw receipt');
    assert.equal(recorder.cancelledCandidates.length, 0);
    // Draw consumes Tile 0's coalesced candidate and Tile 1's candidate.
    assert.equal(recorder.publishPendingDraw(), 2);
    recorder.setTick(9);
    await session.refresh();
    assert.equal(recorder.retiredSuperseded.length, 1, 'prior live candidate retired cleanly after newer candidate published');
    assert.equal(readPlusXCurtainMinBottomY(recorder.meshForEntity(tile0Entity)!), Math.fround(0.50),
      'coalesced Tile 0 mesh reflects latest 0.50m lower pool surface');
    assert.equal(session.bindings().length, 2);

    // 5. Empty removal while Tile 0 has an unconsumed accepted candidate still cancels/retires and releases entity + meshes.
    columns.get(1)!.surfaceMeters = 0.60;
    dirtyQueue = [1];
    recorder.setTick(10);
    assert.equal((await session.refresh()).status, 'updated'); // Tile 0 now has an unconsumed accepted candidate
    columns.get(0)!.downhillFlowMask = 0;
    columns.get(1)!.wet = false;
    dirtyQueue = [0, 1];
    recorder.setTick(11);
    assert.equal((await session.refresh()).status, 'updated');
    assert.equal(recorder.cancelledCandidates.length, 1, 'empty removal cancels unconsumed accepted candidate');
    assert.equal(recorder.retiredCandidates.length, 1, 'empty removal retires prior live candidate');
    assert.equal(session.bindings().some(b => b.entity === tile0Entity), false);
    assert.equal(session.bindings().some(b => b.entity === tile1Entity), true);
    assert.equal(recorder.liveEntityCount(), 1, 'removed tile entity despawned cleanly');
  } finally {
    session.dispose();
  }
  assert.equal(recorder.liveEntityCount(), 0, 'dispose releases all remaining entities');
  assert.equal(recorder.liveAssetCount(), 0, 'dispose releases all remaining meshes and material');
});
