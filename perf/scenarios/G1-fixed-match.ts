import type { PerfSamples, PerfScenario } from '../runner/scenario.ts';

export async function measureFixedMatch(statePath = '../../src/levels/arena/internal/fixed-match.ts'): Promise<PerfSamples> {
  const { FixedMatch, MATCH_INPUT_CAPACITY } = await import(statePath) as typeof import('../../src/levels/arena/internal/fixed-match.ts');
  const match = new FixedMatch();
  const warmupTicks = 120;
  const measuredTicks = 240;
  const scoringTicks = warmupTicks + measuredTicks;
  if (!match.enqueue({ kind: 'start', tick: 1, session: 1, durationTicks: scoringTicks + 1 })) {
    throw new Error('Failed to queue match start');
  }
  match.step(1);

  const stepMs: number[] = [];
  for (let tick = 2; tick <= scoringTicks + 1; tick++) {
    for (let event = 0; event < MATCH_INPUT_CAPACITY; event++) {
      const side = event % 2 === 0 ? 0 : 1;
      if (!match.enqueue({ kind: 'score', tick, session: 1, side, points: 1 })) {
        throw new Error('Failed to fill match input queue');
      }
    }
    const start = performance.now();
    match.step(tick);
    const duration = performance.now() - start;
    if (tick > warmupTicks + 1) stepMs.push(duration);
  }

  match.step(scoringTicks + 2);
  const result = match.readback();
  const expectedPoints = scoringTicks * MATCH_INPUT_CAPACITY / 2;
  if (result.phase !== 'expired' || result.outcome !== 'tie' ||
      result.scores[0] !== expectedPoints || result.scores[1] !== expectedPoints) {
    throw new Error('Unexpected match result at the end of the performance scenario');
  }
  return { samples: { stepMs }, details: { warmupTicks, measuredTicks, inputsPerTick: MATCH_INPUT_CAPACITY, result } };
}

export const scenario: PerfScenario = {
  id: 'G1-fixed-match',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureFixedMatch, '/src/levels/arena/internal/fixed-match.js');
  },
};
