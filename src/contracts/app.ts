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

export interface AppContext<Engine = unknown> {
  readonly engine: Engine;
  readonly logger: AppLogger;
  /** Registers a synchronous simulation callback and returns its disposer. */
  onFixedUpdate(update: FixedUpdate): () => void;
}

export type Install<Engine = unknown> = (app: AppContext<Engine>) => void | (() => void);
