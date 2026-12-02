import type { LggPlan } from '../../src/contracts/command.ts';
import type { Aabb } from '../../src/contracts/world.ts';
import type { PerfScenario } from '../runner/scenario.ts';

const tiers = 8;
const modulesPerTier = 8;
const bounds: Aabb = { min: [0, 0, 0], max: [8, 8, 1] };
const plan: LggPlan = {
  planId: 'growth-workload',
  bounds,
  modules: Array.from({ length: tiers * modulesPerTier }, (_, index) => {
    const column = index % modulesPerTier;
    const tier = Math.floor(index / modulesPerTier);
    const dependsOn = tier ? Array.from({ length: modulesPerTier }, (_, parent) => 'module-' + ((tier - 1) * modulesPerTier + parent)) : [];
    return { moduleId: 'module-' + index, bounds: { min: [column, tier, 0], max: [column + 1, tier + 1, 1] }, dependsOn };
  }),
};

export const constructionGrowthWorkload = {
  plan,
  groupSize: 16,
  samples: 200,
  warmup: 32,
  lastTick: 2 + 2 * tiers,
};

export const scenario: PerfScenario = {
  id: 'E1-construction-growth',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(async ({ plan, groupSize, samples, warmup, lastTick }) => {
      const entry = '/src/presentation/internal/construction-timeline.js';
      const { createConstructionTimeline } = await import(entry) as
        typeof import('../../src/presentation/internal/construction-timeline.ts');
      const previewScheduleMs: number[] = [];
      const growthTickMs: number[] = [];
      const timing = { firstTick: 1, previewTicks: 1, moduleTicks: 2, mode: 'staged' } as const;
      for (let sample = -warmup; sample < samples; sample++) {
        const scheduleStarted = performance.now();
        const group = [];
        for (let index = 0; index < groupSize; index++) group.push(createConstructionTimeline(plan, timing));
        const scheduleEnded = performance.now();
        for (const timeline of group) for (const module of plan.modules) timeline.markReady(module.moduleId);
        if (sample >= 0) previewScheduleMs.push((scheduleEnded - scheduleStarted) / groupSize);
        for (let tick = 1; tick <= lastTick; tick++) {
          const tickStarted = performance.now();
          for (let index = 0; index < group.length; index++) group[index].advance(tick);
          const tickEnded = performance.now();
          if (sample >= 0) growthTickMs.push((tickEnded - tickStarted) / groupSize);
        }
        if (group.some(timeline => timeline.phase !== 'completed' || timeline.admissionStarted ||
            timeline.modules.at(-1)?.finishTick !== lastTick)) {
          throw new Error('Construction workload ended in the wrong presentation phase');
        }
      }
      return { samples: { previewScheduleMs, growthTickMs },
        details: { modules: plan.modules.length, groupSize, ticksEach: lastTick, warmup } };
    }, constructionGrowthWorkload);
  },
};
