import type { ModuleDef } from '../contracts/kernel.ts';
import { PlayerTeleportService } from '../contracts/services/player-teleport.ts';
import { RuleKinds, RuleService } from '../contracts/services/rules.ts';
import { createPeriodicRuleSchedule, periodicRuleKind } from './internal/periodic.ts';
import { createPlayerTeleportAdmission } from './internal/player-teleport.ts';

export const module: ModuleDef = {
  id: 'rules',
  provides: [RuleService, PlayerTeleportService],
  capabilities: ['RL-01', 'RL-02', 'RL-03', 'RL-04'],
  deterministic: true,
  install(ctx) {
    const teleport = createPlayerTeleportAdmission();
    ctx.provide(PlayerTeleportService, { bind: teleport.bind });
    ctx.schedule({ id: 'rules.player-teleport', phase: 'admit', budgetMs: 1, run(step) { teleport.advance(step.simTick); } });
    ctx.extend(RuleKinds, 'periodic-trigger', periodicRuleKind);
    const kinds = ctx.registry(RuleKinds);
    let schedule = createPeriodicRuleSchedule([], kinds);
    let logicalStartTick = 0;
    let started = false;

    ctx.provide(RuleService, {
      configure(specs, options) {
        if (started) throw new Error('Rules can only be configured before the first rules step');
        const { initialTick = 0, requestCapacity } = options ?? {};
        const candidate = createPeriodicRuleSchedule(specs, kinds, { initialTick, requestCapacity });
        schedule = candidate;
        logicalStartTick = initialTick;
      },
      takeRequest(target) { return schedule.takeRequest(target); },
      snapshot() { return schedule.snapshot(); },
    });
    ctx.schedule({ id: 'rules.periodic', phase: 'rules', budgetMs: 1, run(step) {
      started = true;
      schedule.advance(logicalStartTick + step.simTick);
    } });
    return teleport.close;
  },
};
