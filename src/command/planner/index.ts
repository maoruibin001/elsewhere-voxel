import type { ModuleDef } from '../../contracts/kernel.ts';
import { PlannerService } from '../../contracts/services/planner.ts';
import { getModelCatalog, getModelPlanStatus, requestModelPlan } from './client.ts';

export const module: ModuleDef = {
  id: 'planner',
  provides: [PlannerService],
  capabilities: ['AI-04'],
  deterministic: false,

  install(ctx) {
    ctx.provide(PlannerService, { status: getModelPlanStatus, models: getModelCatalog, plan: requestModelPlan });
  },
};
