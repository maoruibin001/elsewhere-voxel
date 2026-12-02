import type { ModuleDef } from '../../contracts/kernel.ts';
import { getModelPlanStatus } from './client.ts';

export const module: ModuleDef = {
  id: 'planner',
  deterministic: false,
  async install(ctx) {
    const status = await getModelPlanStatus();
    if (status.configured) ctx.logger.info('Codex 规划入口已配置', { model: status.model });
  },
};
