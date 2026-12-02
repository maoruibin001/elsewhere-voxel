import type { ModuleDef } from '../../contracts/kernel.ts';
import { Levels, LevelService } from '../../contracts/services/levels.ts';
import { gravelCourt } from './internal/content/gravel-court.ts';
import { createLevelService } from './internal/level-service.ts';
import { normalizeLevelDef } from './internal/scene-catalog.ts';

export const module: ModuleDef = {
  id: 'web',
  provides: [LevelService],
  deterministic: true,
  capabilities: ['WB-01', 'WB-05'],
  install(ctx) {
    const level = normalizeLevelDef(gravelCourt);
    ctx.extend(Levels, `${level.id}@${level.revision}`, level);
    ctx.provide(LevelService, createLevelService(ctx.registry(Levels)));
  },
};
