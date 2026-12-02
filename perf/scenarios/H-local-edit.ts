import { assertTextEditRun, measureTextEdits } from '../../browser-acceptance.latency.ts';
import type { PerfScenario } from '../runner/scenario.ts';

export const scenario: PerfScenario = {
  id: 'H-local-edit',
  timeoutMs: 120_000,
  async run({ page, origin }) {
    const run = await measureTextEdits(page, origin);
    assertTextEditRun(run, origin);
    return {
      samples: {
        editMs: run.rows.map((row) => row.readyMs!),
        feedbackMs: run.rows.map((row) => row.feedbackUpperBoundMs!),
        correctness: run.rows.map(() => 1),
      },
      details: {
        route: run.route, feedbackEndpoint: run.feedbackEndpoint, readyEndpoint: run.readyEndpoint,
        planned: run.planned, warmup: run.warmup, attempted: run.attempted, verified: run.verified,
      },
    };
  },
};
