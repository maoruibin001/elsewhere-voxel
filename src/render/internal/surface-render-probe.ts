import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, FixedTime, World } from '@forgeax/engine/ecs';
import { createBoxGeometry, createMeshBuilder } from '@forgeax/engine/geometry';
import { Camera, DirectionalLight, Materials, MeshFilter, MeshRenderer } from '@forgeax/engine/render';
import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import type { SurfaceAppearance, SurfaceEditPlan } from '../../contracts/services/material.ts';
import { SurfaceRenderService } from '../../contracts/services/surface-render.ts';
import type { Ref } from '../../contracts/world.ts';
import { bootstrap } from '../../kernel/index.ts';
import { module } from '../index.ts';

const width = 480;
const height = 270;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function native<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

async function hash(data: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
}

async function encode(rgba: Uint8Array<ArrayBuffer>) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  check(context, 'PNG encoder is unavailable');
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), width, height), 0, 0);
  return Array.from(new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()));
}

function region(pixels: Uint8Array, left: number, right: number) {
  const data = new Uint8Array((right - left) * (170 - 95) * 4);
  for (let y = 95; y < 170; y++) {
    data.set(pixels.subarray((y * width + left) * 4, (y * width + right) * 4), (y - 95) * (right - left) * 4);
  }
  return data;
}

