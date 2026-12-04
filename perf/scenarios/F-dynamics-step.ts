import type { PerfScenario } from '../runner/scenario.ts';

export async function measureDynamicsStep(paths: { kernel: string; sim: string; contract: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.sim) as typeof import('../../src/sim/index.ts');
  const { DynamicsService } = await import(paths.contract) as typeof import('../../src/contracts/services/dynamics.ts');
  const host = await bootstrap([module], { seed: 2026 });
  try {
    const dyn = host.read(DynamicsService);
    dyn.configureRibbonPool({ id: 'r1', anchorAMeters: [0, 1, 0], anchorBMeters: [16, 1, 0], nodeCount: 32, stiffness: 50, damping: 0.3, poolSurfaceY: 1 });
    dyn.pluckRibbon('r1', 16, 4.0);
    dyn.upsertEmitter('e1', [0, 1, 0], 60);
    dyn.updateSeekingTarget('tgt', [12, 2, 4]);
    for (let i = 0; i < 16; i++) dyn.emitSeekingParticle('seek', [0, 2, i * 0.2], 'tgt', [1, 0, 0]);
    const tickMs = new Array<number>(240);
    for (let i = 0; i < 240; i++) {
      const t0 = performance.now();
      host.stepTo(host.simTick + 1);
      tickMs[i] = performance.now() - t0;
    }
    return { samples: { tickMs }, details: { ticks: 240 } };
  } finally {
    host.dispose();
  }
}

export const scenario: PerfScenario = {
  id: 'F-dynamics-step',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureDynamicsStep, {
      kernel: '/src/kernel/index.js',
      sim: '/src/sim/index.js',
      contract: '/src/contracts/services/dynamics.js',
    });
  },
};
