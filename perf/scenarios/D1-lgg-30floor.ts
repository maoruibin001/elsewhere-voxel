import type { PerfScenario } from '../runner/scenario.ts';

export async function measureLgg30Floor(paths: { kernel: string; content: string; contract: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.content) as typeof import('../../src/content/index.ts');
  const { FullRecipeCatalogService } = await import(paths.contract) as typeof import('../../src/contracts/services/catalog.ts');
  const host = await bootstrap([module], { seed: 2026 });
  try {
    const catalog = host.read(FullRecipeCatalogService);
    const compileMs = new Array<number>(40);
    for (let i = 0; i < 40; i++) {
      const t0 = performance.now();
      const res = catalog.compilePlacement({
        recipeOrAlias: 'house',
        params: { floors: 30 },
        originCells: [0, 0, 0],
        worldRevision: i + 1,
        hasSupport: () => true,
      });
      if (!res.ok) throw new Error(res.message);
      compileMs[i] = performance.now() - t0;
    }
    return { samples: { compileMs }, details: { floors: 30, runs: 40 } };
  } finally {
    host.dispose();
  }
}

export const scenario: PerfScenario = {
  id: 'D1-lgg-30floor',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureLgg30Floor, {
      kernel: '/src/kernel/index.js',
      content: '/src/content/index.js',
      contract: '/src/contracts/services/catalog.js',
    });
  },
};
