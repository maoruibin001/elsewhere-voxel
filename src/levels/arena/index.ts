import type { ModuleDef } from '../../contracts/kernel.ts';
import { ArenaService } from '../../contracts/services/arena.ts';
import { Levels } from '../../contracts/services/levels.ts';
import { combatArenaLevelDef, createArenaRuntime } from './internal/arena-runtime.ts';
import { FixedMatch } from './internal/fixed-match.ts';
import { scheduleMatch } from './internal/match-system.ts';

export const module: ModuleDef = {
  id: 'arena',
  capabilities: ['CA-01', 'CA-02', 'CA-03', 'CA-04', 'CA-05', 'CA-06'],
  provides: [ArenaService],
  deterministic: true,
  install(ctx) {
    ctx.extend(Levels, 'combat-arena@1', combatArenaLevelDef);
    const runtime = createArenaRuntime();
    ctx.provide(ArenaService, runtime.service);
    const disposeMatch = scheduleMatch(ctx, new FixedMatch());
    const disposeArena = ctx.schedule({
      id: 'arena.patrol-and-capture',
      phase: 'behavior',
      budgetMs: 1,
      run(step) {
        runtime.step(step.simTick);
      },
    });
    return () => {
      disposeArena();
      disposeMatch();
    };
  },
};
