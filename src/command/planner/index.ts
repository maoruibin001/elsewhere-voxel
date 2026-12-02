import type { ModuleDef } from '../../contracts/kernel.ts';
import { PlannerService } from '../../contracts/services/planner.ts';
import { getModelPlanStatus, requestModelPlan } from './client.ts';

export const module: ModuleDef = {
  id: 'planner',
  provides: [PlannerService],
  deterministic: false,

  install(ctx) {
    ctx.provide(PlannerService, { status: getModelPlanStatus, plan: requestModelPlan });
  },
};
