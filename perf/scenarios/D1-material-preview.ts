import type { PerfScenario } from '../runner/scenario.ts';

export const scenario: PerfScenario = {
  id: 'D1-material-preview',
  timeoutMs: 15_000,

  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html', { waitUntil: 'domcontentloaded' });
    return page.evaluate(async () => {
      const kernelPath = '/src/kernel/index.js';
      const contentPath = '/src/content/index.js';
      const contractPath = '/src/contracts/services/material.js';
      const { bootstrap } = await import(kernelPath) as typeof import('../../src/kernel/index.ts');
      const { module } = await import(contentPath) as typeof import('../../src/content/index.ts');
      const { MaterialRegistry } = await import(contractPath) as typeof import('../../src/contracts/services/material.ts');
      const host = await bootstrap([module]);
      try {
        const catalog = host.read(MaterialRegistry);
        const original = catalog.read({ id: 'stone-limestone', revision: 1 });
        if (!original) throw new Error('Missing source surface for the benchmark');
        const scope = { worldId: 'preview-perf', sessionEpoch: 1, worldRevision: 7, selectionToken: 'selected-100' };
        const targets = Array.from({ length: 100 }, (_, index) => ({
          ref: { worldId: scope.worldId, entityId: 'surface-' + index },
          appearance: original.appearance,
        }));
        const selection = { scope, targets };
        const session = catalog.bindPreview(() => selection);
        const patch = { preset: { id: 'metal-brass', revision: 1 }, values: { roughness: .18, wetness: .35 } };
        const warmup = 40;
        const measured = 120;
        const previewMs: number[] = [];

        for (let index = 0; index < warmup + measured; index += 1) {
          const started = performance.now();
          const preview = session.preview(scope, patch);
          if (!preview.ok || preview.plan.changes.length !== targets.length) throw new Error('Incomplete surface preview');
          const prepared = session.prepareCommit(preview.previewRevision);
          if (!prepared.ok || prepared.plan !== preview.plan) throw new Error('Unexpected explicit commit plan');
          session.cancel();
          const elapsed = performance.now() - started;
          if (session.read() !== null) throw new Error('Cancellation left a preview live');
          if (index >= warmup) previewMs.push(elapsed);
        }

        return { samples: { previewMs }, details: { warmup, measured, targetCount: targets.length,
          work: 'create preview, check explicit commit plan, discard preview; in-memory planning only' } };
      } finally {
        host.dispose();
      }
    });
  },
};
