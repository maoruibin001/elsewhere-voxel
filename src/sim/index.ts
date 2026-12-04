import type { ModuleDef } from '../contracts/kernel.ts';
import { DynamicsService } from '../contracts/services/dynamics.ts';
import { FieldService } from '../contracts/services/field.ts';
import { FireWeatherService } from '../contracts/services/fire-weather.ts';
import { WaterAuthoringService } from '../contracts/services/water-authoring.ts';
import { WaterWorldService } from '../contracts/services/water-world.ts';
import { createDynamicsService } from './internal/dynamics-service.ts';
import { installFireWeatherService } from './internal/fire-weather-service.ts';
import { waterAuthoring } from './internal/water-authoring.ts';
import { installWaterService } from './internal/water-service.ts';
import { installWorldWaterService } from './internal/world-water-session.ts';

export const module: ModuleDef = {
  id: 'sim',
  deterministic: true,
  provides: [FieldService, WaterWorldService, WaterAuthoringService, FireWeatherService, DynamicsService],
  capabilities: ['FX-02', 'FX-03', 'FX-04', 'FX-06', 'DY-01', 'DY-02', 'DY-03', 'DY-04', 'DY-05'],
  install(ctx) {
    ctx.provide(WaterAuthoringService, waterAuthoring);
    const disposeLegacyField = installWaterService(ctx);
    const disposeWorldWater = installWorldWaterService(ctx);
    const disposeFireWeather = installFireWeatherService(ctx);
    const dynamics = createDynamicsService();
    ctx.provide(DynamicsService, dynamics.service);
    const disposeDynamics = ctx.schedule({
      id: 'sim.dynamics',
      phase: 'sim',
      order: 30,
      budgetMs: 2,
      run(step) {
        dynamics.step(step.simTick);
      },
    });
    return () => {
      disposeDynamics();
      disposeFireWeather();
      disposeWorldWater();
      disposeLegacyField();
    };
  },
};
