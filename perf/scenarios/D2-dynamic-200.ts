import type { PerfScenario } from '../runner/scenario.ts';

export async function measureDynamic200(paths: { kernel: string; physics: string; contract: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.physics) as typeof import('../../src/physics/index.ts');
  const { PhysicsService } = await import(paths.contract) as typeof import('../../src/contracts/services/physics.ts');
  const host = await bootstrap([module], { seed: 2026 });
  try {
    const phys = host.read(PhysicsService);
    for (let i = 0; i < 200; i++) {
      phys.upsertBody({
        entityId: `dyn-${i}`,
        kind: 'dynamic',
        positionMeters: [(i % 20) * 2 - 20, 2 + (i % 5), Math.floor(i / 20) * 2 - 10],
        shapes: [{ shapeId: 's', kind: 'box', localBoundsMeters: { min: [-0.4, 0, -0.4], max: [0.4, 0.8, 0.4] }, densityKgPerM3: 620 }],
      }, 1);
    }
    const stepMs = new Array<number>(120);
    for (let t = 0; t < 120; t++) {
      const t0 = performance.now();
      host.stepTo(host.simTick + 1);
      stepMs[t] = performance.now() - t0;
    }
    return { samples: { stepMs }, details: { bodies: 200, ticks: 120 } };
  } finally {
    host.dispose();
  }
}

export const scenario: PerfScenario = {
  id: 'D2-dynamic-200',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureDynamic200, {
      kernel: '/src/kernel/index.js',
      physics: '/src/physics/index.js',
      contract: '/src/contracts/services/physics.js',
    });
  },
};
