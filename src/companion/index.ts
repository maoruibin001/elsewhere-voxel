import type { ModuleDef } from '../contracts/kernel.ts';
import { CompanionService } from '../contracts/services/companion.ts';
import { startCompanionHost } from './internal/host.ts';

export const module: ModuleDef = {
  id: 'companion',
  capabilities: ['AI-01'],
  deterministic: false,
  provides: [CompanionService],
  install(ctx) { ctx.provide(CompanionService, { startHost: startCompanionHost }); },
};
