import type { ModuleContext } from '../../../contracts/kernel.ts';
import type { FixedMatch } from './fixed-match.ts';

export const MATCH_STEP_BUDGET_MS = 0.2;

export function scheduleMatch(ctx: Pick<ModuleContext, 'schedule'>, match: FixedMatch) {
  return ctx.schedule({
    id: 'arena-match',
    phase: 'rules',
    budgetMs: MATCH_STEP_BUDGET_MS,
    /** @hot */
    run(step) { match.step(step.simTick); },
  });
}
