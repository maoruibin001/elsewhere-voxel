import { defineRegistry, defineService } from '../kernel.ts';
import type { MaterialDef, MaterialId, Ref, Vec3 } from '../world.ts';

export type SurfaceCategory = 'stone' | 'wood' | 'metal' | 'cloth' | 'glass' | 'emissive';

export interface SurfacePresetRef {
  readonly id: MaterialId;
  readonly revision: number;
}

export interface SurfaceAppearance {
  readonly preset: SurfacePresetRef;
  readonly category: SurfaceCategory;
  /** Linear RGB with components in [0, 1]. */
  readonly tint: Vec3;
  /** [0, 1]. */
  readonly roughness: number;
  /** [0, 1]. */
  readonly metallic: number;
  /** [0, 50]. */
  readonly emissive: number;
  /** [0, 2]. */
  readonly normalStrength: number;
  /** [0, 1]. */
  readonly wetness: number;
}

export interface SurfacePreset extends SurfacePresetRef {
  readonly name: string;
  readonly material: MaterialDef;
  readonly appearance: SurfaceAppearance;
}

export interface SurfacePatch {
  /** Loads this exact preset before applying this request's values. */
  readonly preset?: SurfacePresetRef;
  /** If supplied, the preset ID and category must agree with the effective preset. */
  readonly values?: Partial<Omit<SurfaceAppearance, 'preset'>> & { readonly preset?: MaterialId };
}

export interface SurfaceScope {
  readonly worldId: string;
  readonly sessionEpoch: number;
  readonly worldRevision: number;
  readonly selectionToken: string;
}

export interface SurfaceSelection {
  readonly scope: SurfaceScope;
  readonly targets: readonly { readonly ref: Ref; readonly appearance: SurfaceAppearance | null }[];
}

export interface SurfaceEditPlan {
  readonly scope: SurfaceScope;
  readonly changes: readonly { readonly ref: Ref; readonly appearance: SurfaceAppearance }[];
}

export type SurfaceEditFailure = {
  readonly ok: false;
  readonly code: 'INVALID_INPUT' | 'UNKNOWN_PRESET' | 'EMPTY_SELECTION' | 'STALE_SCOPE' | 'STALE_PREVIEW' | 'RESOURCE_LIMIT';
  readonly message: string;
};

export interface SurfacePreviewSession {
  read(): { readonly previewRevision: number; readonly plan: SurfaceEditPlan } | null;
  /** Uses only the host's current authorized selection. A rejected batch leaves the previous preview intact. */
  preview(scope: SurfaceScope, patch: SurfacePatch):
    | { readonly ok: true; readonly previewRevision: number; readonly plan: SurfaceEditPlan }
    | SurfaceEditFailure;
  /** Rechecks current selection and version and returns an immutable proposal for the host's world transaction. */
  prepareCommit(expectedPreviewRevision: number): { readonly ok: true; readonly plan: SurfaceEditPlan } | SurfaceEditFailure;
  cancel(): void;
}

export interface MaterialRegistry {
  list(): readonly SurfacePreset[];
  /** Looks up the requested exact preset revision, including historical revisions. */
  read(ref: SurfacePresetRef): SurfacePreset | undefined;
  /** Looks up physical and semantic data for the highest registered revision of the ID. */
  material(id: MaterialId): MaterialDef | undefined;
  /** The game host provides the resolved authorized selection for each preview and commit check. */
  bindPreview(readSelection: () => SurfaceSelection | undefined): SurfacePreviewSession;
}

/** Registry keys are `${id}@${revision}`. */
export const SurfacePresets = defineRegistry<string, SurfacePreset>('surface-presets@1');
export const MaterialRegistry = defineService<MaterialRegistry>('material-registry@1');
