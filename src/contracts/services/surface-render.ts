import type { AssetRegistry } from '@forgeax/engine/assets-runtime';
import type { EntityHandle, World } from '@forgeax/engine/ecs';
import type { AssetHandle } from '@forgeax/engine/types';
import { defineService } from '../kernel.ts';
import type { Ref } from '../world.ts';
import type { SurfaceEditPlan } from './material.ts';
import type { StoredSurfaceProjection } from './stored-surface.ts';

export interface SurfaceRenderBinding {
  readonly ref: Ref;
  readonly entity: EntityHandle;
  /** Independently addressable material slot in the active scene. */
  readonly slot: number;
  /** Latest material from the scene's normal path, before applying surface overrides. */
  readonly baseMaterial: AssetHandle<'material'>;
}

export interface SurfaceRenderInput {
  readonly worldId: string;
  readonly sessionEpoch: number;
  readonly worldRevision: number;
  readonly bindings: readonly SurfaceRenderBinding[];
  readonly committed?: Pick<StoredSurfaceProjection, 'worldId' | 'worldRevision' | 'read'>;
  /** Omit to clear the transient preview and show the committed projection. */
  readonly preview?: SurfaceEditPlan;
}

export type SurfaceRenderResult = { readonly ok: true; readonly changedSlots: number } | {
  readonly ok: false;
  readonly reason: 'STALE_SCOPE' | 'INVALID_BINDING' | 'NATIVE_UPDATE_FAILED';
  readonly message: string;
};

export interface SurfaceRenderSession {
  /** Resolves current bindings in one batch. Rejection preserves the last successfully presented materials. */
  present(input: SurfaceRenderInput): SurfaceRenderResult;
  /** Releases session-owned materials and restores any surviving slots still owned by the session. */
  dispose(): void;
}

export interface SurfaceRenderService {
  bind(host: { readonly world: World; readonly assets: Pick<AssetRegistry, 'create' | 'release' | 'validate'> }): SurfaceRenderSession;
}

export const SurfaceRenderService = defineService<SurfaceRenderService>('surface-render@1');