/** Isolated native material transitions at two independently bound slots of the same entity. */
export async function startSurfaceRenderProbe() {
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
  const runtime = await bootstrap([module]);
  const session = runtime.read(SurfaceRenderService).bind({ world, assets });
  try {
    const worldId = 'isolated-surface-render';
    const part = (partId: string): Ref => ({ worldId, entityId: 'stone-and-metal', partId });
    const left = part('left'), right = part('right');
    const root: Ref = { worldId, entityId: left.entityId };
    const baseColor = assets.create(Materials.standard({ baseColor: [.25, .26, .29, 1], roughness: .76 })).unwrap();
    const newBase = assets.create(Materials.standard({ baseColor: [.13, .26, .11, 1], roughness: .7 })).unwrap();
    const box = createBoxGeometry(.95, .95, .95).unwrap();
    const position = box.attributes.position;
    check(position instanceof Float32Array, 'Authoring fixture requires floating-point positions');
    const section = (x: number, materialSlot: number) => ({ materialSlot, indices: box.indices!, attributes: {
      ...box.attributes, position: Float32Array.from(position, (value, index) => index % 3 === 0 ? value + x : value),
    } });
    const mesh = createMeshBuilder({ sections: [section(-.72, 0), section(.72, 1)],
      materialSlots: [{ slotName: 'left', sourceKey: 'left' }, { slotName: 'right', sourceKey: 'right' }] }).build().unwrap();
    const meshHandle = assets.create(mesh).unwrap();
    const visual = world.spawn({ component: Transform, data: {} }, { component: MeshFilter, data: { assetHandle: meshHandle } },
      { component: MeshRenderer, data: { materials: [baseColor, baseColor], preparePipelines: true } }).unwrap();
    const camera = world.spawn({ component: Transform, data: { pos: [0, 0, 3.8] } },
      { component: Camera, data: { fov: Math.PI / 3, aspect: width / height, projection: 0, antialias: 0,
        near: .05, far: 40, clearColor: [.04, .055, .08, 1] } }).unwrap();
    world.spawn({ component: DirectionalLight, data: { direction: [-.25, -.3, -.95], intensity: 3.5 } }).unwrap();
    world.update(1 / 60).unwrap();
    propagateTransforms(world).unwrap();
    const source = native(renderer.attach(world));
    const frameInput = { source, camera: { entityKey: camera } };

    async function ready() {
      const checks = [];
      for (let attempt = 0; attempt < 8; attempt++) {
        const receipt = native(renderer.draw(frameInput));
        if (receipt.presentation !== 'ready') {
          (await receipt.completed).unwrap();
          if (receipt.preparationCompleted) (await receipt.preparationCompleted).unwrap();
          continue;
        }
        (await receipt.completed).unwrap();
        const binding = renderer.inspect().meshMaterialBindings.find(row => row.entityKey === visual);
        const expected = world.get(visual, MeshRenderer).unwrap().materials;
        if (binding && expected.every((handle, index) => binding.bindings[index]?.handle === handle &&
          binding.residency[index]?.readiness === 'ready')) return receipt;
        checks.push({ frameId: receipt.frameId, expected, binding });
      }
      throw new Error(`The exact native materials did not reach a ready frame: ${JSON.stringify(checks)}`);
    }

    const first = await ready();
    const newMesh = assets.create(mesh).unwrap();
    const dynamic = renderer.prepareDynamicGeometryCandidates([{ world, entity: visual,
      meshHandle: newMesh, revision: 1, topologyRevision: 1 }]).unwrap();
    let preparing = true;
    const pipelines = renderer.prepareDynamicGeometryPipelines(dynamic).finally(() => { preparing = false; });
    while (preparing) await ready();
    (await pipelines).unwrap();
    const [admitted] = renderer.acceptDynamicGeometryCandidates(dynamic,
      { world, fixedStep: world.getResource(FixedTime).tick }).unwrap();
    check(admitted, 'The independent material-slot mesh could not enter dynamic geometry');
    const dynamicFrame = await ready();
    const meshReceipt = renderer.dynamicGeometryReceipt(admitted);
    check(meshReceipt && meshReceipt.frameId === dynamicFrame.frameId, 'Dynamic geometry and slot draw receipts disagree');
    const dynamicFrameId = meshReceipt.frameId;

    const stone: SurfaceAppearance = { preset: { id: 'stone-limestone', revision: 1 }, category: 'stone',
      tint: [.65, .58, .43], roughness: .8, metallic: 0, emissive: 0, normalStrength: .25, wetness: 0 };
    const brass: SurfaceAppearance = { ...stone, preset: { id: 'metal-brass', revision: 1 }, category: 'metal',
      tint: [.8, .52, .12], roughness: .3, metallic: 1 };
    const binding = (ref: Ref, slot: number, baseMaterial = baseColor) => ({ ref, entity: visual, slot, baseMaterial });
    const base = { worldId, sessionEpoch: 1, worldRevision: 0, bindings: [binding(left, 0), binding(right, 1)] };
    const plan = (changes: SurfaceEditPlan['changes'], version = 0): SurfaceEditPlan => ({
      scope: { worldId, sessionEpoch: 1, worldRevision: version, selectionToken: 'isolated-materials' }, changes,
    });

    const nativeMs: number[] = [];
    const normalSample = async (name: string, withPng = false) => {
      await ready();
      native(renderer.requestObservation!(['final-display']));
      const receipt = native(renderer.draw(frameInput));
      const observed = native(await renderer.observe(receipt, { include: ['final-display', 'draws'] }));
      const color = observed.observations?.find(value => value.domain === 'final-display');
      check(receipt.backendId === 'webgpu' && receipt.presentation === 'ready' && color &&
        color.metadata.frameId === receipt.frameId, 'Final display did not come from the ready native draw');
      const rgba = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        rgba.set(color.bytes.subarray(y * color.metadata.bytesPerRow, y * color.metadata.bytesPerRow + width * 4), y * width * 4);
      }
      if (color.metadata.format.startsWith('bgra')) {
        for (let i = 0; i < rgba.length; i += 4) [rgba[i], rgba[i + 2]] = [rgba[i + 2]!, rgba[i]!];
      }
      const found = renderer.inspect().meshMaterialBindings.find(row => row.entityKey === visual);
      const authored = world.get(visual, MeshRenderer).unwrap().materials;
      check(found && authored.every((handle, index) => found.bindings[index]?.handle === handle &&
        found.residency[index]?.readiness === 'ready'), 'Native slot bindings diverged from the submitted image');
      return { name, frameId: receipt.frameId, left: await hash(region(rgba, 155, 227)),
        right: await hash(region(rgba, 252, 324)), rgba: await hash(rgba), binding: found.bindings, draws: observed.draws,
        ...(withPng && { png: await encode(rgba) }) };
    };

    function change(input: Parameters<typeof session.present>[0]) {
      const start = performance.now();
      const result = session.present(input);
      nativeMs.push(performance.now() - start);
      check(result.ok, result.ok ? '' : result.message);
      return result.changedSlots;
    }

    async function run(show?: (name: string) => Promise<void>) {
      const stages: Awaited<ReturnType<typeof normalSample>>[] = [];
      async function save(name: string, withPng = false) {
        stages.push(await normalSample(name, withPng));
        if (withPng && show) await show(name);
      }
      await save('01-base', true);
      check(change({ ...base, preview: plan([{ ref: left, appearance: brass }]) }) === 1, 'Only the selected slot should change');
      await save('02-preview-brass', true);
      check(stages[1]!.left !== stages[0]!.left && stages[1]!.right === stages[0]!.right, 'Preview changed an unselected slot or no pixels');
      const stale = session.present({ ...base, preview: plan([{ ref: left, appearance: stone }], 1) });
      const invalid = session.present({ ...base, preview: plan([{ ref: left, appearance: { ...stone, metallic: 2 } }]) });
      check(!stale.ok && stale.reason === 'STALE_SCOPE' && !invalid.ok && invalid.reason === 'INVALID_BINDING', 'Invalid plans must not write');
      await save('03-rejected-keeps-preview');
      check(stages[2]!.rgba === stages[1]!.rgba, 'Rejected plan changed pixels');
      change(base);
      await save('04-cancel', true);
      check(stages[3]!.rgba === stages[0]!.rgba, 'Cancelling did not restore all original pixels');

      const committed = { worldId, worldRevision: 1, read: (ref: Ref) => ref.partId === 'left' ? brass : null };
      const saved = { ...base, worldRevision: 1, committed };
      change(saved);
      await save('05-commit-brass', true);
      check(stages[4]!.rgba === stages[1]!.rgba, 'Committed material did not match its preview');

      const rootPlan = (overrides: Partial<SurfaceAppearance>) => plan([
        { ref: root, appearance: { ...stone, ...overrides } }, { ref: left, appearance: brass },
      ], 1);
      change({ ...saved, preview: rootPlan({}) });
      await save('06-root-and-part', true);
      check(stages[5]!.left === stages[4]!.left && stages[5]!.right !== stages[4]!.right, 'Part preview must take precedence over the root');
      const variants: readonly (readonly [string, Partial<SurfaceAppearance>])[] = [
        ['tint', { tint: [.14, .24, .66] }], ['roughness', { roughness: .13 }], ['metallic', { metallic: .9 }],
        ['emissive', { emissive: 2.7 }], ['normalStrength', { normalStrength: 1.6 }], ['wetness', { wetness: .85 }],
      ];
      for (const [name, values] of variants) {
        change({ ...saved, preview: rootPlan(values) });
        const stage = await normalSample(name);
        check(stage.left === stages[5]!.left && stage.right !== stages[5]!.right, `Native surface parameter did not change its own pixels: ${name}`);
        stages.push(stage);
      }

      world.set(visual, MeshRenderer, { materials: [newBase, baseColor] }).unwrap();
      change({ ...saved, bindings: [binding(left, 0, newBase), binding(right, 1)] });
      await save('07-rebased-commit', true);
      check(stages.at(-1)!.rgba === stages[4]!.rgba, 'Refresh did not reapply persisted surface over new base');
      change({ ...base, worldRevision: 2, bindings: [binding(left, 0, newBase), binding(right, 1)] });
      await save('08-restore-new-base', true);
      check(stages.at(-1)!.left !== stages[0]!.left && stages.at(-1)!.right === stages[0]!.right, 'Removing material did not reveal the new base');
      return { nativeMs, dimensions: { width, height }, firstFrame: first.frameId,
        dynamic: { frameId: dynamicFrameId, materialSlots: mesh.materialSlots.map(slot => slot.slotName),
          submeshes: mesh.submeshes.map(draw => draw.materialSlot) }, stages, stale, invalid };
    }

    return { run, dispose() { session.dispose(); runtime.dispose(); renderer.dispose(); } };
  } catch (error) {
    session.dispose();
    runtime.dispose();
    renderer.dispose();
    throw error;
  }
}
