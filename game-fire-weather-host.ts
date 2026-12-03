import type {
  FireSource, FireTerrainSeed, FireWeatherArchive, FireWeatherConfig, FireWeatherPreparedChange,
  FireWeatherService, FireWeatherSession,
} from './src/contracts/services/fire-weather.ts';
import type { StoredFireWeatherService } from './src/contracts/services/stored-fire-weather.ts';
import type { BrowserWorldState } from './src/contracts/services/world.ts';

interface FireScene {
  readGroundHeight(xMeters: number, zMeters: number): number | null;
}

interface ActiveField { readonly scene: FireScene; readonly field: FireWeatherSession }
interface FirePublication { readonly field: ActiveField; readonly change: FireWeatherPreparedChange }

function sampleTerrain(scene: FireScene, source: FireSource): FireTerrainSeed {
  const columns = 25;
  const center = 12;
  const size = columns * columns;
  const spacing = source.radiusMeters / center;
  const groundMeters = new Float64Array(size);
  const present = new Uint8Array(size);
  for (let z = 0; z < columns; z++) {
    const worldZ = source.originMeters[2] + (z - center) * spacing;
    for (let x = 0; x < columns; x++) {
      const worldX = source.originMeters[0] + (x - center) * spacing;
      const height = scene.readGroundHeight(worldX, worldZ);
      if (height === null) continue;
      const index = x + z * columns;
      groundMeters[index] = height;
      present[index] = 1;
    }
  }
  return { groundMeters, present };
}

export function createPrairieFireWeatherHost(service: FireWeatherService, stored: StoredFireWeatherService,
  readWaterSurface: FireWeatherConfig['readWaterSurface']) {
  let active: ActiveField | undefined;

  function close() {
    active?.field.close();
    active = undefined;
  }

  function restore(scene: FireScene, state: BrowserWorldState, archive?: FireWeatherArchive) {
    if (!state.fireWeatherState && !archive) { close(); return; }
    open(scene, state, archive);
  }

  function open(scene: FireScene, state: BrowserWorldState, archive?: FireWeatherArchive) {
    const seed = stored.projectConfig(state, source => sampleTerrain(scene, source), readWaterSurface);
    if (!seed.ok) throw new Error(seed.message);
    close();
    active = { scene, field: service.open(seed.config, archive) };
  }

  return {
    close,
    restore,
    prepare(scene: FireScene, before: BrowserWorldState, after: BrowserWorldState,
      dirtySourceIds?: readonly string[]): FirePublication | undefined {
      if (!active && (before.fireWeatherState || after.fireWeatherState)) open(scene, before);
      if (active?.scene !== scene) return;
      const { field } = active;
      const snapshot = field.read();
      if (!snapshot) throw new Error('火源与天气场尚未准备好。');
      const projection = stored.projectDelta(before, after, snapshot.worldRevision, source => sampleTerrain(scene, source), dirtySourceIds);
      if (!projection.ok) throw new Error(projection.message);
      const prepared = field.prepare(projection.change);
      if (!prepared.ok) throw new Error('未能为当前世界版本准备火源与天气。' + prepared.reason);
      return { field: active, change: prepared.prepared };
    },
    publish(publication: FirePublication, simTick: number) {
      if (active !== publication.field || !active.field.publish(publication.change, simTick).ok) {
        throw new Error('火源与天气接纳时世界已变化。');
      }
    },
    read() { return active?.field.read() ?? null; },
    sampler() { return active?.field; },
    snapshot() { return active?.field.exportState(); },
    planEdit: stored.planEdit,
    planUndo: stored.planUndo,
  };
}
