import type { PerfScenario } from '../runner/scenario.ts';

export async function measureFloodTown(paths: { kernel: string; web: string; contract: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.web) as typeof import('../../src/levels/web/index.ts');
  const { WebSandboxService } = await import(paths.contract) as typeof import('../../src/contracts/services/web-sandbox.ts');
  const host = await bootstrap([module], { seed: 2026 });
  try {
    const web = host.read(WebSandboxService);
    const branchMs = new Array<number>(160);
    for (let i = 0; i < 160; i++) {
      const t0 = performance.now();
      web.selectScenario('flood-town', `slot-${i}`);
      const cf = web.previewCounterfactual('raise-tower');
      web.commitCounterfactual(cf.branchId);
      branchMs[i] = performance.now() - t0;
    }
    return { samples: { branchMs }, details: { runs: 160 } };
  } finally {
    host.dispose();
  }
}

export const scenario: PerfScenario = {
  id: 'W-flood-town',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureFloodTown, {
      kernel: '/src/kernel/index.js',
      web: '/src/levels/web/index.js',
      contract: '/src/contracts/services/web-sandbox.js',
    });
  },
};
