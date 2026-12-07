import { FixedTime, type EntityHandle, type World } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import { Materials, MeshFilter, MeshRenderer, ShadowParticipation, Visibility, VisibilityStateValue, type DynamicGeometryCandidate } from '@forgeax/engine/render';
import { Transform } from '@forgeax/engine/scene';
import type { AssetHandle } from '@forgeax/engine/types';
import type { WaterColumnSample } from '../../contracts/services/water-world.ts';
import type { WaterSurfaceBinding, WaterSurfaceRenderService, WaterSurfaceUpdate } from '../../contracts/services/water-surface-render.ts';
import { createWaterSurfaceGrid } from './water-surface-geometry.ts';

const columnsPerRefresh = 2048;
const tilesPerRefresh = 4;
const flowRefreshStrideTicks = 4;
const activeWorlds = new WeakSet<World>();

interface Visual {
  readonly entity: EntityHandle;
  readonly mesh: AssetHandle<'mesh'>;
  readonly binding: WaterSurfaceBinding;
}

interface ReadyVisual extends Visual { readonly candidate: DynamicGeometryCandidate }

export const waterSurfaceRender: WaterSurfaceRenderService = {
  bind({ world, assets, renderer }, region, field) {
    if (activeWorlds.has(world)) throw new Error('A water surface is already bound to this scene');
    const grid = createWaterSurfaceGrid(region);
    const columns = new Uint32Array(Math.min(columnsPerRefresh, grid.cells));
    const sample: WaterColumnSample = { simTick: 0, worldRevision: 0, wet: false, blocked: false, depthUnits: 0,
      depthMeters: 0, floorMeters: 0, surfaceMeters: 0, firstWetTick: -1, downhillFlowMask: 0 };
    const pendingTiles = new Set<number>();
    const live = new Map<number, ReadyVisual>();
    const accepted = new Map<number, ReadyVisual>();
    const candidates = new Map<string, ReadyVisual>();
    const ownedEntities = new Set<EntityHandle>();
    const ownedMeshes = new Set<AssetHandle<'mesh'>>();
    let material: AssetHandle<'material'> | undefined;
    let placeholder: AssetHandle<'mesh'> | undefined;
    let current: Promise<WaterSurfaceUpdate> | undefined;
    let last: WaterSurfaceUpdate = Object.freeze({ status: 'idle', activeTiles: 0, pendingTiles: 0 });
    let settled = Promise.resolve(last);
    let revision = 0;
    let lastFlowTick = -1;
    let closed = false;
    let failed = false;
    activeWorlds.add(world);

    function countPendingTiles(): number {
      let count = accepted.size;
      for (const tile of pendingTiles) {
        if (!accepted.has(tile)) count++;
      }
      return count;
    }

    function isTileReady(tile: number): boolean {
      return !accepted.has(tile) || !grid.hasSurface(tile);
    }

    function hasReadyPendingTile(): boolean {
      for (const tile of pendingTiles) {
        if (isTileReady(tile)) return true;
      }
      return false;
    }

    function result(status: WaterSurfaceUpdate['status'], message?: string) {
      const activeTiles = live.size;
      const count = countPendingTiles();
      if (last.status !== status || last.activeTiles !== activeTiles || last.pendingTiles !== count || last.message !== message) {
        last = Object.freeze({ status, activeTiles, pendingTiles: count, ...(message === undefined ? {} : { message }) });
        settled = Promise.resolve(last);
      }
      return settled;
    }

    function removeEntity(entity: EntityHandle) {
      if (!ownedEntities.has(entity)) return;
      world.despawn(entity).unwrap();
      ownedEntities.delete(entity);
    }

    function releaseMesh(mesh: AssetHandle<'mesh'>) {
      if (!ownedMeshes.has(mesh)) return;
      assets.release(mesh).unwrap();
      ownedMeshes.delete(mesh);
    }

    function published(visual: ReadyVisual): boolean {
      const receipt = renderer.dynamicGeometryReceipt(visual.candidate);
      return !!receipt && receipt.candidateId === visual.candidate.candidateId && receipt.revision === visual.candidate.revision;
    }

    function reconcile() {
      for (const [tile, visual] of accepted) {
        if (!published(visual)) continue;
        const prior = live.get(tile);
        if (prior) {
          renderer.retireSupersededDynamicGeometry(prior.candidate, visual.candidate).unwrap();
          candidates.delete(prior.candidate.candidateId);
          releaseMesh(prior.mesh);
        }
        live.set(tile, visual);
        accepted.delete(tile);
      }
    }

    function updateCell(cell: number) {
      const x = cell % region.width;
      const z = Math.floor(cell / region.width);
      sample.downhillFlowMask = 0;
      if (cell >= grid.cells || !field.sampleColumn(region.originCellX + x, region.originCellZ + z, sample)) {
        throw new Error('Water column is unavailable');
      }
      const tile = grid.setColumn(
        cell,
        sample.wet && !sample.blocked,
        sample.surfaceMeters,
        sample.blocked ? NaN : sample.floorMeters,
        sample.blocked ? 0 : (sample.downhillFlowMask ?? 0),
      );
      if (tile >= 0) pendingTiles.add(tile);
      return tile;
    }

    function touchNeighbor(neighborCell: number, sourceTile: number) {
      updateCell(neighborCell);
      const neighborTile = grid.tileOf(neighborCell);
      // Even when a high-side column's own height/floor did not change, its waterfall curtain bottom depends on the lower neighbor across the tile edge.
      if (neighborTile !== sourceTile && (grid.isWet(neighborCell) || grid.hasDownhillFlow(neighborCell) || live.has(neighborTile) || accepted.has(neighborTile))) {
        pendingTiles.add(neighborTile);
      }
    }

    function collect() {
      const count = field.takeChangedColumns(columns);
      if (!Number.isInteger(count) || count < 0 || count > columns.length) throw new Error('Invalid field dirty column count');
      for (let index = 0; index < count; index++) {
        const cell = columns[index]!;
        const changed = updateCell(cell);
        if (changed < 0) continue;
        const x = cell % region.width;
        const z = Math.floor(cell / region.width);
        // Refresh cardinal neighbors so waterfall curtains stay aligned with lower pool floors and cross tile edges.
        if (x > 0) touchNeighbor(cell - 1, changed);
        if (x + 1 < region.width) touchNeighbor(cell + 1, changed);
        if (z > 0) touchNeighbor(cell - region.width, changed);
        if (z + 1 < region.height) touchNeighbor(cell + region.width, changed);
      }
    }

    function queueActiveFlowTiles(tick: number) {
      if (tick <= 0 || (lastFlowTick >= 0 && tick - lastFlowTick < flowRefreshStrideTicks)) return;
      let queued = false;
      for (const tile of live.keys()) {
        if (!accepted.has(tile) && grid.hasWaterfallFlow(tile)) {
          pendingTiles.add(tile);
          queued = true;
        }
      }
      if (queued) lastFlowTick = tick;
    }

    function createVisual(tile: number, mesh: AssetHandle<'mesh'>): Visual {
      const prior = live.get(tile);
      if (prior) return { entity: prior.entity, binding: prior.binding, mesh };
      material ??= assets.create(Materials.standard({
        baseColor: [0.06, 0.50, 0.72, 0.62],
        roughness: 0.05,
        metallic: 0.02,
        transmission: 0.76,
        ior: 1.333,
        thickness: 0.9,
        attenuationColor: [0.05, 0.44, 0.64],
        attenuationDistance: 2.0,
        clearcoat: 0.85,
        clearcoatRoughness: 0.05,
        renderState: { cullMode: 'none' },
      })).unwrap();
      if (placeholder === undefined) {
        placeholder = assets.create(createBoxGeometry(0.002, 0.002, 0.002).unwrap()).unwrap();
        ownedMeshes.add(placeholder);
      }
      const entity = world.spawn(
        { component: Transform, data: { pos: [...grid.tileOrigin(tile)] } },
        { component: MeshFilter, data: { assetHandle: placeholder } },
        { component: MeshRenderer, data: { materials: [material] } },
        { component: ShadowParticipation, data: { cast: false, receive: true } },
        { component: Visibility, data: { state: VisibilityStateValue.hidden } },
      ).unwrap();
      ownedEntities.add(entity);
      const instanceId = `water/${region.regionId}/${grid.tileKey(tile)}`;
      const binding: WaterSurfaceBinding = Object.freeze({ entity, instanceId, partId: `${instanceId}/surface`, semanticClass: 'environment/water' });
      return { entity, binding, mesh };
    }

    function removeTile(tile: number) {
      const prior = live.get(tile);
      if (!prior) return;
      removeEntity(prior.entity);
      renderer.retireDynamicGeometry(prior.candidate).unwrap();
      candidates.delete(prior.candidate.candidateId);
      releaseMesh(prior.mesh);
      live.delete(tile);
    }

    function discardUnconsumed(tile: number) {
      const visual = accepted.get(tile);
      if (!visual) return;
      renderer.cancelDynamicGeometry(visual.candidate).unwrap();
      candidates.delete(visual.candidate.candidateId);
      accepted.delete(tile);
      if (!live.has(tile)) removeEntity(visual.entity);
      releaseMesh(visual.mesh);
    }

    async function upload() {
      const batch: { tile: number; visual: Visual }[] = [];
      const removals: number[] = [];
      const prepared: ReadyVisual[] = [];
      try {
        const tick = world.getResource(FixedTime).tick;
        const flowPhase = tick > 0 ? tick * 0.22 : 0;
        let touchedFlow = false;
        for (const tile of pendingTiles) {
          // Keep an accepted non-empty candidate intact until the renderer consumes and publishes it; coalesce pending updates per tile.
          if (!isTileReady(tile)) continue;
          pendingTiles.delete(tile);
          const hasFlow = grid.hasWaterfallFlow(tile);
          if (hasFlow) touchedFlow = true;
          const mesh = grid.mesh(tile, hasFlow ? flowPhase : 0);
          if (!mesh) {
            discardUnconsumed(tile);
            removals.push(tile);
          } else {
            const handle = assets.create(mesh).unwrap();
            ownedMeshes.add(handle);
            batch.push({ tile, visual: createVisual(tile, handle) });
          }
          if (batch.length + removals.length >= tilesPerRefresh) break;
        }
        if (touchedFlow && tick > 0) lastFlowTick = tick;
        if (batch.length) {
          const batchRevision = ++revision;
          const geometry = renderer.prepareDynamicGeometryCandidates(batch.map(({ visual }) => ({ world, entity: visual.entity,
            meshHandle: visual.mesh, revision: batchRevision, topologyRevision: batchRevision }))).unwrap();
          for (const [index, candidate] of geometry.entries()) {
            const visual = { ...batch[index]!.visual, candidate };
            prepared.push(visual);
            candidates.set(candidate.candidateId, visual);
          }
          const pipelines = await renderer.prepareDynamicGeometryPipelines(geometry);
          if (closed) return result('closed');
          pipelines.unwrap();
          const committed = renderer.acceptDynamicGeometryCandidates(geometry, { world, fixedStep: world.getResource(FixedTime).tick }).unwrap();
          for (const [index, candidate] of committed.entries()) {
            const { tile, visual } = batch[index]!;
            const next = { ...visual, candidate };
            candidates.set(candidate.candidateId, next);
            accepted.set(tile, next);
            if (!live.has(tile)) world.set(next.entity, Visibility, { state: VisibilityStateValue.visible }).unwrap();
          }
        }
        for (const tile of removals) removeTile(tile);
        return batch.length || removals.length ? result('updated') : result('idle');
      } catch (error) {
        if (closed) return result('closed');
        // Keep the already published surface on upload errors. Teardown owns any live accepted binding.
        for (const operation of prepared) {
          if (candidates.get(operation.candidate.candidateId) !== operation) continue;
          const cancelled = renderer.cancelDynamicGeometry(operation.candidate);
          if (cancelled.ok) candidates.delete(operation.candidate.candidateId);
        }
        failed = true;
        return result('failed', error instanceof Error ? error.message : '水面网格无法更新。');
      }
    }

    return {
      refresh() {
        if (closed) return result('closed');
        if (failed) return settled;
        if (current) return current;
        try {
          if (accepted.size) reconcile();
          collect();
          if (!hasReadyPendingTile()) queueActiveFlowTiles(world.getResource(FixedTime).tick);
          if (!hasReadyPendingTile()) return result('idle');
          current = upload().finally(() => { current = undefined; });
          return current;
        } catch (error) {
          failed = true;
          return result('failed', error instanceof Error ? error.message : '水面状态无法更新。');
        }
      },
      bindings() {
        const bindings: WaterSurfaceBinding[] = [];
        for (const visual of live.values()) bindings.push(visual.binding);
        for (const [tile, visual] of accepted) if (!live.has(tile) && published(visual)) bindings.push(visual.binding);
        return Object.freeze(bindings);
      },
      dispose() {
        if (closed) return;
        closed = true;
        const errors: unknown[] = [];
        function cleanup(work: () => void) { try { work(); } catch (error) { errors.push(error); } }
        const retiring: DynamicGeometryCandidate[] = [];
        for (const visual of candidates.values()) cleanup(() => {
          if (published(visual)) retiring.push(visual.candidate);
          else renderer.cancelDynamicGeometry(visual.candidate).unwrap();
        });
        for (const entity of ownedEntities) cleanup(() => removeEntity(entity));
        for (const candidate of retiring) cleanup(() => renderer.retireDynamicGeometry(candidate).unwrap());
        for (const mesh of ownedMeshes) cleanup(() => releaseMesh(mesh));
        if (material !== undefined) cleanup(() => assets.release(material!).unwrap());
        candidates.clear(); accepted.clear(); live.clear(); pendingTiles.clear();
        activeWorlds.delete(world);
        if (errors.length) throw new AggregateError(errors, 'Water surface cleanup failed');
      },
    };
  },
};
