import type { StoredWaterRegion, StoredWaterService } from './src/contracts/services/stored-water.ts';
import type { WaterSurfaceRenderService, WaterSurfaceUpdate } from './src/contracts/services/water-surface-render.ts';
import type {
  WaterPreparedChange, WaterTerrainChange, WaterWorldArchive, WaterWorldConfig, WaterWorldService, WaterWorldSession,
} from './src/contracts/services/water-world.ts';
import type { BrowserWorldState, StoredWaterArchiveReadback } from './src/contracts/services/world.ts';

interface WaterScene {
  readWaterColumn(region: StoredWaterRegion, cellX: number, cellZ: number): WaterTerrainChange | null;
  bindWaterSurface(renderer: WaterSurfaceRenderService, region: StoredWaterRegion, field?: WaterWorldSession): void;
  refreshWaterSurface(): Promise<WaterSurfaceUpdate> | undefined;
}

interface ActiveWater {
  readonly scene: WaterScene;
  readonly region: StoredWaterRegion;
  readonly field: WaterWorldSession;
}

interface PreparedWaterPublication {
  readonly active: ActiveWater;
  readonly change: WaterPreparedChange;
}

function archiveRegion(archive: WaterWorldArchive): StoredWaterRegion {
  const { regionId, seed, originCellX, originCellZ, width, height, metersPerCell, metersPerHeightUnit } = archive;
  return { regionId, seed, originCellX, originCellZ, width, height, metersPerCell, metersPerHeightUnit };
}

function fieldConfig(scene: WaterScene, region: StoredWaterRegion, revision: number,
  authored?: BrowserWorldState['waterState'], archive?: WaterWorldArchive): WaterWorldConfig {
  if (archive) return { ...region, worldRevision: revision, floor: Int32Array.from(archive.floor),
    barriers: Uint8Array.from(archive.barriers), sources: archive.sources };
  const { width, height, originCellX, originCellZ } = region;
  const floor = new Int32Array(width * height);
  const barriers = new Uint8Array(floor.length);
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const cell = x + z * width;
      const native = scene.readWaterColumn(region, originCellX + x, originCellZ + z);
      floor[cell] = native?.floorUnits ?? 0;
      barriers[cell] = Number(!native || native.blocked);
    }
  }
  for (const authoredColumn of authored?.terrain ?? []) {
    const cell = authoredColumn.cellX - originCellX + (authoredColumn.cellZ - originCellZ) * width;
    floor[cell] = authoredColumn.floorUnits;
    barriers[cell] = Number(authoredColumn.blocked);
  }
  return { ...region, worldRevision: revision, floor, barriers, sources: authored?.sources };
}

export function createPrairieWaterHost(world: WaterWorldService, stored: StoredWaterService, renderer: WaterSurfaceRenderService) {
  let active: ActiveWater | undefined;

  function close() {
    const previous = active;
    active = undefined;
    if (previous) {
      try { previous.scene.bindWaterSurface(renderer, previous.region); }
      finally { previous.field.close(); }
    }
  }

  function open(scene: WaterScene, region: StoredWaterRegion, revision: number,
    authored?: BrowserWorldState['waterState'], archive?: WaterWorldArchive) {
    const config = fieldConfig(scene, region, revision, authored, archive);
    close();
    const field = world.open(config, archive);
    try { scene.bindWaterSurface(renderer, region, field); }
    catch (error) { field.close(); throw error; }
    active = { scene, field, region };
  }

  return {
    account: () => active?.field.account() ?? null,
    planUndo: stored.planUndo,
    close,
    restore(scene: WaterScene, state: BrowserWorldState, readback?: StoredWaterArchiveReadback) {
      const archive = readback?.status === 'settled' && readback.worldRevision === state.revision ? readback.archive : undefined;
      const region = state.waterState?.region ?? (archive && archiveRegion(archive));
      if (region) open(scene, region, state.revision, state.waterState, archive);
      else close();
    },
    prepare(before: BrowserWorldState, after: BrowserWorldState): PreparedWaterPublication | undefined {
      if (!active) return;
      const { scene, field, region } = active;
      const account = field.account();
      if (!account) throw new Error('水场尚未准备好。');
      const projection = stored.projectDelta(before, after, account.worldRevision,
        (x, z) => scene.readWaterColumn(region, x, z));
      if (!projection.ok) throw new Error(projection.message);
      const prepared = field.prepare(projection.change ?? { expectedRevision: account.worldRevision, worldRevision: after.revision });
      if (!prepared.ok) throw new Error('未能为当前世界版本准备水场。' + prepared.reason);
      return { active, change: prepared.prepared };
    },
    publish(prepared: PreparedWaterPublication, simTick: number) {
      if (active !== prepared.active || !active.field.publish(prepared.change, simTick).ok) {
        throw new Error('水场接纳时世界已变化。');
      }
    },
    snapshot() {
      return active?.field.exportState();
    },
    refreshSurface(scene: WaterScene) {
      return active?.scene === scene ? scene.refreshWaterSurface() : undefined;
    },
  };
}
