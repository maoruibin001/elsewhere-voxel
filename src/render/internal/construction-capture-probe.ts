import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import { Camera, DirectionalLight, Materials, MeshFilter, MeshRenderer, resolveVisibleSurface } from '@forgeax/engine/render';
import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { propagateTransforms, scenePlugin, Transform } from '@forgeax/engine/scene';
import type { FrameMetadata } from '../../contracts/capture.ts';
import type { ConstructionPhase } from '../../contracts/services/presenter.ts';
import type { ConstructionCaptureBinding } from '../../contracts/services/render.ts';
import type { Aabb } from '../../contracts/world.ts';
import { createForgeaxAttachmentCapture, type ForgeaxAttachmentSample } from '../forgeax-attachments.ts';
import { createConstructionCaptureGeometry } from './construction-capture-geometry.ts';
import { decodeHalf } from './motion-readback.ts';

function check(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}

function pixelData(sample: ForgeaxAttachmentSample, x: number, y: number) {
  const { visible, depth, rgb, temporal, projectionMatrix } = sample;
  const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const location = y * visible.metadata.bytesPerRow + x * 16;
  const visibleView = view(visible.bytes);
  const row = visibleView.getUint32(location, true);
  const primitive = visibleView.getUint32(location + 4, true);
  const coverage = visibleView.getUint32(location + 12, true) & 1;
  const surface = row === 0 ? undefined : resolveVisibleSurface(visible, row, primitive).unwrap();
  check(coverage === Number(Boolean(surface)), 'Visibility coverage did not resolve to a native row');
  const raw = view(depth.bytes).getFloat32(y * depth.metadata.bytesPerRow + x * 4, true);
  const metres = raw === 0 ? 0 : -(projectionMatrix[14] - raw * projectionMatrix[15]) /
    (raw * projectionMatrix[11] - projectionMatrix[10]);
  const flow = view(temporal.bytes);
  const offset = y * temporal.metadata.bytesPerRow + x * 8;
  return { x, y, surface, normalWord: visibleView.getUint32(location + 8, true) & 0x00ffffff, metres,
    rgb: Array.from(rgb.bytes.subarray(y * rgb.metadata.bytesPerRow + x * 4, y * rgb.metadata.bytesPerRow + x * 4 + 3)),
    motion: { u: decodeHalf(flow.getUint16(offset, true)), v: decodeHalf(flow.getUint16(offset + 2, true)),
      logDepth: decodeHalf(flow.getUint16(offset + 4, true)), reactive: decodeHalf(flow.getUint16(offset + 6, true)) } };
}

