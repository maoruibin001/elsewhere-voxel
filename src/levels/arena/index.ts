import type { ModuleDef } from '../../contracts/kernel.ts';
import { FixedMatch } from './internal/fixed-match.ts';
import { scheduleMatch } from './internal/match-system.ts';

export const module: ModuleDef = {
  id: 'arena',
  deterministic: true,
  install(ctx) { return scheduleMatch(ctx, new FixedMatch()); },
};
