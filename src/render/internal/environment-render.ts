import type { EntityHandle } from '@forgeax/engine/ecs';
import {
  Atmosphere, CAMERA_EXPOSURE_MODE_MANUAL, Camera, DirectionalLight, Fog, FogModeValue, TONEMAP_LINEAR, TONEMAP_NONE,
} from '@forgeax/engine/render';
import { Transform } from '@forgeax/engine/scene';
import type {
  EnvironmentRenderHost, EnvironmentRenderService, EnvironmentRenderSnapshot,
} from '../../contracts/services/environment.ts';
import type { WorldStoreFailure } from '../../contracts/services/world.ts';
import type { EnvironmentState } from '../../contracts/world.ts';
import { environmentFogDensityAtZero, environmentFogFalloff, normalizeEnvironmentState } from '../../kernel/index.ts';

function failure(reason: string, message: string): WorldStoreFailure {
  return { ok: false, reason, message };
}

const presets = Object.freeze(([
  { id: 'daylight', name: '日光', environment: {
    preset: 'daylight', sky: 'atmosphere', sunAzimuth: 0.7, sunElevation: 0.95, sunIntensity: 3.5, sunColor: [1, 0.96, 0.9],
    fog: { density: 0, height: 0 }, exposure: 0,
  } },
  { id: 'golden-hour', name: '黄昏', environment: {
    preset: 'golden-hour', sky: 'atmosphere', sunAzimuth: 1.5, sunElevation: 0.22, sunIntensity: 2, sunColor: [1, 0.55, 0.23],
    fog: { density: 0.018, height: 1, color: [0.56, 0.31, 0.19] }, exposure: -0.25,
  } },
  { id: 'night', name: '夜晚', environment: {
    preset: 'night', sky: 'atmosphere', sunAzimuth: 2.3, sunElevation: -0.35, sunIntensity: 0.18, sunColor: [0.39, 0.53, 0.93],
    fog: { density: 0.01, height: 0, color: [0.12, 0.17, 0.36] }, exposure: -1.5,
  } },
  { id: 'dense-fog', name: '浓雾', environment: {
    preset: 'dense-fog', sky: 'atmosphere', sunAzimuth: 0.9, sunElevation: 0.55, sunIntensity: 1.4, sunColor: [0.88, 0.9, 0.94],
    fog: { density: 0.065, height: 2.5, color: [0.74, 0.78, 0.82] }, exposure: -0.1,
  } },
  { id: 'capture-neutral', name: '采集中性光', environment: {
    preset: 'capture-neutral', sky: 'atmosphere', sunAzimuth: 0.785398, sunElevation: 0.85, sunIntensity: 3.0, sunColor: [1, 1, 1],
    fog: { density: 0, height: 0 }, exposure: 0,
  } },
] satisfies ReturnType<EnvironmentRenderService['presets']>).map(preset => Object.freeze({ ...preset,
  environment: normalizeEnvironmentState(preset.environment)!,
})));

