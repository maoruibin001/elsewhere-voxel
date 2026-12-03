import type { PerfScenario } from '../runner/scenario.ts';

export async function measureBehaviors20Hz(paths: { kernel: string; behavior: string; contract: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.behavior) as typeof import('../../src/behavior/index.ts');
  const { BehaviorService } = await import(paths.contract) as typeof import('../../src/contracts/services/behavior.ts');
  const host = await bootstrap([module], { seed: 2026 });
  try {
    const beh = host.read(BehaviorService);
    for (let i = 0; i < 20; i++) {
      beh.setActorPose(`actor-${i}`, [i * 2, 1, 0]);
      beh.upsertBehavior({
        kind: 'orbit',
        id: `orb-${i}`,
        entityId: `actor-${i}`,
        centerMeters: [0, 1, 0],
        radiusMeters: 4 + i * 0.5,
        angularSpeedRadPerSec: 1.5,
      });
    }
    const tickMs = new Array<number>(240);
    for (let i = 0; i < 240; i++) {
      const t0 = performance.now();
      host.stepTo(host.simTick + 1);
      tickMs[i] = performance.now() - t0;
    }
    return { samples: { tickMs }, details: { rules: 20, ticks: 240 } };
  } finally {
    host.dispose();
  }
}

export const scenario: PerfScenario = {
  id: 'J-behaviors-20hz',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureBehaviors20Hz, {
      kernel: '/src/kernel/index.js',
      behavior: '/src/behavior/index.js',
      contract: '/src/contracts/services/behavior.js',
    });
  },
};
