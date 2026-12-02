import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { PhysicsWorldResource } from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { scenePlugin } from '@forgeax/engine/scene';
import type { ModuleDef } from '../src/contracts/kernel.ts';
import { bootstrap } from '../src/kernel/index.ts';

const fixedDelta = 1 / 60;

export async function createBrowserRuntime(canvas: HTMLCanvasElement, modules: readonly ModuleDef[]) {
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

  const forgeaxPhysics: ModuleDef = {
    id: 'forgeax-runtime',
    deterministic: true,
    install(context) {
      context.schedule({
        id: 'forgeax-world-step',
        phase: 'physics',
        run({ deltaSeconds }) { world.update(deltaSeconds).unwrap(); },
      });
    },
  };

  try {
    const kernel = await bootstrap([forgeaxPhysics, ...modules]);
    return {
      engine: { world, assets, renderer, physics },
      kernel,
      dispose() {
        try { kernel.dispose(); }
        finally {
          releasePhysics();
          renderer.dispose();
        }
      },
    };
  } catch (error) {
    releasePhysics();
    renderer.dispose();
    throw error;
  }
}
