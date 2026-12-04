import type { PlayerMotionPort } from '../../src/contracts/services/player-input.ts';
import type { PerfScenario } from '../runner/scenario.ts';

interface PrairieWorld {
  houses: readonly { id: string; x: number; z: number; floors: number; doorColor: string }[];
}

interface PrairieScene extends PlayerMotionPort {
  apply(before: PrairieWorld, after: PrairieWorld): Promise<void>;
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
      let openedScene: PrairieScene | undefined;
      try {
        const scene = await createPrairieScene(canvas);
        openedScene = scene;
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

        const fixedTicks = kernel.simTick;
        const gaitProbeTicks = 24;
        const measureForward = (): number => {
          const before = scene.position();
          kernel.stepTo(kernel.simTick + gaitProbeTicks);
          return before.z - scene.position().z;
        };

        const normalDistance = measureForward();
        input.setKey('ShiftLeft', true);
        const leftShiftDistance = measureForward();
        input.setKey('ShiftRight', true);
        const bothShiftsDistance = measureForward();
        input.setKey('ShiftLeft', false);
        const rightShiftDistance = measureForward();
        input.setKey('ShiftRight', false);
        const releasedDistance = measureForward();
        const slowDistances = [leftShiftDistance, bothShiftsDistance, rightShiftDistance];
        if (normalDistance < 0.5 ||
            slowDistances.some(distance => Math.abs(distance / normalDistance - 0.24) > 0.02) ||
            Math.abs(releasedDistance - normalDistance) > 0.025) {
          throw new Error('Each held Shift must slow horizontal movement independently');
        }

        const approach = scene.position();
        const house = {
          id: 'd2-collision-fixture',
          x: approach.x + 1.25,
          z: approach.z - 5,
          floors: 1,
          doorColor: '#8f6742',
        };
        await scene.apply({ houses: [] }, { houses: [house] });
        await scene.renderCommitted();
        kernel.stepTo(kernel.simTick + 120);
        const blocked = scene.position();
        kernel.stepTo(kernel.simTick + 30);
        const held = scene.position();
        input.setKey('KeyW', false);
        input.setKey('KeyS', true);
        kernel.stepTo(kernel.simTick + 24);
        const retreated = scene.position();
        const approachMeters = approach.z - blocked.z;
        const heldDriftMeters = Math.hypot(held.x - blocked.x, held.z - blocked.z);
        const retreatMeters = retreated.z - held.z;
        // This route meets the solid wall left of the doorway, 2.25 m ahead of the starting center.
        if (approachMeters < 1.5 || approachMeters > 2.25 || Math.abs(blocked.x - approach.x) > 0.1 ||
            heldDriftMeters > 0.035 || retreatMeters < 0.8) {
          throw new Error('Fixed-step player must stop at the solid wall and remain able to retreat');
        }

        return {
          samples: { tickMs },
          details: {
            warmupTicks, measuredTicks, totalTicks: fixedTicks, traveled, recordedTicks: log.samples.length,
            gaitProbeTicks, normalDistance, leftShiftDistance, bothShiftsDistance, rightShiftDistance, releasedDistance,
            approachMeters, heldDriftMeters, retreatMeters,
          },
        };
      } finally {
        kernel.dispose();
        openedScene?.close();
        canvas.remove();
      }
    });
  },
};
