import type { ModuleDef } from '../contracts/kernel.ts';
import { StoredEnvironmentService } from '../contracts/services/environment.ts';
import { StoredFireWeatherService } from '../contracts/services/stored-fire-weather.ts';
import { ChunkPatchService } from '../contracts/services/chunk-patch.ts';
import { StoredStructureService } from '../contracts/services/stored-structures.ts';
import { StoredSurfaceService } from '../contracts/services/stored-surface.ts';
import { StoredWaterService } from '../contracts/services/stored-water.ts';
import { TurnContextService } from '../contracts/services/terrain-context.ts';
import { WorldEntityViewPublisher, WorldEntityViewService } from '../contracts/services/world-entities.ts';
import { storedEnvironment, storedFireWeather, storedSurface, storedWater } from '../kernel/index.ts';
import { createChunkPatchPublisher } from './internal/chunk-patch.ts';
import { storedStructures } from './internal/stored-structures.ts';
import { turnContextService } from './internal/turn-context.ts';
import { createWorldEntityView } from './internal/world-entity-view.ts';

export const module: ModuleDef = {
  id: 'world',
  capabilities: ['TX-01', 'TX-02', 'TX-03', 'TX-04', 'QS-01'],
  deterministic: true,
  provides: [ChunkPatchService, StoredStructureService, WorldEntityViewService, WorldEntityViewPublisher,
    StoredEnvironmentService, StoredWaterService, StoredSurfaceService, StoredFireWeatherService, TurnContextService],
  install(ctx) {
    ctx.provide(ChunkPatchService, { create: createChunkPatchPublisher });
    ctx.provide(StoredStructureService, storedStructures);
    ctx.provide(StoredEnvironmentService, storedEnvironment);
    ctx.provide(StoredWaterService, storedWater);
    ctx.provide(StoredSurfaceService, storedSurface);
    ctx.provide(StoredFireWeatherService, storedFireWeather);
    ctx.provide(TurnContextService, turnContextService);
    const { reader, publisher } = createWorldEntityView();
    ctx.provide(WorldEntityViewService, reader);
    ctx.provide(WorldEntityViewPublisher, publisher);
    return () => publisher.clear();
  },
};
