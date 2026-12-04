import type { AssetRegistry } from '@forgeax/engine/assets-runtime';
import type { World } from '@forgeax/engine/ecs';
import { defineService } from '../kernel.ts';
import type { Vec3 } from '../world.ts';
import type { FireWeatherSession, WeatherState } from './fire-weather.ts';

export interface FireWeatherRenderHost {
  readonly world: World;
  readonly assets: Pick<AssetRegistry, 'create' | 'release'>;
}

export interface FireWeatherRenderBinding {
  readonly entity: number;
  readonly instanceId: string;
  readonly partId: string;
  readonly semanticClass: 'environment/fire' | 'environment/rain';
}

export interface FireWeatherRenderFrame {
  readonly simTick: number;
  readonly worldRevision: number;
  readonly weather: WeatherState;
  readonly burningCells: number;
  readonly rainDrops: number;
}

export type FireWeatherRenderUpdate =
  | { readonly ok: true; readonly changed: boolean; readonly frame: FireWeatherRenderFrame }
  | { readonly ok: false; readonly reason: 'NO_FIELD' | 'STALE_FIELD' | 'INVALID_FOCUS' | 'RENDER_FAILED'; readonly message: string };

export interface FireWeatherRenderSession {
  /** Synchronizes native visuals from one completed field step, around the same world-space focus used on replay. */
  sync(focusMeters: Vec3): FireWeatherRenderUpdate;
  /** Stable native draw identities for the corresponding scene submission after a successful sync. */
  bindings(): readonly FireWeatherRenderBinding[];
  /** Removes this scene's native rain and ground-fire visuals. */
  dispose(): void;
}

export interface FireWeatherRenderService {
  bind(host: FireWeatherRenderHost, field: Pick<FireWeatherSession, 'read' | 'sampleSource'>, seed: number): FireWeatherRenderSession;
}

export const FireWeatherRenderService = defineService<FireWeatherRenderService>('fire-weather-render@1');