function nativeEnvironment({ world, sun, camera }: EnvironmentRenderHost) {
  function lightFields() {
    const current = world.get(sun, DirectionalLight).unwrap();
    return {
      direction: [current.direction[0]!, current.direction[1]!, current.direction[2]!] as [number, number, number],
      color: [current.color[0]!, current.color[1]!, current.color[2]!] as [number, number, number],
      intensity: current.intensity,
      castShadow: current.castShadow,
      cascadeCount: current.cascadeCount,
      splitLambda: current.splitLambda,
      cascadeBlend: current.cascadeBlend,
      mapSize: current.mapSize,
      depthBias: current.depthBias,
      normalBias: current.normalBias,
      shadowDistance: current.shadowDistance,
      shadowFilter: current.shadowFilter,
      shadowAngularRadius: current.shadowAngularRadius,
      maxPenumbraTexels: current.maxPenumbraTexels,
      contactShadowLength: current.contactShadowLength,
      sourceAngle: current.sourceAngle,
    };
  }

  function exposureFields() {
    const current = world.get(camera, Camera).unwrap();
    return { exposure: current.exposure, exposureMode: current.exposureMode, tonemap: current.tonemap };
  }

  const originalLight = lightFields();
  const originalExposure = exposureFields();
  let atmosphere: EntityHandle | undefined;
  const fog = world.spawn({ component: Fog, data: { density: 0 } }).unwrap();

  function fogFields() {
    const current = world.get(fog, Fog).unwrap();
    return { color: [current.color[0]!, current.color[1]!, current.color[2]!] as [number, number, number],
      density: current.density, mode: current.mode, heightFalloff: current.heightFalloff, maxOpacity: current.maxOpacity };
  }

  return {
    apply(environment: EnvironmentState): WorldStoreFailure | null {
      let created: EntityHandle | undefined;
      let rollback: (() => void) | undefined;
      try {
        const light = lightFields();
        const previousFog = fogFields();
        const exposure = exposureFields();
        rollback = () => {
          world.set(sun, DirectionalLight, light).unwrap();
          world.set(fog, Fog, previousFog).unwrap();
          world.set(camera, Camera, exposure).unwrap();
        };
        if (environment.sky === 'atmosphere' && atmosphere === undefined) {
          created = world.spawn({ component: Transform, data: { pos: [0, 0, 0] } },
            { component: Atmosphere, data: { backgroundOnly: true } }).unwrap();
        }
        const { sunAzimuth, sunElevation } = environment;
        const horizontal = Math.cos(sunElevation);
        world.set(sun, DirectionalLight, {
          ...light,
          direction: [-Math.cos(sunAzimuth) * horizontal, -Math.sin(sunElevation), -Math.sin(sunAzimuth) * horizontal],
          color: [...(environment.sunColor ?? originalLight.color)], intensity: environment.sunIntensity ?? originalLight.intensity,
        }).unwrap();
        world.set(fog, Fog, { mode: FogModeValue.exp, color: [...(environment.fog.color ?? [0.5, 0.6, 0.7])],
          density: environmentFogDensityAtZero(environment.fog), heightFalloff: environmentFogFalloff(environment.fog), maxOpacity: 1 }).unwrap();
        // The fixed renderer applies the exposure multiplier only when a tone map is active.
        const tonemap = originalExposure.tonemap === TONEMAP_NONE && environment.exposure !== 0 ? TONEMAP_LINEAR : originalExposure.tonemap;
        world.set(camera, Camera, { exposure: 2 ** environment.exposure, exposureMode: CAMERA_EXPOSURE_MODE_MANUAL, tonemap }).unwrap();
        if (environment.sky === 'clear' && atmosphere !== undefined) {
          world.despawn(atmosphere).unwrap();
          atmosphere = undefined;
        } else if (created !== undefined) atmosphere = created;
        return null;
      } catch {
        try {
          if (created !== undefined) world.despawn(created).unwrap();
          rollback?.();
        } catch {
          return failure('PUBLISH_REJECTED', '环境无法恢复到上一帧，请重新加载当前场景。');
        }
        return failure('PUBLISH_REJECTED', '渲染器未能应用此环境。');
      }
    },

    dispose() {
      if (atmosphere !== undefined) world.despawn(atmosphere);
      world.despawn(fog);
      world.set(sun, DirectionalLight, originalLight);
      world.set(camera, Camera, originalExposure);
    },
  };
}

export const environmentRender: EnvironmentRenderService = {
  presets: () => presets,
  bind(host, initial) {
    const initialState = normalizeEnvironmentState(initial);
    if (!initialState) throw new TypeError('Invalid initial render environment');
    const native = nativeEnvironment(host);
    const failed = native.apply(initialState);
    if (failed) {
      native.dispose();
      throw new Error(failed.message);
    }
    let snapshot: EnvironmentRenderSnapshot = Object.freeze({ committed: initialState, visible: initialState, previewRevision: null });
    let revision = 0;
    let disposed = false;
    const closed = failure('NOT_READY', '环境预览已结束。');

    function set(committed: EnvironmentState, visible: EnvironmentState, previewRevision: number | null) {
      const failed = native.apply(visible);
      if (failed) return failed;
      snapshot = Object.freeze({ committed, visible, previewRevision });
      return { ok: true as const, snapshot };
    }

    function previewState(environment: EnvironmentState) {
      if (disposed) return closed;
      const next = normalizeEnvironmentState(environment);
      if (!next) return failure('INVALID_INPUT', '环境参数无效或超出可渲染范围。');
      const result = set(snapshot.committed, next, revision + 1);
      if (result.ok) revision++;
      return result;
    }

    return {
      read: () => snapshot,
      preview(patch) {
        if (disposed) return closed;
        if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
            (Object.hasOwn(patch, 'fog') && (!patch.fog || typeof patch.fog !== 'object' || Array.isArray(patch.fog)))) {
          return failure('INVALID_INPUT', '缺少有效的环境参数。');
        }
        const selected = presets.find(preset => preset.id === patch.preset);
        if (patch.preset !== undefined && patch.preset !== 'custom' && patch.preset !== snapshot.visible.preset && !selected) {
          return failure('PRESET_NOT_FOUND', '所选环境预设不存在。');
        }
        const baseline = selected?.environment ?? snapshot.visible;
        return previewState({ ...baseline, ...patch, fog: { ...baseline.fog, ...patch.fog } });
      },
      previewState,
      cancel() {
        if (disposed) return closed;
        if (snapshot.previewRevision === null) return { ok: true, snapshot };
        return set(snapshot.committed, snapshot.committed, null);
      },
      prepareCommit(expectedPreviewRevision) {
        if (disposed) return closed;
        if (snapshot.previewRevision === null || snapshot.previewRevision !== expectedPreviewRevision) {
          return failure('CONFLICT', '环境预览已经变化，请重新确认。');
        }
        return { ok: true, environment: snapshot.visible };
      },
      syncCommitted(environment) {
        if (disposed) return closed;
        const next = normalizeEnvironmentState(environment);
        if (!next) return failure('INVALID_INPUT', '存档的环境参数无效。');
        return set(next, next, null);
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        native.dispose();
      },
    };
  },
};
