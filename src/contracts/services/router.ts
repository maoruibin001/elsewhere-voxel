import { defineRegistry, defineService } from '../kernel.ts';
import type { ModelCommand } from './planner.ts';

export interface ParserRule {
  /** Deterministically matches an already normalized phrase. Return null to continue to the next rule. */
  parse(phrase: string): ModelCommand | null;
}

export const ParserRules = defineRegistry<string, ParserRule>('parser-rules@1');

export interface RouterService {
  /**
   * Applies NFKC once, then removes matches of `/[\s，。！？、,.!?]/gu`.
   * Evaluates rules in registry key order and returns the first match, or null.
   * The caller owns route selection, feedback, and world admission.
   */
  parseLocal(text: string): ModelCommand | null;
}

export const RouterService = defineService<RouterService>('router@1');
