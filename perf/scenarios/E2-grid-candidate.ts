import type { PerfScenario } from '../runner/scenario.ts';

const moduleCount = 64;

export function gridCandidateFixture(): string {
  const modules = Array.from({ length: moduleCount }, (_, index) => {
    const x = index * 4;
    return {
      moduleId: 'block-' + index,
      bounds: { min: [x, 0, 0], max: [x + 4, 4, 4] },
      dependsOn: index ? ['block-' + (index - 1)] : [],
    };
  });
  return JSON.stringify({
    plan: {
      planId: 'parse-fixture',
      bounds: { min: [0, 0, 0], max: [moduleCount * 4, 4, 4] },
      modules,
    },
    modules: modules.map(({ moduleId, bounds }) => ({
      moduleId,
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'fixture-stone',
        cutout: { min: [bounds.min[0] + 1, 1, 0], max: [bounds.max[0] - 1, 3, 4] },
      },
    })),
  });
}

export const scenario: PerfScenario = {
  id: 'E2-grid-candidate',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(async ({ raw, moduleCount }) => {
      const path = '/src/command/planner/structure-candidate.js';
      const { parseGridBoxCandidate } = await import(path) as typeof import('../../src/command/planner/structure-candidate.ts');
      const parseMs: number[] = [];
      const warmupSamples = 30;
      const measuredSamples = 100;
      for (let index = 0; index < warmupSamples + measuredSamples; index += 1) {
        const start = performance.now();
        const result = parseGridBoxCandidate(raw);
        const elapsed = performance.now() - start;
        if (!result.ok || result.modules.length !== moduleCount) throw new Error('Structure fixture failed to parse');
        if (index >= warmupSamples) parseMs.push(elapsed);
      }
      return {
        samples: { parseMs },
        details: { source: 'synthetic-fixture', bytes: new TextEncoder().encode(raw).length, modules: moduleCount, warmupSamples },
      };
    }, { raw: gridCandidateFixture(), moduleCount });
  },
};
