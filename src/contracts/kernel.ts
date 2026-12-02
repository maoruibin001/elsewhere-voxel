import type { AppLogger, FixedStep } from './app.ts';
import type { TimingPoint } from './command.ts';
import type { WorkerPool } from './workers.ts';

export type Disposer = () => void;

export interface ServiceToken<T> {
  readonly id: string;
  readonly _t?: T;
}

export interface RegistryToken<K extends string, V> {
  readonly id: string;
  readonly _types?: readonly [K, V];
}

export interface EventToken<T> {
  readonly id: string;
  readonly _t?: T;
}

export const defineService = <T>(id: string): ServiceToken<T> => ({ id });
export const defineRegistry = <K extends string, V>(id: string): RegistryToken<K, V> => ({ id });
export const defineEvent = <T>(id: string): EventToken<T> => ({ id });

export const PHASES = [
  'input', 'control', 'physics-pre', 'physics', 'behavior', 'sim',
  'rules', 'growth', 'admit', 'post', 'record',
] as const;
export type Phase = typeof PHASES[number];

export const FRAME_STAGES = ['pre-render', 'render', 'post-render'] as const;
export type FrameStage = typeof FRAME_STAGES[number];

export interface SystemDef {
  readonly id: string;
  readonly phase: Phase;
  readonly order?: number;
  readonly budgetMs?: number;
  /** The kernel reuses the step object. Copy its values before retaining them. */
  run(step: FixedStep): void;
}

export interface FrameInfo {
  readonly frameId: number;
  readonly simTick: number;
  readonly deltaMs: number;
  readonly alpha: number;
  readonly steps: number;
  readonly droppedSteps: number;
}

export interface FrameSystemDef {
  readonly id: string;
  readonly stage: FrameStage;
  readonly budgetMs?: number;
  /** The kernel reuses the frame object. Copy its values before retaining them. */
  run(frame: FrameInfo): void;
}

export interface FrameMetrics {
  readonly drawCalls?: number;
  readonly triangles?: number;
  readonly activeChunks?: number;
}

export interface RandomStream {
  readonly state: number;
  nextUint32(): number;
  nextFloat(): number;
}

export interface RegistryView<K extends string, V> {
  get(key: K): V | undefined;
  list(): readonly (readonly [K, V])[];
}

export interface EventBus {
  on<T>(token: EventToken<T>, listener: (payload: T) => void): Disposer;
  /** Events queued during delivery become eligible at the next phase boundary. */
  emit<T>(token: EventToken<T>, payload: T): void;
}

export interface Telemetry {
  mark(point: TimingPoint): void;
  span(name: string): Disposer;
  exportJson(): string;
}

export interface ModuleContext {
  readonly logger: AppLogger;
  provide<T>(token: ServiceToken<T>, impl: T): void;
  use<T>(token: ServiceToken<T>): T;
  tryUse<T>(token: ServiceToken<T>): T | undefined;
  extend<K extends string, V>(reg: RegistryToken<K, V>, key: K, value: V): void;
  registry<K extends string, V>(reg: RegistryToken<K, V>): RegistryView<K, V>;
  schedule(system: SystemDef): Disposer;
  onFrame(system: FrameSystemDef): Disposer;
  rng(streamName: string): RandomStream;
  readonly events: EventBus;
  readonly telemetry: Telemetry;
  readonly workers: WorkerPool;
}

export interface ModuleDef {
  readonly id: string;
  readonly requires?: readonly ServiceToken<unknown>[];
  readonly provides?: readonly ServiceToken<unknown>[];
  readonly capabilities?: readonly string[];
  readonly deterministic?: boolean;
  install(ctx: ModuleContext): void | Disposer | Promise<void | Disposer>;
}
