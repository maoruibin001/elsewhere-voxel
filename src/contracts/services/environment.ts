import type { EntityHandle, World } from '@forgeax/engine/ecs';
import { defineService } from '../kernel.ts';
import type { EnvironmentState } from '../world.ts';
import type { BrowserWorldState, CheckpointPlan, WorldStoreFailure } from './world.ts';

export type EnvironmentPatch = Omit<Partial<EnvironmentState>, 'fog'> & {
  readonly fog?: Partial<EnvironmentState['fog']>;
};

export interface EnvironmentRenderSnapshot {
  readonly committed: EnvironmentState;
  readonly visible: EnvironmentState;
  readonly previewRevision: number | null;
}

export type EnvironmentRenderResult = { readonly ok: true; readonly snapshot: EnvironmentRenderSnapshot } | WorldStoreFailure;

export interface EnvironmentRenderHost {
  readonly world: World;
  readonly sun: EntityHandle;
  readonly camera: EntityHandle;
}

export interface EnvironmentRenderSession {
  read(): EnvironmentRenderSnapshot;
  preview(patch: EnvironmentPatch): EnvironmentRenderResult;
  /** Previews a complete saved setting, replacing rather than merging its optional fields. */
  previewState(environment: EnvironmentState): EnvironmentRenderResult;
  cancel(): EnvironmentRenderResult;
  /** Reads the active preview without publishing it. The host uses the world transaction to commit. */
  prepareCommit(expectedPreviewRevision: number): { readonly ok: true; readonly environment: EnvironmentState } | WorldStoreFailure;
  /** Applies actual restored or successfully persisted state. */
  syncCommitted(environment: EnvironmentState): EnvironmentRenderResult;
  dispose(): void;
}

export interface EnvironmentRenderService {
  presets(): readonly { readonly id: string; readonly name: string; readonly environment: EnvironmentState }[];
  bind(host: EnvironmentRenderHost, initial: EnvironmentState): EnvironmentRenderSession;
}

export type StoredEnvironmentRequest = { readonly expectedRevision: number } & (
  | { readonly kind: 'apply'; readonly environment: EnvironmentState; readonly saveAs?: string }
  | { readonly kind: 'save'; readonly name: string }
);

export interface StoredEnvironmentService {
  planEdit(state: BrowserWorldState, request: StoredEnvironmentRequest): CheckpointPlan;
  /** Returns null when a different world action has priority, or there is no environment edit to undo. */
  planUndo(state: BrowserWorldState): CheckpointPlan | null;
}

export const EnvironmentRenderService = defineService<EnvironmentRenderService>('environment-render@1');
export const StoredEnvironmentService = defineService<StoredEnvironmentService>('stored-environment@1');
