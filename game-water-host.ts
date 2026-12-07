import type { ModelWaterIntent } from './src/contracts/services/planner.ts';
import type { WaterAuthoringContext, WaterAuthoringService, WaterSourceIntent } from './src/contracts/services/water-authoring.ts';
import type { Vec3 } from './src/contracts/world.ts';
import type { StoredWaterRegion, StoredWaterService } from './src/contracts/services/stored-water.ts';
import type { WaterSurfaceRenderService, WaterSurfaceUpdate } from './src/contracts/services/water-surface-render.ts';
import type {
  WaterColumnSample, WaterPreparedChange, WaterTerrainChange, WaterWorldArchive, WaterWorldConfig, WaterWorldService, WaterWorldSession,
} from './src/contracts/services/water-world.ts';
import type { BrowserWorldState, StoredWaterArchiveReadback } from './src/contracts/services/world.ts';

interface WaterScene {
  readPlayerFeet(): Vec3;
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

export function createPrairieWaterHost(world: WaterWorldService, stored: StoredWaterService, renderer: WaterSurfaceRenderService,
  authoring: WaterAuthoringService) {
  let active: ActiveWater | undefined;
  const surfaceSample = {} as WaterColumnSample;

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
    sampler: () => active?.field,
    /** @hot */
    readSurfaceMeters(xMeters: number, zMeters: number): number {
      if (!active) return -Infinity;
      const scale = active.region.metersPerCell;
      const present = active.field.sampleColumn(Math.floor(xMeters / scale), Math.floor(zMeters / scale), surfaceSample);
      return present && surfaceSample.wet ? surfaceSample.surfaceMeters : -Infinity;
    },
    captureText(scene: WaterScene, state: BrowserWorldState, worldSeed: number) {
      const playerFeetMeters = scene.readPlayerFeet();
      const activeRegion = active?.scene === scene ? active.region : undefined;
      const storedField = state.waterState;
      const distance = (cellX: number, cellZ: number) => {
        const scale = storedField!.region.metersPerCell;
        return Math.hypot((cellX + 0.5) * scale - playerFeetMeters[0], (cellZ + 0.5) * scale - playerFeetMeters[2]);
      };
      const entries = (storedField?.sources ?? []).map(source => ({ id: source.id, distance: distance(source.cellX, source.cellZ) }))
        .sort((left, right) => left.distance - right.distance || left.id.localeCompare(right.id, 'en')).slice(0, 32);
      const sourceIds = new Map(entries.map((source, index) => [`w${index + 1}`, source.id]));
      const wire = { sources: entries.map((source, index) => ({
        ref: `w${index + 1}`,
        label: `水源 ${index + 1}（距发令位置约 ${source.distance.toFixed(1)} 米）`,
      })) };
      const context: WaterAuthoringContext = {
        state, worldSeed, playerFeetMeters, activeRegion, authorizedSourceIds: entries.map(source => source.id),
      };
      return {
        wire,
        plan(edit: ModelWaterIntent, requestId: string) {
          let intent: WaterSourceIntent;
          if (edit.kind === 'place-here') intent = { ...edit, requestId };
          else {
            const sourceId = sourceIds.get(edit.sourceRef);
            if (!sourceId) return { ok: false as const, message: '请选择发令时可用的水源。' };
            if (edit.kind === 'remove') intent = { kind: 'remove', sourceId };
            else intent = { kind: 'update', sourceId, moveHere: edit.moveHere,
              depthMeters: edit.depthMeters, inletMetersPerSecond: edit.inletMetersPerSecond };
          }
          const resolved = authoring.resolveRegion(context);
          if (!resolved.ok) return resolved;
          const planned = authoring.planSource(intent, context, (x, z) => scene.readWaterColumn(resolved.region, x, z));
          if (!planned.ok) return planned;
          const plan = stored.planEdit(state, planned.request);
          if (plan.ok && !active) open(scene, planned.request.region, state.revision, state.waterState);
          return plan;
        },
      };
    },
    planSourceAtPoint(
      scene: WaterScene,
      state: BrowserWorldState,
      worldSeed: number,
      pointMeters: Vec3,
      options: {
        readonly requestId: string;
        readonly mode: 'place' | 'remove';
        readonly depthMeters?: number;
        readonly inletMetersPerSecond?: number;
      },
      readColumnOverride?: (region: StoredWaterRegion, x: number, z: number) => WaterTerrainChange | null,
    ) {
      const activeRegion = active?.scene === scene ? active.region : undefined;
      const storedField = state.waterState;
      const context: WaterAuthoringContext = {
        state,
        worldSeed,
        playerFeetMeters: pointMeters,
        activeRegion,
        authorizedSourceIds: (storedField?.sources ?? []).map(s => s.id),
      };
      let intent: WaterSourceIntent;
      if (options.mode === 'place') {
        const depthMeters = options.depthMeters !== undefined
          ? Math.max(0.05, Math.min(2.0, options.depthMeters)) : undefined;
        const inletMetersPerSecond = options.inletMetersPerSecond !== undefined
          ? Math.max(0.6, Math.min(3.0, options.inletMetersPerSecond)) : undefined;
        intent = {
          kind: 'place-here',
          requestId: options.requestId,
          ...(depthMeters !== undefined ? { depthMeters } : {}),
          ...(inletMetersPerSecond !== undefined ? { inletMetersPerSecond } : {}),
        };
      } else {
        const sources = storedField?.sources ?? [];
        if (sources.length === 0) {
          return { ok: false as const, reason: 'NO_WATER_SOURCE', message: '当前场景中没有可移除的水源。' };
        }
        const scale = storedField!.region.metersPerCell;
        const nearest = [...sources].sort((a, b) =>
          Math.hypot((a.cellX + 0.5) * scale - pointMeters[0], (a.cellZ + 0.5) * scale - pointMeters[2]) -
          Math.hypot((b.cellX + 0.5) * scale - pointMeters[0], (b.cellZ + 0.5) * scale - pointMeters[2]),
        )[0]!;
        intent = { kind: 'remove', sourceId: nearest.id };
      }
      const resolved = authoring.resolveRegion(context);
      if (!resolved.ok) return resolved;
      const readCol = (x: number, z: number) =>
        readColumnOverride ? readColumnOverride(resolved.region, x, z) : scene.readWaterColumn(resolved.region, x, z);
      const planned = authoring.planSource(intent, context, readCol);
      if (!planned.ok) return planned;
      return stored.planEdit(state, planned.request);
    },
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
