import type { LggModule, LggPlan } from '../command.ts';
import { defineService } from '../kernel.ts';
import type { Vec3 } from '../world.ts';
import type { EntityQueryFilters, EntityQueryRequest } from './entity-query.ts';
import type { SurfacePatch } from './material.ts';

export type DoorColor = '#aa3a2b' | '#315ebf' | '#307e57' | '#cb9129' | '#995d39';

/** Plan proposals understood by the existing text command adapter. */
export type ModelCommand =
  | { readonly type: 'build' | 'add-floor' | 'undo' }
  | { readonly type: 'paint-door'; readonly color: DoorColor };

export type LegacyModelResult =
  | { readonly kind: 'command'; readonly command: ModelCommand }
  | { readonly kind: 'clarification'; readonly message: string };

/**
 * A provisional structure using anchor-relative integer cells at 0.25 m each.
 * The host translates plan bounds, module bounds, and cutouts into world cells
 * once before compilation and admission against the current world snapshot.
 */
export type ModelStructureResult = {
  readonly kind: 'structure';
  readonly plan: LggPlan;
  readonly modules: readonly LggModule[];
};

export type ModelStructureEditDestination =
  | { readonly kind: 'absolute'; readonly positionMeters: Vec3 }
  | { readonly kind: 'view-relative'; readonly anchorRef: string; readonly side: 'left' | 'right'; readonly offsetMeters: number };

export type ModelStructureMotionMode = 'static' | 'walk' | 'trot' | 'orbit' | 'figure8';

export type ModelStructureEdit =
  | { readonly operation: 'delete'; readonly objectRef: string }
  | { readonly operation: 'motion'; readonly objectRef: string; readonly motion: ModelStructureMotionMode }
  | {
      readonly operation: 'pose';
      readonly objectRef: string;
      readonly quarterTurns: -1 | 0 | 1;
      readonly destination: ModelStructureEditDestination | null;
    };

export type ModelEditResult = { readonly kind: 'edit'; readonly edit: ModelStructureEdit };

/** The host binds these transient references to the current selection and world before admission. */
export interface ModelEditContext {
  readonly objects: readonly { readonly ref: string; readonly label: string }[];
  readonly anchors: readonly { readonly ref: string; readonly label: string }[];
}

export type ModelImageAnalysisResult = { readonly kind: 'image-analysis'; readonly message: string };

export interface ModelEntityQuery {
  readonly filters?: Pick<EntityQueryFilters, 'name' | 'role' | 'area' | 'source'>;
  readonly order?: EntityQueryRequest['order'];
  readonly limit?: number;
}

export type ModelQueryResult = { readonly kind: 'query'; readonly query: ModelEntityQuery };

export interface ModelWaterContext {
  /** Up to 32 request-local references, issued in w1..w32 order by the host. */
  readonly sources: readonly { readonly ref: string; readonly label: string }[];
}

export interface ModelSceneObjectSummary {
  readonly title: string;
  readonly ref?: string;
  readonly mobility?: 'static' | 'pushable' | 'flying';
  readonly motion?: ModelStructureMotionMode;
  readonly altitudeMeters?: number;
  readonly forwardMeters: number;
  readonly rightMeters: number;
  readonly widthMeters: number;
  readonly heightMeters: number;
  readonly depthMeters: number;
}

export interface ModelIndoorContext {
  readonly roomTitle: string;
  readonly forwardMinMeters: number;
  readonly forwardMaxMeters: number;
  readonly rightMinMeters: number;
  readonly rightMaxMeters: number;
  readonly ceilingHeightMeters: number;
}

export interface ModelDialogueTurn {
  readonly role: 'player' | 'assistant';
  readonly text: string;
}

/** Sanitized player-relative spatial context so the model can estimate natural non-overlapping placement. */
export interface ModelSceneContext {
  readonly existingStructures: readonly ModelSceneObjectSummary[];
  readonly indoorContext?: ModelIndoorContext;
  readonly recentDialogue?: readonly ModelDialogueTurn[];
}

interface ModelWaterRates {
  /** Target depth from 0.05 to 2 metres. Omit to use the field's default or existing value. */
  readonly depthMeters?: number;
  /** Inlet rate from 0.1 to 3 metres per second, subject to the field's resolution. */
  readonly inletMetersPerSecond?: number;
}

export type ModelWaterIntent =
  | ({ readonly kind: 'place-here' } & ModelWaterRates)
  | ({ readonly kind: 'update'; readonly sourceRef: string; readonly moveHere?: true } & ModelWaterRates)
  | { readonly kind: 'remove'; readonly sourceRef: string };

/** The host resolves a source reference or the player's position before field planning and admission. */
export type ModelWaterResult = { readonly kind: 'water'; readonly water: ModelWaterIntent };

