import type { PerfScenario } from '../runner/scenario.ts';

export async function measureRuleSchedule(paths: { kernel: string; rules: string; contracts: string }) {
  const { bootstrap } = await import(paths.kernel) as typeof import('../../src/kernel/index.ts');
  const { module } = await import(paths.rules) as typeof import('../../src/rules/index.ts');
  const { RuleService } = await import(paths.contracts) as typeof import('../../src/contracts/services/rules.ts');
  const rules = Array.from({ length: 256 }, (_, index) => ({
    behaviorId: `pulse-${String(index).padStart(3, '0')}`,
    type: 'periodic-trigger',
    parameters: { firstTick: 1, periodTicks: 1, cooldownTicks: 0 },
  }));
  const item = { ruleId: '', simTick: 0 };
  const warmupTicks = 180;
  const measuredTicks = 300;
  let delivered = 0;
  let tickChecksum = 0;
  const host = await bootstrap([module, {
    id: 'rules-perf-fixture', deterministic: true, requires: [RuleService], install(ctx) {
      const schedule = ctx.use(RuleService);
      schedule.configure(rules);
      ctx.schedule({ id: 'rules-perf.admit', phase: 'admit', run() {
        while (schedule.takeRequest(item)) {
          delivered++;
          tickChecksum += item.simTick;
        }
      } });
    },
  }], { seed: 1931 });
  try {
    host.stepTo(warmupTicks);
    const tickMs = new Array<number>(measuredTicks);
    for (let sample = 0; sample < measuredTicks; sample++) {
      const started = performance.now();
      host.stepTo(host.simTick + 1);
      tickMs[sample] = performance.now() - started;
    }
    const ticks = warmupTicks + measuredTicks;
    if (host.simTick !== ticks || delivered !== rules.length * ticks ||
        tickChecksum !== rules.length * ticks * (ticks + 1) / 2 || host.read(RuleService)?.snapshot().droppedRequests !== 0) {
      throw new Error('Rule performance fixture did not deliver the expected activations');
    }
    return { samples: { tickMs }, details: { rules: rules.length, warmupTicks, measuredTicks, delivered, tickChecksum } };
  } finally {
    host.dispose();
  }
}

export const scenario: PerfScenario = {
  id: 'J-rule-schedule',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureRuleSchedule, {
      kernel: '/src/kernel/index.js', rules: '/src/rules/index.js', contracts: '/src/contracts/services/rules.js',
    });
  },
};
