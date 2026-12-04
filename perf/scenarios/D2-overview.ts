import type { PlayerOverviewPose } from '../../src/contracts/services/player-camera.ts';
import type { PerfScenario } from '../runner/scenario.ts';

export const scenario: PerfScenario = {
  id: 'D2-overview',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(async () => {
      const kernelPath = '/src/kernel/index.js';
      const modulePath = '/src/player/index.js';
      const cameraPath = '/src/contracts/services/player-camera.js';
      const inputPath = '/src/contracts/services/player-input.js';
      const { bootstrap } = await import(kernelPath) as typeof import('../../src/kernel/index.ts');
      const { module } = await import(modulePath) as typeof import('../../src/player/index.ts');
      const { PlayerCameraService } = await import(cameraPath) as typeof import('../../src/contracts/services/player-camera.ts');
      const { PlayerInputService } = await import(inputPath) as typeof import('../../src/contracts/services/player-input.ts');
      const kernel = await bootstrap([module], { clock: () => 0 });
      try {
        const input = kernel.read(PlayerInputService);
        const camera = kernel.read(PlayerCameraService);
        if (!input.addWheelSteps) throw new Error('Wheel controls were not installed');
        const actorKeys = ['KeyW','KeyA','KeyS','KeyD','Space','ShiftLeft','ShiftRight'];
        let worldOnlySteps = 0;
        input.bindMotion({
          readCameraAnchor(out) { out.x = 0; out.y = 0.54; out.z = 6.5; out.yawRadians = 0; return true; },
          move(keys) {
            if (actorKeys.some(key => keys.has(key))) throw new Error('Player movement leaked into overview');
            worldOnlySteps++;
            return false;
          },
          turn() { throw new Error('Player look leaked into overview'); },
        });
        input.setKey('F6', true);
        input.setKey('KeyW', true);
        input.setKey('KeyD', true);
        const pose: PlayerOverviewPose = { x: 0, y: 0, z: 0, yawRadians: 0, pitchRadians: 0, horizontalFovRadians: 0 };
        const batchSize = 16;
        const batches = 200;
        kernel.stepTo(128);
        const overviewBatchMs: number[] = [];
        for (let batch = 0; batch < batches; batch++) {
          const start = performance.now();
          for (let step = 0; step < batchSize; step++) {
            input.addWheelSteps(step % 2 === 0 ? 1 : -1);
            kernel.stepTo(kernel.simTick + 1);
            if (!camera.readOverview(pose)) throw new Error('Overview did not stay active');
          }
          overviewBatchMs.push(performance.now() - start);
        }
        const expectedDistance = (128 + batches * batchSize) * 40 / 60;
        if (Math.abs(pose.x - expectedDistance) > 1e-8 || Math.abs(pose.z - (41.5 - expectedDistance)) > 1e-8) {
          throw new Error('Overview did not retain its fixed-step pan rate');
        }
        if (worldOnlySteps !== kernel.simTick) throw new Error('Overview did not advance one world step per tick');
        return { samples: { overviewBatchMs }, details: { batches, batchSize, endTick: kernel.simTick, worldOnlySteps, pose } };
      } finally {
        kernel.dispose();
      }
    });
  },
};
