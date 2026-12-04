import type { ModuleDef } from '../../contracts/kernel.ts';
import { Levels, LevelService } from '../../contracts/services/levels.ts';
import { WebSandboxService } from '../../contracts/services/web-sandbox.ts';
import { gravelCourt } from './internal/content/gravel-court.ts';
import { createLevelService } from './internal/level-service.ts';
import { createLevelSessions } from './internal/level-session.ts';
import { normalizeLevelDef } from './internal/scene-catalog.ts';
import { createWebSandboxService, extraWebLevels } from './internal/web-sandbox.ts';

export const module: ModuleDef = {
  id: 'web',
  provides: [LevelService, WebSandboxService],
  deterministic: true,
  capabilities: [
    'WB-01', 'WB-02', 'WB-03', 'WB-04', 'WB-05', 'WB-06', 'WB-07', 'WB-08',
    'WB-09', 'WB-10', 'WB-11', 'WB-12', 'WB-13', 'WB-14', 'WB-15', 'WB-16',
  ],
  install(ctx) {
    for (const raw of [gravelCourt, ...extraWebLevels]) {
      const level = normalizeLevelDef(raw);
      ctx.extend(Levels, `${level.id}@${level.revision}`, level);
    }
    const levels = createLevelService(ctx.registry(Levels));
    const sessions = createLevelSessions(levels);
    const sandbox = createWebSandboxService();
    ctx.provide(LevelService, { ...levels, createSession: sessions.createSession });
    ctx.provide(WebSandboxService, sandbox.service);

    const disposeAdmit = ctx.schedule({
      id: 'web.level-switch',
      phase: 'admit',
      run({ simTick }) {
        sandbox.tick(simTick);
        sessions.admit(simTick);
      },
    });
    return () => {
      disposeAdmit();
      sessions.dispose();
    };
  },
};