/** Original, bounded browser fixture. Four adjacent submissions after one baseline preparation. */
export async function runConstructionCaptureProbe(candidateId: string, includeOriginals = false) {
  const width = 480;
  const height = 270;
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
  const capture = createForgeaxAttachmentCapture({ width, height });
  const renderer = (await createRenderer(canvas, capture.rendererOptions, { shaderManifestUrl: '/shaders/manifest.json' })).unwrap();
  const captureGeometry = createConstructionCaptureGeometry({ world, assets });
  const receipts: { frameId: number; editorAssistance: boolean }[] = [];
  const unlisten = renderer.subscribe(event => {
    if (event.kind === 'frame-submitted') receipts.push({ frameId: event.receipt.frameId, editorAssistance: Boolean(event.receipt.editorAssistance) });
  });
  try {
    const camera = world.spawn(
      { component: Transform, data: { pos: [0, 1.5, 7] } },
      { component: Camera, data: { fov: Math.PI / 3, aspect: width / height, projection: 0,
        antialias: 0, near: .1, far: 50, clearColor: [.08, .14, .26, 1] } },
    ).unwrap();
    const seedMesh = assets.create(createBoxGeometry(1, 1, 1).unwrap()).unwrap();
    const seedMaterial = assets.create(Materials.standard({ baseColor: [.76, .15, .03, 1], roughness: .8 })).unwrap();
    const reference = world.spawn(
      { component: Transform, data: { pos: [2.2, 1.5, 0] } },
      { component: MeshFilter, data: { assetHandle: seedMesh } },
      { component: MeshRenderer, data: { materials: [seedMaterial], preparePipelines: true } },
    ).unwrap();
    world.spawn({ component: DirectionalLight, data: { direction: [-.2, -.8, -.6], intensity: 3 } }).unwrap();
    const attached = renderer.attach(world);
    if (!attached.ok) throw attached.error;
    const source = attached.value;
    const bound = capture.bind({ renderer, world, camera, source, canvas, prepare: () => propagateTransforms(world).unwrap() });
    const bounds: Aabb = { min: [-7, 0, 0], max: [7, 12, 2] };
    const module = { moduleId: 'passage', bounds, progress: 0, startTick: null, finishTick: null };
    const view = { planId: 'capture-fixture', phase: 'preview' as ConstructionPhase, tick: 0, bounds, modules: [module] };
    const lease = captureGeometry.open(view, [0, 0, 0]);
    lease.setModuleBoxes(module.moduleId, [
      { min: [-7, 0, 0], max: [-3, 9, 2] },
      { min: [3, 0, 0], max: [7, 9, 2] },
      { min: [-7, 9, 0], max: [7, 12, 2] },
    ]);
    function frame(simTick: number): FrameMetadata {
      return { candidateId, episodeId: 'D3-capture-geometry-probe', frameId: simTick / 2, simTick, worldRevision: 0, width, height };
    }
    const warmup = await bound.warmup(frame(0), { timeoutMs: 12_000 });
    async function sample(simTick: number, phase: ConstructionPhase, progress: number) {
      view.phase = phase;
      view.tick = simTick;
      module.progress = progress;
      lease.sync();
      const bindings = lease.bindings();
      const result = await bound.sample(frame(simTick));
      check(receipts.at(-1)?.frameId === result.receipt.frameId && !receipts.at(-1)?.editorAssistance, 'The observed draw included EditorAssistance');
      return { result, bindings, phase };
    }
    const baseline = await sample(2, 'preview', 0);
    const half = await sample(4, 'building', .5);
    const full = await sample(6, 'completed', 1);
    const cancelled = await sample(8, 'cancelled', 1);
    const samples = [baseline, half, full, cancelled];
    check(samples.every(({ result }, i) => result.receipt.frameId === warmup.receipt.frameId + i + 1), 'Sample did not immediately follow the prior native draw');

    const baselineLeft = pixelData(baseline.result, 195, 154);
    const halfLeft = pixelData(half.result, 195, 154);
    const fullLeft = pixelData(full.result, 195, 154);
    const completedTop = pixelData(full.result, 240, 92);
    const staticBox = pixelData(full.result, 319, 135);
    const opening = pixelData(full.result, 240, 154);
    const cancelledLeft = pixelData(cancelled.result, 195, 154);
    function matches(binding: ConstructionCaptureBinding | undefined, pixel: ReturnType<typeof pixelData>) {
      return binding?.visualEntity === pixel.surface?.entityKey && pixel.surface?.drawItemIndex === 0 &&
        Math.abs(pixel.metres - 6.5) < .001 && Math.abs((pixel.normalWord & 4095) - 2048) <= 1 &&
        Math.abs((pixel.normalWord >>> 12) - 2048) <= 1 && pixel.motion.logDepth > 0;
    }
    check(matches(half.bindings[0], halfLeft) && matches(full.bindings[0], fullLeft) && matches(full.bindings[2], completedTop),
      'Construction native depth, normals, exact identity or covered TemporalV1 mismatch: ' + JSON.stringify({ halfLeft, fullLeft, completedTop }));
    check(halfLeft.surface?.entityKey === fullLeft.surface?.entityKey && halfLeft.surface?.generation === fullLeft.surface?.generation,
      'The continuously visible entity lost its native identity');
    check(!opening.surface && opening.metres === 0 && opening.motion.logDepth === -1, 'The centre opening was filled');
    check(!baselineLeft.surface && !cancelledLeft.surface && baselineLeft.metres === 0 && cancelledLeft.metres === 0 &&
      baselineLeft.rgb.every((value, i) => value === cancelledLeft.rgb[i]) && fullLeft.rgb.some((value, i) => value !== baselineLeft.rgb[i]),
    'Construction colour and coverage were not added and cleared');
    const focal = height / 2 / Math.tan(Math.PI / 6);
    const currentY = 1.5 - (154.5 - height / 2) * 6.5 / focal;
    const expectedFlowV = -(currentY - currentY * 1.5 / 2.25) * focal / (6.5 * height);
    check(fullLeft.motion.reactive < 2 && Math.abs(fullLeft.motion.u) < .001 && Math.abs(fullLeft.motion.v - expectedFlowV) < .0015 &&
      Math.abs(staticBox.motion.u) < .001 && Math.abs(staticBox.motion.v) < .001 && staticBox.surface?.entityKey === reference,
    'TemporalV1 did not distinguish growing and static objects: ' + JSON.stringify({ fullLeft, staticBox, expectedFlowV }));
    function base64(bytes: Uint8Array<ArrayBuffer>) {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(String(reader.result).split(',')[1]!);
        reader.readAsDataURL(new Blob([bytes]));
      });
    }
    const nativeBytes = [
      ['rgb', full.result.rgb.bytes], ['depth', full.result.depth.bytes], ['temporal', full.result.temporal.bytes],
      ['visible', full.result.visible.bytes], ['records', new Uint8Array(full.result.visible.records.buffer)],
    ] as const;
    const originals = includeOriginals ? await Promise.all(nativeBytes.map(async ([channel, bytes]) =>
      [channel, await base64(bytes)] as const)) : [];
    return { warmup, expectedFrontDepthMeters: 6.5, expectedFlowV, baselineLeft, halfLeft, fullLeft, completedTop, staticBox, opening, cancelledLeft, originals,
      frames: samples.map(({ result, bindings, phase }) => ({ phase, bindings, receipt: result.receipt, camera: result.camera,
        rgb: result.rgb.metadata, depth: result.depth.metadata, temporal: result.temporal.metadata, visible: result.visible.metadata })) };
  } finally {
    unlisten();
    captureGeometry.dispose();
    await renderer.dispose();
    assets.dispose();
    canvas.remove();
  }
}
