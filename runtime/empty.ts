import { loadModelingKernel } from '@forgeax/engine/modeling';
import { Camera, type FrameReceipt } from '@forgeax/engine/render';
import { propagateTransforms, Transform } from '@forgeax/engine/scene';
import { createBrowserRuntime } from './bootstrap.js';
import { drawReadyFrame } from './ready-render-frame.js';

const canvas = document.querySelector('canvas')!;
const status = document.querySelector<HTMLOutputElement>('#probe-status')!;
const totalSamples = 240;
const warmupFrames = 60;
const samples = new Float64Array(totalSamples);
const fixedTicks = new Uint32Array(totalSamples + warmupFrames);
let tickCount = 0;

async function run() {
  const started = performance.now();
  const modeling = await loadModelingKernel();
  const app = await createBrowserRuntime(canvas, [{
    id: 'empty-probe',
    deterministic: true,
    install(context) {
      context.schedule({
        id: 'empty-probe-tick',
        phase: 'record',
        run({ simTick }) { fixedTicks[tickCount++] = simTick; },
      });
    },
  }]);
  const { world, renderer } = app.engine;
  const { kernel } = app;
  world.spawn(
    { component: Transform, data: { pos: [0, 0, 4] } },
    { component: Camera, data: {
      fov: Math.PI / 3, aspect: canvas.width / canvas.height,
      near: 0.1, far: 50, clearColor: [0.22, 0.34, 0.49, 1],
    } },
  ).unwrap();
  propagateTransforms(world).unwrap();
  const attached = renderer.attach(world);
  if (!attached.ok) throw attached.error;
  const request = { source: attached.value };
  const first = await drawReadyFrame(renderer, request, undefined, { timeoutMs: 30_000 });
  const startupMs = performance.now() - started;
  if (first.backendId !== 'webgpu') throw new Error(`Expected WebGPU, observed ${first.backendId}`);
  status.value = 'WebGPU 已就绪，正在采集帧时';

  let lastTime: number | undefined;
  let presented = 0;
  let sampleCount = 0;
  let lastFrameId = first.frameId;
  let frameTime: number;
  let pendingFrame: FrameReceipt;
  await new Promise<void>((resolve, reject) => {
    function onGPUComplete(finished: Awaited<FrameReceipt['completed']>) {
      if (!finished.ok) {
        reject(finished.error);
        return;
      }
      if (pendingFrame.backendId !== 'webgpu' || pendingFrame.presentation !== 'ready' ||
          pendingFrame.frameId <= lastFrameId) {
        reject(new Error(`Invalid WebGPU presentation at frame ${pendingFrame.frameId}`));
        return;
      }
      lastFrameId = pendingFrame.frameId;
      if (presented >= warmupFrames && lastTime !== undefined) {
        samples[sampleCount++] = frameTime - lastTime;
      }
      lastTime = frameTime;
      presented++;
      if (sampleCount === totalSamples) resolve();
      else requestAnimationFrame(onAnimationFrame);
    }

    function onAnimationFrame(time: number) {
      frameTime = time;
      try {
        kernel.stepTo(kernel.simTick + 1);
        const submitted = renderer.draw(request);
        if (!submitted.ok) throw submitted.error;
        pendingFrame = submitted.value;
        void pendingFrame.completed.then(onGPUComplete, reject);
      } catch (error) {
        reject(error);
      }
    }

    requestAnimationFrame(onAnimationFrame);
  });

  const sorted = [...samples].sort((left, right) => left - right);
  const quantile = (fraction: number) => sorted[Math.ceil(sorted.length * fraction) - 1];
  const fps = 1000 * samples.length / samples.reduce((sum, duration) => sum + duration, 0);
  const result = {
    backend: first.backendId,
    resolution: [canvas.width, canvas.height],
    startupMs,
    firstFrameId: first.frameId,
    lastFrameId,
    measuredFrameCount: sampleCount,
    warmupFrames,
    fps,
    p50Ms: quantile(0.50),
    p95Ms: quantile(0.95),
    p99Ms: quantile(0.99),
    modelingExportCount: Object.keys(modeling).length,
    samplesMs: Array.from(samples),
    fixedTicks: Array.from(fixedTicks),
    kernelModuleIds: kernel.moduleIds,
  };
  status.value = `WebGPU · ${fps.toFixed(1)} FPS · p95 ${result.p95Ms.toFixed(2)} ms`;
  status.dataset.state = 'ready';
  const readback = document.createElement('script');
  readback.type = 'application/json';
  readback.id = 'probe-readback';
  readback.textContent = JSON.stringify(result);
  document.body.append(readback);
  window.addEventListener('pagehide', app.dispose, { once: true });
}

void run().catch((error: unknown) => {
  console.error(error);
  status.value = error instanceof Error ? error.message : String(error);
  status.dataset.state = 'error';
});
