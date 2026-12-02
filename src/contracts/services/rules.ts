import { defineRegistry, defineService } from '../kernel.ts';
import type { BehaviorSpec } from '../world.ts';

export type RuleTiming = {
  /** Absolute trigger tick, strictly after the observed initial tick. */
  readonly firstTick: number;
  readonly periodTicks: number;
  readonly cooldownTicks: number;
};

export interface RuleKind {
  /** Validates the spec and compiles a deterministic timing schedule on the cold configuration path. */
  compile(spec: BehaviorSpec, initialTick: number): RuleTiming;
}

/** Keys match BehaviorSpec.type. The rule identity comes from BehaviorSpec.behaviorId. */
export const RuleKinds = defineRegistry<string, RuleKind>('rule-kinds@1');

export type RuleRequest = {
  ruleId: string;
  simTick: number;
};

export interface RuleScheduleOptions {
  /** Logical fixed tick immediately before the first step. Defaults to 0. */
  readonly initialTick?: number;
  /** Pending FIFO size from 1 to 1024. Defaults to 1024. */
  readonly requestCapacity?: number;
}

export type RuleScheduleSnapshot = {
  readonly simTick: number;
  readonly requestCapacity: number;
  readonly droppedRequests: number;
  readonly requests: readonly Readonly<RuleRequest>[];
  /** Ordered by rule ID. A null nextDueTick indicates the schedule reached the end of the tick range. */
  readonly rules: readonly (RuleTiming & { readonly ruleId: string; readonly nextDueTick: number | null })[];
};

export interface RuleService {
  /**
   * Installs up to 256 authorized specs before the first rules step. A rejected
   * configuration leaves the previous schedule intact. Tick values are uint32,
   * periods are positive, and subsequent triggers align to the period at or after
   * the cooldown boundary.
   */
  configure(specs: readonly BehaviorSpec[], options?: RuleScheduleOptions): void;
  /**
   * The rules phase appends activations. The admit-phase host takes them in
   * (trigger simTick, ruleId) order, retaining their original trigger ticks.
   * This fills the caller's object on success and leaves it intact if the FIFO is empty.
   * The host resolves a current authorized binding through CommandBus, using the
   * world, session, rule ID and trigger tick as the stable request identity.
   */
  takeRequest(target: RuleRequest): boolean;
  /**
   * Cold readback includes the current session's undrained FIFO in order.
   * A full FIFO keeps existing requests and counts dropped new activations.
   */
  snapshot(): RuleScheduleSnapshot;
}

export const RuleService = defineService<RuleService>('rules@1');
