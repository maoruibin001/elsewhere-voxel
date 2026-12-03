import type { PerfScenario } from '../runner/scenario.ts';

export async function measureDamagePropagation(paths: { kernel: string; robocraft: string; contract: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.robocraft) as typeof import('../../src/robocraft/index.ts');
  const { RobocraftService } = await import(paths.contract) as typeof import('../../src/contracts/services/robocraft.ts');
  const host = await bootstrap([module], { seed: 2026 });
  try {
    const rc = host.read(RobocraftService);
    const damageMs = new Array<number>(200);
    for (let i = 0; i < 200; i++) {
      rc.spawnPreset(`tank-${i}`, 'siege-tank', [0, 0, 0]);
      const t0 = performance.now();
      rc.applyWeaponDamage(`tank-${i}`, [1, 1, 1], 800, 1.5);
      damageMs[i] = performance.now() - t0;
    }
    return { samples: { damageMs }, details: { runs: 200 } };
  } finally {
    host.dispose();
  }
}

export const scenario: PerfScenario = {
  id: 'G2-damage-propagation',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureDamagePropagation, {
      kernel: '/src/kernel/index.js',
      robocraft: '/src/robocraft/index.js',
      contract: '/src/contracts/services/robocraft.js',
    });
  },
};
