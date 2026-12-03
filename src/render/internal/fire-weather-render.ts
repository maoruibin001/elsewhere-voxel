import type { EntityHandle } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import { Instances, Materials, MeshFilter, MeshRenderer, Visibility, VisibilityStateValue } from '@forgeax/engine/render';
import { Transform } from '@forgeax/engine/scene';
import type { AssetHandle } from '@forgeax/engine/types';
import type {
  FireWeatherRenderBinding, FireWeatherRenderFrame, FireWeatherRenderService,
} from '../../contracts/services/fire-weather-render.ts';
import type { FireSourceSample } from '../../contracts/services/fire-weather.ts';
import type { Vec3 } from '../../contracts/world.ts';
import { createGroundFlameMesh, createInstanceRows, createRainDrops, fireCells, fireSide, rainLimit, setFireCell } from './fire-weather-visuals.ts';

type Material = AssetHandle<'material'>;
type Mesh = AssetHandle<'mesh'>;

interface Visual {
  readonly binding: FireWeatherRenderBinding & { readonly entity: EntityHandle };
  readonly rows: Float32Array;
  visible: boolean;
}

interface FireVisual extends Visual {
  readonly origin: [number, number, number];
  observedTick: number;
}

class StaleFireRead extends Error {}

const center = Math.floor(fireSide / 2);

