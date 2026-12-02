import type { PlayerMotionPort } from '../../src/contracts/services/player-input.ts';
import type { PerfScenario } from '../runner/scenario.ts';

interface PrairieScene extends PlayerMotionPort {
  renderCommitted(): Promise<unknown>;
  position(): { x: number; y: number; z: number };
  close(): void;
}

export const scenario: PerfScenario = {
  id: 'D2-input',
  timeoutMs: 65_000,
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(async () => {
      const kernelPath = '/src/kernel/index.js';
      const playerPath = '/src/player/index.js';
      const servicePath = '/src/contracts/services/player-input.js';
      const scenePath = '/scene.mjs';
      const { bootstrap } = await import(kernelPath) as typeof import('../../src/kernel/index.ts');
      const { module: playerModule } = await import(playerPath) as typeof import('../../src/player/index.ts');
      const { PlayerInputService } = await import(servicePath) as typeof import('../../src/contracts/services/player-input.ts');
      const { createPrairieScene } = await import(scenePath) as {
        createPrairieScene(canvas: HTMLCanvasElement): Promise<PrairieScene>;
      };
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      document.body.append(canvas);

      const kernel = await bootstrap([playerModule]);
      let scene: PrairieScene | undefined;
      try {
        scene = await createPrairieScene(canvas);
        await scene.renderCommitted();
        const input = kernel.read(PlayerInputService);
        input.bindMotion(scene);
        const start = scene.position();
        input.setKey('KeyW', true);
        const warmupTicks = 120;
        kernel.stepTo(warmupTicks);

        const measuredTicks = 240;
        const tickMs: number[] = [];
        for (let index = 0; index < measuredTicks; index++) {
          input.addLookDelta(1, -1);
          input.addLookDelta(-1, 1);
          const before = performance.now();
          kernel.stepTo(kernel.simTick + 1);
          tickMs.push(performance.now() - before);
        }
        const end = scene.position();
        const traveled = Math.hypot(end.x - start.x, end.z - start.z);
        const log = input.readInputLog();
        if (traveled < 1 || log.samples.length !== warmupTicks + measuredTicks ||
            log.discardedTicks !== 0 || log.discardedLookEvents !== 0) {
          throw new Error('Fixed-step input did not drive the existing Rapier scene');
        }

        return {
          samples: { tickMs },
          details: { warmupTicks, measuredTicks, totalTicks: kernel.simTick, traveled, recordedTicks: log.samples.length },
        };
      } finally {
        kernel.dispose();
        scene?.close();
        canvas.remove();
      }
    });
  },
};
