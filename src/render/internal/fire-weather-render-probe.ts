import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, type EntityHandle, World } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import {
  Camera, DEFAULT_STANDARD_PROFILE, DirectionalLight, Instances, Materials, MeshFilter, MeshRenderer, resolveVisibleSurface,
} from '@forgeax/engine/render';
import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import { FireWeatherRenderService } from '../../contracts/services/fire-weather-render.ts';
import type { FireWeatherSession } from '../../contracts/services/fire-weather.ts';
import type { Vec3 } from '../../contracts/world.ts';
import { bootstrap } from '../../kernel/index.ts';
import { module } from '../index.ts';
import { instanceStride } from './fire-weather-visuals.ts';

const width = 640, height = 360;
const focus: Vec3 = [0, .4, 2];

function native<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/** An isolated native viewport driven only by the calling fixture's real field. */
export async function openFireWeatherRenderProbe(field: FireWeatherSession, seed: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  document.body.append(canvas);
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const assets = new AssetRegistry();
  for (const { kind, decoder } of defaultAssetDecoderContributions) {
    assets.installDecoder(kind as Parameters<typeof assets.installDecoder>[0], decoder);
  }
  world.bindAssets(assets).unwrap();
  const renderer = (await createRenderer(canvas, { renderBackend: 'webgpu' }, {
    shaderManifestUrl: '/shaders/manifest.json',
  })).unwrap();
  native(renderer.setProfile({ ...DEFAULT_STANDARD_PROFILE, renderPath: 'deferred', visibleSurface: true }));
  const runtime = await bootstrap([module]);
  const weather = runtime.read(FireWeatherRenderService).bind({ world, assets }, field, seed);
  const disposal = () => { try { weather.dispose(); } finally { runtime.dispose(); renderer.dispose(); } };
  try {
    const ground = assets.create(createBoxGeometry(18, .25, 18).unwrap()).unwrap();
    const grass = assets.create(Materials.standard({ baseColor: [.16, .27, .105, 1], roughness: .94 })).unwrap();
    world.spawn({ component: Transform, data: { pos: [0, -.125, 0] } },
      { component: MeshFilter, data: { assetHandle: ground } },
      { component: MeshRenderer, data: { materials: [grass], preparePipelines: true } }).unwrap();
    const pitch = -.32 / 2;
    const camera = world.spawn({ component: Transform, data: { pos: [0, 2, 5.5], quat: [Math.sin(pitch), 0, 0, Math.cos(pitch)] } },
      { component: Camera, data: { fov: Math.PI / 3, aspect: width / height, projection: 0, antialias: 0,
        near: .08, far: 36, clearColor: [.16, .24, .33, 1] } }).unwrap();
    world.spawn({ component: DirectionalLight, data: { direction: [-.2, -.8, -.5], intensity: 3.3 } }).unwrap();
    world.update(1 / 60).unwrap();
    propagateTransforms(world).unwrap();
    const input = { source: native(renderer.attach(world)), camera: { entityKey: camera } };
    const domains = ['final-display', 'visible-surface'] as const;

    async function read() {
      const started = performance.now();
      const update = weather.sync(focus);
      const syncMs = performance.now() - started;
      if (!update.ok) throw new Error(update.message);
      propagateTransforms(world).unwrap();
      const bindings = weather.bindings();
      for (let draw = 0; draw < 16; draw++) {
        const warm = native(renderer.draw(input));
        native(await warm.completed);
        if (warm.preparationCompleted) native(await warm.preparationCompleted);
        if (warm.presentation !== 'ready') continue;
        native(renderer.requestObservation!(domains));
        const receipt = native(renderer.draw(input));
        const result = native(await renderer.observe(receipt, { include: domains }));
        const color = result.observations?.find(row => row.domain === 'final-display');
        const visible = result.observations?.find(row => row.domain === 'visible-surface');
        if (!color || !visible || color.metadata.frameId !== receipt.frameId || visible.metadata.frameId !== receipt.frameId ||
          receipt.backendId !== 'webgpu' || receipt.presentation !== 'ready') throw new Error('Weather did not use one native submitted frame');
        const pixels = new Map(bindings.map(row => [row.entity, 0]));
        const entities = new Map<number, number>();
        const source = new DataView(visible.bytes.buffer, visible.bytes.byteOffset, visible.bytes.byteLength);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const offset = y * visible.metadata.bytesPerRow + x * 16;
            const row = source.getUint32(offset, true);
            if (row === 0) continue;
            let entity = entities.get(row);
            if (entity === undefined) {
              entity = resolveVisibleSurface(visible, row, source.getUint32(offset + 4, true)).unwrap()?.entityKey ?? -1;
              entities.set(row, entity);
            }
            const count = pixels.get(entity);
            if (count !== undefined) pixels.set(entity, count + 1);
          }
        }
        const instances = bindings.map(binding => {
          const matrices = world.get(binding.entity as EntityHandle, Instances).unwrap().transforms;
          let activeRows = 0;
          for (let offset = 0; offset < matrices.length; offset += instanceStride) if (matrices[offset] !== 0) activeRows++;
          return { ...binding, activeRows, coveredPixels: pixels.get(binding.entity), firstDirectionX: matrices[4], firstDirectionZ: matrices[6] };
        });
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(color.bytes)));
        return { ...update, syncMs, frameId: receipt.frameId, colorHash: [...digest].map(value => value.toString(16).padStart(2, '0')).join(''), instances };
      }
      throw new Error('The weather viewport was not ready after 16 draws');
    }
    async function drawMotion() {
      const update = weather.sync(focus);
      if (!update.ok) throw new Error(update.message);
      propagateTransforms(world).unwrap();
      const receipt = native(renderer.draw(input));
      native(await receipt.completed);
    }
    return { read, drawMotion, dispose: disposal };
  } catch (error) {
    disposal();
    throw error;
  }
}