export const fireWeatherRender: FireWeatherRenderService = {
  bind({ world, assets }, field, seed) {
    if (!Number.isSafeInteger(seed)) throw new RangeError('Weather rendering requires a deterministic integer seed');
    const fire = new Map<string, FireVisual>();
    const particles = createRainDrops(seed);
    const focus: [number, number, number] = [0, 0, 0];
    const sample: FireSourceSample = { simTick: 0, worldRevision: 0, xMeters: 0, zMeters: 0, groundMeters: 0,
      present: false, burning: false, waterCovered: false };
    let flameMesh: Mesh | undefined, rainMesh: Mesh | undefined;
    let flameOuter: Material | undefined, flameCore: Material | undefined, rainMaterial: Material | undefined;
    let rain: Visual | undefined;
    let lastFrame: FireWeatherRenderFrame | undefined;
    let closed = false;

    function spawn(id: string, semanticClass: FireWeatherRenderBinding['semanticClass'], mesh: Mesh,
      materials: Material[], count: number): Visual {
      const rows = createInstanceRows(count);
      const entity = world.spawn({ component: Transform, data: {} }, { component: MeshFilter, data: { assetHandle: mesh } },
        { component: MeshRenderer, data: { materials, preparePipelines: true } }, { component: Instances, data: { transforms: rows } },
        { component: Visibility, data: { state: VisibilityStateValue.hidden } }).unwrap();
      return { binding: Object.freeze({ entity, instanceId: id, partId: id + '/visible', semanticClass }), rows, visible: false };
    }

    function setVisible(visual: Visual, visible: boolean) {
      if (visual.visible === visible) return false;
      world.set(visual.binding.entity, Visibility, {
        state: visible ? VisibilityStateValue.visible : VisibilityStateValue.hidden,
      }).unwrap();
      visual.visible = visible;
      return true;
    }

    function hide() {
      if (rain) setVisible(rain, false);
      for (const visual of fire.values()) setVisible(visual, false);
      lastFrame = undefined;
    }

    function flame(id: string): FireVisual {
      const previous = fire.get(id);
      if (previous) return previous;
      flameMesh ??= assets.create(createGroundFlameMesh()).unwrap();
      flameOuter ??= assets.create(Materials.standard({ baseColor: [.46, .045, .005, 1], roughness: .92,
        emissive: [1, .105, .008], emissiveIntensity: 1.2 })).unwrap();
      flameCore ??= assets.create(Materials.standard({ baseColor: [.7, .23, .016, 1], roughness: .88,
        emissive: [1, .49, .042], emissiveIntensity: 1.8 })).unwrap();
      const next: FireVisual = { ...spawn('fire/' + id, 'environment/fire', flameMesh, [flameOuter, flameCore], fireCells),
        origin: [0, 0, 0], observedTick: -1 };
      fire.set(id, next);
      return next;
    }

    function rainVisual() {
      if (rain) return rain;
      rainMesh ??= assets.create(createBoxGeometry(.017, .36, .017).unwrap()).unwrap();
      rainMaterial ??= assets.create(Materials.standard({ baseColor: [.19, .34, .56, 1], roughness: .32,
        emissive: [.18, .33, .55], emissiveIntensity: .35 })).unwrap();
      rain = spawn('weather/rain', 'environment/rain', rainMesh, [rainMaterial], rainLimit);
      return rain;
    }

    function readCell(id: string, x: number, z: number, tick: number, revision: number): void {
      if (!field.sampleSource(id, x, z, sample) || sample.simTick !== tick || sample.worldRevision !== revision) {
        throw new StaleFireRead('渲染期间火格读回版本已变化。');
      }
    }

    function refreshFire(id: string, count: number, tick: number, revision: number): boolean {
      if (count === 0) {
        const visual = fire.get(id);
        if (!visual) return false;
        visual.observedTick = tick;
        return setVisible(visual, false);
      }
      const visual = flame(id);
      visual.observedTick = tick;
      readCell(id, center, center, tick, revision);
      const ox = sample.xMeters, oy = sample.groundMeters, oz = sample.zMeters;
      readCell(id, center + 1, center, tick, revision);
      const width = (sample.xMeters - ox) * .92;
      if (![ox, oy, oz, width].every(Number.isFinite) || width <= 0) throw new StaleFireRead('火格的原生位置或间距无效。');
      const originMoved = ox !== visual.origin[0] || oy !== visual.origin[1] || oz !== visual.origin[2];
      if (originMoved) {
        visual.origin[0] = ox;
        visual.origin[1] = oy;
        visual.origin[2] = oz;
        world.set(visual.binding.entity, Transform, { pos: visual.origin }).unwrap();
      }
      let changed = false, active = 0;
      for (let z = 0, index = 0; z < fireSide; z++) {
        for (let x = 0; x < fireSide; x++, index++) {
          readCell(id, x, z, tick, revision);
          const burning = sample.present && sample.burning && !sample.waterCovered;
          if (burning) {
            active++;
            changed = setFireCell(visual.rows, index, width, sample.xMeters - ox, sample.groundMeters - oy + .012, sample.zMeters - oz) || changed;
          } else {
            changed = setFireCell(visual.rows, index, 0, 0, 0, 0) || changed;
          }
        }
      }
      if (active !== count) throw new StaleFireRead('活动火格和同拍汇总不匹配。');
      if (changed) world.setArrayRange(visual.binding.entity, Instances, 'transforms', 0, visual.rows).unwrap();
      return setVisible(visual, true) || changed || originMoved;
    }

    return {
      sync(focusMeters) {
        if (closed) return { ok: false, reason: 'NO_FIELD', message: '雨火场景已关闭。' };
        if (!focusMeters || focusMeters.length !== 3 || !focusMeters.every(Number.isFinite)) {
          hide();
          return { ok: false, reason: 'INVALID_FOCUS', message: '当前玩家位置无法用于雨带展示。' };
        }
        const state = field.read();
        if (!state) {
          hide();
          return { ok: false, reason: 'NO_FIELD', message: '当前场景没有可读的权威天气。' };
        }
        const { simTick, worldRevision, weather } = state;
        if (lastFrame && (simTick < lastFrame.simTick || worldRevision < lastFrame.worldRevision)) {
          hide();
          return { ok: false, reason: 'STALE_FIELD', message: '权威场的版本早于已经呈现的帧。' };
        }
        const updated = lastFrame?.simTick !== simTick || lastFrame.worldRevision !== worldRevision;
        const moved = focus[0] !== focusMeters[0] || focus[1] !== focusMeters[1] || focus[2] !== focusMeters[2];
        if (!updated && !moved && lastFrame) return { ok: true, changed: false, frame: lastFrame };
        try {
          let changed = false;
          let burningCells = lastFrame?.burningCells ?? 0;
          if (updated) {
            burningCells = 0;
            for (const { id, burningCells: count } of state.sources) {
              burningCells += count;
              changed = refreshFire(id, count, simTick, worldRevision) || changed;
            }
            for (const [id, visual] of fire) {
              if (visual.observedTick === simTick) continue;
              world.despawn(visual.binding.entity).unwrap();
              fire.delete(id);
              changed = true;
            }
          }
          const rainDrops = weather.rainRate <= .001 ? 0 : Math.min(rainLimit, Math.ceil(weather.rainRate * rainLimit));
          if (rainDrops > 0) {
            const visual = rainVisual();
            particles(visual.rows, rainDrops, simTick, focusMeters, weather.windSpeedMetersPerSecond, weather.windYawDegrees);
            world.setArrayRange(visual.binding.entity, Instances, 'transforms', 0, visual.rows).unwrap();
            setVisible(visual, true);
            changed = true;
          } else if (rain) changed = setVisible(rain, false) || changed;
          focus[0] = focusMeters[0];
          focus[1] = focusMeters[1];
          focus[2] = focusMeters[2];
          lastFrame = { simTick, worldRevision, weather, burningCells, rainDrops };
          return { ok: true, changed, frame: lastFrame };
        } catch (error) {
          hide();
          return { ok: false, reason: error instanceof StaleFireRead ? 'STALE_FIELD' : 'RENDER_FAILED',
            message: error instanceof Error ? error.message : '无法更新雨火原生画面。' };
        }
      },
      bindings() {
        const bindings: FireWeatherRenderBinding[] = [];
        for (const visual of fire.values()) if (visual.visible) bindings.push(visual.binding);
        if (rain?.visible) bindings.push(rain.binding);
        return bindings;
      },
      dispose() {
        if (closed) return;
        closed = true;
        for (const visual of fire.values()) world.despawn(visual.binding.entity).unwrap();
        if (rain) world.despawn(rain.binding.entity).unwrap();
        for (const handle of [flameMesh, rainMesh, flameOuter, flameCore, rainMaterial]) {
          if (handle !== undefined) assets.release(handle).unwrap();
        }
        fire.clear();
        rain = undefined;
        lastFrame = undefined;
      },
    };
  },
};
