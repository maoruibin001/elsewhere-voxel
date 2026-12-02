import type { ModuleDef } from '../contracts/kernel.ts';
import { FieldService } from '../contracts/services/field.ts';
import { installWaterService } from './internal/water-service.ts';

export const module: ModuleDef = {
  id: 'sim',
  deterministic: true,
  provides: [FieldService],
  install(ctx) { return installWaterService(ctx); },
};