export interface ModelTeleportAuthorization {
  readonly targetText: string;
  /** Present only when the player's own command explicitly permits an unsupported landing. */
  readonly allowAirborne?: true;
}

export interface ModelTeleportContext {
  /** Host-resolved request-local references. Zero or multiple matches require clarification. */
  readonly targets: readonly { readonly ref: string; readonly label: string }[];
  readonly allowAirborne?: true;
}

/** The provider proposes a reference. The host supplies authorization and resolves the real landing point. */
export type ModelTeleportResult = { readonly kind: 'teleport'; readonly teleport: { readonly targetRef: string } };

/** Authorized clauses in the player's own words, in their original order, with at most eight edits. */
export interface ModelSurfaceAuthorization {
  readonly edits: readonly {
    readonly targetText: string;
    readonly presetText: string;
    /** Explicit parameter values from this clause. The host resolves the preset and keeps these values local. */
    readonly values?: Omit<NonNullable<SurfacePatch['values']>, 'preset' | 'category'>;
  }[];
}

interface ModelSurfacePair {
  /** A request-local surface reference from s1 through s8, unique in this batch. */
  readonly targetRef: string;
  readonly targetLabel: string;
  /** A request-local reference from p1 through p8. A named preset can be shared by multiple surfaces. */
  readonly presetRef: string;
  readonly presetLabel: string;
}

export interface ModelSurfaceContext {
  /** All authorized clauses in order, or an empty list for a material request that requires clarification. */
  readonly pairs: readonly ModelSurfacePair[];
}

/** A preview proposal repeats the complete ordered pairs. The host owns real refs, versions, values and confirmation. */
export type ModelSurfaceResult = {
  readonly kind: 'surface';
  readonly surface: { readonly edits: readonly Pick<ModelSurfacePair, 'targetRef' | 'presetRef'>[] };
};

export type ModelWindToward = 'east' | 'south' | 'west' | 'north';

export interface ModelWeatherWish {
  readonly kind: 'weather';
  readonly rain?: 'start' | 'stop';
  readonly windToward?: ModelWindToward;
}

export type ModelFireWeatherAuthorization =
  | { readonly kind: 'ignite-here' }
  | ModelWeatherWish
  | { readonly kind: 'clarify' };

export type ModelFireWeatherIntent =
  | { readonly kind: 'ignite-here'; readonly targetRef: 'f1' }
  | ModelWeatherWish;

export interface ModelFireWeatherContext {
  /** Null permits clarification only when no standing support or unambiguous target exists. */
  readonly proposal: ModelFireWeatherIntent | null;
}

export type ModelFireWeatherResult = {
  readonly kind: 'fire-weather';
  readonly fireWeather: ModelFireWeatherIntent;
};

export type ModelReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
export type ModelServiceTier = 'default' | 'priority';

export type ModelWorldBatchPatchDestination =
  | { readonly kind: 'absolute'; readonly positionMeters: Vec3 }
  | { readonly kind: 'player-relative'; readonly forwardMeters: number; readonly rightMeters: number }
  | { readonly kind: 'view-relative'; readonly anchorRef: string; readonly side: 'left' | 'right'; readonly offsetMeters: number };

export interface ModelWorldBatchRecolor {
  readonly fromMaterialId?: string;
  readonly toMaterialId: string;
}

export type ModelWorldBatchOp =
  | {
      readonly op: 'spawn';
      readonly bindRef?: string;
      readonly structure: ModelStructureResult;
    }
  | {
      readonly op: 'patch';
      readonly objectRef: string;
      readonly mobility?: 'static' | 'pushable' | 'flying';
      readonly motion?: ModelStructureMotionMode;
      readonly snapToGround?: boolean;
      readonly altitudeMeters?: number;
      readonly quarterTurns?: -1 | 0 | 1;
      readonly destination?: ModelWorldBatchPatchDestination;
      readonly scaleFactor?: number;
      readonly recolor?: ModelWorldBatchRecolor;
      readonly rename?: string;
    }
  | {
      readonly op: 'delete';
      readonly objectRef: string;
    }
  | {
      readonly op: 'water';
      readonly mode: 'place' | 'remove';
      readonly targetRef?: string;
      readonly placement?: 'top' | 'center' | 'player-feet';
      readonly depthMeters?: number;
      readonly inletMetersPerSecond?: number;
    }
  | {
      readonly op: 'environment';
      readonly preset?: 'day' | 'dusk' | 'night' | 'fog';
      readonly rain?: 'start' | 'stop';
      readonly windToward?: ModelWindToward;
    };

export type ModelWorldBatchResult = {
  readonly kind: 'world-batch';
  readonly operations: readonly ModelWorldBatchOp[];
};

export type ModelResult = LegacyModelResult | ModelStructureResult | ModelEditResult | ModelImageAnalysisResult |
  ModelQueryResult | ModelWaterResult | ModelTeleportResult | ModelSurfaceResult | ModelFireWeatherResult |
  ModelWorldBatchResult;

