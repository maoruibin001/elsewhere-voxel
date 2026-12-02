import type { ModuleDef } from '../contracts/kernel.ts';
import { FieldService } from '../contracts/services/field.ts';
import { WaterWorldService } from '../contracts/services/water-world.ts';
import { installWaterService } from './internal/water-service.ts';
import { installWorldWaterService } from './internal/world-water-session.ts';

export const module: ModuleDef = {
  id: 'sim',
  deterministic: true,
  provides: [FieldService, WaterWorldService],
  capabilities: ['FX-02', 'FX-06'],
  install(ctx) {
    const disposeLegacyField = installWaterService(ctx);
    const disposeWorldWater = installWorldWaterService(ctx);
    return () => { disposeWorldWater(); disposeLegacyField(); };
  },
};
