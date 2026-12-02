import type { Page } from 'playwright';

export interface PerfScenario {
  readonly id: string;
  readonly timeoutMs?: number;
  run(context: { page: Page; origin: string }): Promise<PerfSamples>;
}

export interface PerfSamples {
  readonly samples: Readonly<Record<string, readonly number[]>>;
  readonly details?: object;
}
