import type { ModuleDef } from '../contracts/kernel.ts';
import { TerrainGeneratorService } from '../contracts/services/terrain-context.ts';
import { terrainGenerator } from './internal/generator.ts';

export const module: ModuleDef = {
  id: 'terrain',
  capabilities: ['FX-01'],
  deterministic: true,
  provides: [TerrainGeneratorService],
  install(ctx) {
    ctx.provide(TerrainGeneratorService, terrainGenerator);
  },
};
