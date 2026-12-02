import { defineService } from '../kernel.ts';

export type DoorColor = '#aa3a2b' | '#315ebf' | '#307e57' | '#cb9129' | '#995d39';

/** Plan proposals understood by the existing text command adapter. */
export type ModelCommand =
  | { readonly type: 'build' | 'add-floor' | 'undo' }
  | { readonly type: 'paint-door'; readonly color: DoorColor };

export type ModelResult =
  | { readonly kind: 'command'; readonly command: ModelCommand }
  | { readonly kind: 'clarification'; readonly message: string };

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

export interface PlannerService {
  status(): Promise<ModelPlanStatus>;
  /** Produces a proposal or clarification. The game still validates and applies world transactions. */
  plan(requestId: string, input: string): Promise<ModelPlanResponse>;
}

export const PlannerService = defineService<PlannerService>('planner@1');
