import type { LggModule, LggPlan } from '../command.ts';
import { defineService } from '../kernel.ts';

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

export type ModelResult = LegacyModelResult | ModelStructureResult;

export interface ModelRoute {
  readonly kind: 'codex';
  readonly provider: 'openai';
  readonly model: string;
  readonly threadId: string;
  readonly turnId: string;
}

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
  readonly provider?: 'openai';
  readonly code?: string;
}

export interface ModelPlanOptions {
  /** Allows structure results alongside the existing command and clarification results. */
  readonly accepts?: 'structure-v1';
  /** Cancels this caller's pending response read. It stays local to the client. */
  readonly signal?: AbortSignal;
}

export interface PlannerService {
  status(): Promise<ModelPlanStatus>;
  /**
   * Produces a validated wire proposal or clarification. Omit accepts for the
   * legacy result set. Caller cancellation returns MODEL_PLAN_CANCELLED with the
   * request ID. The world transaction path owns already admitted writes.
   */
  plan(requestId: string, input: string, options?: ModelPlanOptions): Promise<ModelPlanResponse>;
}

export const PlannerService = defineService<PlannerService>('planner@1');
