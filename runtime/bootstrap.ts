import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, defineSystem, FixedTime, FixedUpdate, World } from '@forgeax/engine/ecs';
import { PhysicsWorldResource } from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { scenePlugin } from '@forgeax/engine/scene';

const fixedDelta = 1 / 60;

export async function createAppContext(canvas: HTMLCanvasElement) {
  const world = new World({ time: { fixedDeltaSeconds: fixedDelta, fixedCatchUp: 'substeps' } });
  await createWorldContext(world, [scenePlugin()]);
  const assets = new AssetRegistry();
  for (const { kind, decoder } of defaultAssetDecoderContributions) {
    // SDK declares its registered decoder keys without the AssetKind brand.
    assets.installDecoder(kind as Parameters<typeof assets.installDecoder>[0], decoder);
  }
  world.bindAssets(assets).unwrap();

  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);

  const renderer = (await createRenderer(canvas, { renderBackend: 'webgpu' }, {
    shaderManifestUrl: '/shaders/manifest.json',
  })).unwrap();
  const releasePhysics = registerPhysicsSystems(world);

  const fixedUpdates = new Set<(tick: { simTick: number; deltaSeconds: number }) => void>();
  world.addSystem(FixedUpdate, defineSystem({
    name: 'runtime.FixedUpdate',
    queries: [],
    fn() {
      const { tick, delta } = world.getResource(FixedTime);
      for (const update of [...fixedUpdates]) update({ simTick: tick, deltaSeconds: delta });
    },
  })).unwrap();

  return {
    engine: { world, assets, renderer, physics },
    logger: console,
    onFixedUpdate(update: (tick: { simTick: number; deltaSeconds: number }) => void) {
      fixedUpdates.add(update);
      return () => { fixedUpdates.delete(update); };
    },
    stepFixed() { world.update(fixedDelta).unwrap(); },
    dispose() {
      fixedUpdates.clear();
      releasePhysics();
      renderer.dispose();
    },
  };
}
