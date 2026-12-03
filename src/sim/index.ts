import type { ModuleDef } from '../contracts/kernel.ts';
import { FieldService } from '../contracts/services/field.ts';
import { WaterWorldService } from '../contracts/services/water-world.ts';
import { WaterAuthoringService } from '../contracts/services/water-authoring.ts';
import { waterAuthoring } from './internal/water-authoring.ts';
import { installWaterService } from './internal/water-service.ts';
import { installWorldWaterService } from './internal/world-water-session.ts';

export const module: ModuleDef = {
  id: 'sim',
  deterministic: true,
  provides: [FieldService, WaterWorldService, WaterAuthoringService],
  capabilities: ['FX-02', 'FX-06'],
  install(ctx) {
    ctx.provide(WaterAuthoringService, waterAuthoring);
    const disposeLegacyField = installWaterService(ctx);
    const disposeWorldWater = installWorldWaterService(ctx);
    return () => { disposeWorldWater(); disposeLegacyField(); };
  },
};
