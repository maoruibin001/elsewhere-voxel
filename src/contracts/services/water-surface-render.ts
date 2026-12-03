import type { AssetRegistry } from '@forgeax/engine/assets-runtime';
import type { World } from '@forgeax/engine/ecs';
import type { Renderer } from '@forgeax/engine/render';
import { defineService } from '../kernel.ts';
import type { StoredWaterRegion } from './stored-water.ts';
import type { WaterWorldSession } from './water-world.ts';

export interface WaterSurfaceRenderHost {
  readonly world: World;
  readonly assets: Pick<AssetRegistry, 'create' | 'release'>;
  readonly renderer: Pick<Renderer, 'prepareDynamicGeometryCandidates' | 'prepareDynamicGeometryPipelines' |
    'acceptDynamicGeometryCandidates' | 'cancelDynamicGeometry' | 'retireDynamicGeometry' | 'retireSupersededDynamicGeometry' |
    'dynamicGeometryReceipt'>;
}

export interface WaterSurfaceBinding {
  readonly entity: number;
  readonly instanceId: string;
  readonly partId: string;
  readonly semanticClass: 'environment/water';
}

export interface WaterSurfaceUpdate {
  readonly status: 'idle' | 'updated' | 'closed' | 'failed';
  readonly activeTiles: number;
  readonly pendingTiles: number;
  readonly message?: string;
}

export interface WaterSurfaceRenderSession {
  /** Drains the field's dirty stream as its sole consumer and refreshes a bounded native surface batch. */
  refresh(): Promise<WaterSurfaceUpdate>;
  /** Identity of current native render entities, for lookup against their corresponding submitted frame. */
  bindings(): readonly WaterSurfaceBinding[];
  dispose(): void;
}

export interface WaterSurfaceRenderService {
  bind(host: WaterSurfaceRenderHost, region: StoredWaterRegion,
    field: Pick<WaterWorldSession, 'sampleColumn' | 'takeChangedColumns'>): WaterSurfaceRenderSession;
}

export const WaterSurfaceRenderService = defineService<WaterSurfaceRenderService>('water-surface-render@1');