export interface ModelRoute {
  readonly kind: 'codex';
  readonly provider: 'openai';
  readonly model: string;
  readonly threadId: string;
  readonly turnId: string;
  readonly serviceTier?: 'priority';
  readonly requestedReasoningEffort?: ModelReasoningEffort;
}

export type PlannerAdapterKind = 'codex' | 'claude-stream-json';

export interface ModelPlanSuccess {
  readonly ok: true;
  readonly requestId: string;
  readonly route: ModelRoute;
  readonly result: ModelResult;
  /** Exact assistant text used to parse this result, when captured within protocol limits and cleared for internal retention. */
  readonly rawOutput?: string;
}

export interface ModelPlanFailure {
  readonly ok: false;
  readonly requestId?: string;
  readonly code: string;
  readonly message: string;
}

export type ModelPlanResponse = ModelPlanSuccess | ModelPlanFailure;

export interface ModelPlanStatus {
  readonly configured: boolean;
  readonly model?: string;
  readonly provider?: 'openai' | 'anthropic';
  readonly code?: string;
}

export type ModelCatalogStatus = {
  readonly ok: true;
  readonly defaultModel: string;
  readonly defaultReasoningEffort?: ModelReasoningEffort;
  readonly defaultServiceTier?: 'priority';
  readonly models: readonly {
    readonly model: string;
    readonly label: string;
    readonly supportsImages: boolean;
    readonly supportsFast?: true;
    readonly supportedReasoningEfforts?: readonly ModelReasoningEffort[];
    readonly defaultReasoningEffort?: ModelReasoningEffort;
  }[];
} | {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
};

export interface ModelImageInput {
  /** Analyze requests accept only image-analysis or clarification. Author requires an explicit text request from the host. */
  readonly mode: 'analyze' | 'author';
  /** An ordered snapshot of up to four prepared static images, each at most 2048 px on its longest side and 1 MiB. */
  readonly references: readonly Blob[];
}

export interface ModelPlanOptions {
  /** `structure-edit-v1` adds edit proposals to the `structure-v1` result set. */
  readonly accepts?: 'structure-v1' | 'structure-edit-v1';
  /** An edit proposal can reference only entries captured for this request. */
  readonly editContext?: ModelEditContext;
  readonly imageInput?: ModelImageInput;
  /** `only` permits a read-only entity query or clarification. `allow` adds queries to the enabled result set. */
  readonly query?: 'allow' | 'only';
  /** Enables water proposals. Empty sources still allows place-here. Incompatible with query-only and image input. */
  readonly water?: ModelWaterContext;
  /** Optional sanitized player-relative spatial context for model-estimated placement. */
  readonly sceneContext?: ModelSceneContext;
  /** Enables a teleport proposal from the provided target context. Incompatible with query-only and image input. */
  readonly teleport?: ModelTeleportContext;
  /** Material requests accept only a surface proposal or clarification. Incompatible with images, query-only and other write proposals. */
  readonly surface?: ModelSurfaceContext;
  /** Fire/weather requests accept only repeating the authorized proposal or clarification. */
  readonly fireWeather?: ModelFireWeatherContext;
  /** Explicit model ID from the provider catalog. When omitted, use the owner-configured default. */
  readonly model?: string;
  /** Explicit service tier for this turn (`default` = standard, `priority` = Fast). */
  readonly serviceTier?: ModelServiceTier;
  /** Explicit reasoning effort for this turn. */
  readonly reasoningEffort?: ModelReasoningEffort;
  /** Cancels this caller's pending response read. It stays local to the client. */
  readonly signal?: AbortSignal;
}

export interface PlannerService {
  status(): Promise<ModelPlanStatus>;
  models?(): Promise<ModelCatalogStatus>;
  /** Interprets the player's own teleport command synchronously, returning null when authorization is absent. */
  teleportAuthorization?(input: string): ModelTeleportAuthorization | null;
  /** Reads explicit surface-edit authorization from the player's own input. A null result grants no preview or write. */
  surfaceAuthorization?(input: string): ModelSurfaceAuthorization | null;
  /** Reads explicit fire or weather authorization from the player's own input (`E2-11`). */
  fireWeatherAuthorization?(input: string): ModelFireWeatherAuthorization | null;
  /**
   * Produces a validated wire result. Without accepts, imageInput, query, water, teleport, surface or fireWeather
   * the legacy result set applies. Caller cancellation returns MODEL_PLAN_CANCELLED with the
   * request ID. The world transaction path owns already admitted writes.
   */
  plan(requestId: string, input: string, options?: ModelPlanOptions): Promise<ModelPlanResponse>;
}

export const PlannerService = defineService<PlannerService>('planner@1');
