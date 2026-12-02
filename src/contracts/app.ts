export interface FixedStep {
  /** Simulation starts with state at tick 0. The first step runs at tick 1. */
  readonly simTick: number;
  readonly deltaSeconds: number;
}

export type FixedUpdate = (step: FixedStep) => void;

export interface AppLogger {
  info(message: string, context?: unknown): void;
  warn(message: string, context?: unknown): void;
  error(message: string, context?: unknown): void;
}
