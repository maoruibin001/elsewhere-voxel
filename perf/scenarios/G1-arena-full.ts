import type { PerfScenario } from '../runner/scenario.ts';

export async function measureArenaFull(paths: { kernel: string; arena: string; contract: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.arena) as typeof import('../../src/levels/arena/index.ts');
  const { ArenaService } = await import(paths.contract) as typeof import('../../src/contracts/services/arena.ts');
  const host = await bootstrap([module], { seed: 2026 });
  try {
    const arena = host.read(ArenaService);
    arena.resetMatch(2026);
    arena.moveActor('p1', 'foot', [0, 0, 0]);
    const stepMs = new Array<number>(240);
    for (let i = 0; i < 240; i++) {
      const t0 = performance.now();
      host.stepTo(host.simTick + 1);
      stepMs[i] = performance.now() - t0;
    }
    return { samples: { stepMs }, details: { ticks: 240 } };
  } finally {
    host.dispose();
  }
}

export const scenario: PerfScenario = {
  id: 'G1-arena-full',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureArenaFull, {
      kernel: '/src/kernel/index.js',
      arena: '/src/levels/arena/index.js',
      contract: '/src/contracts/services/arena.js',
    });
  },
};
