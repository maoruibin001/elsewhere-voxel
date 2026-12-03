import type { ModuleDef } from '../contracts/kernel.ts';
import { Levels } from '../contracts/services/levels.ts';
import { RobocraftService } from '../contracts/services/robocraft.ts';
import { createRobocraftService, robocraftProvingGroundLevel } from './internal/robocraft-runtime.ts';

export const module: ModuleDef = {
  id: 'robocraft',
  capabilities: [
    'RC-01', 'RC-02', 'RC-03', 'RC-04', 'RC-05', 'RC-06',
    'RC-07', 'RC-08', 'RC-09', 'RC-10', 'RC-11', 'RC-12',
  ],
  provides: [RobocraftService],
  deterministic: true,
  install(ctx) {
    ctx.extend(Levels, 'robocraft-proving-ground@1', robocraftProvingGroundLevel);
    ctx.provide(RobocraftService, createRobocraftService());
  },
};
