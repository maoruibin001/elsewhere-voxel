import type { AppLogger } from '../contracts/app.ts';
import {
  FRAME_STAGES, PHASES,
  type Disposer, type FrameInfo, type FrameMetrics, type FrameSystemDef, type ModuleContext,
  type ModuleDef, type RandomStream, type RegistryToken, type RegistryView, type ServiceToken, type SystemDef,
} from '../contracts/kernel.ts';
import { createEventBus } from './event-bus.ts';
import { createFixedCounter } from './fixed-loop.ts';
import { createSeededRandom } from './seeded-random.ts';
import { createTelemetry } from './telemetry.ts';
import { createWorkerPool } from './worker-pool.ts';

export interface BootstrapOptions {
  readonly seed?: number;
  readonly tickRateHz?: number;
  readonly logger?: AppLogger;
  /** Host clock for telemetry only. Simulation code receives only fixed increments. */
  readonly clock?: () => number;
  readonly workerConcurrency?: number;
}

const MAX_CATCH_UP = 5;

function orderedModules(modules: readonly ModuleDef[]) {
  const moduleIds = new Set<string>();
  const providers = new Map<string, string>();
  for (const module of modules) {
    if (!module.id || moduleIds.has(module.id)) throw new Error('Duplicate or empty module id: ' + module.id);
    moduleIds.add(module.id);
    for (const token of module.provides ?? []) {
      const previous = providers.get(token.id);
      if (!token.id || previous !== undefined) {
        throw new Error('Duplicate or empty service ' + token.id + ' provided by ' + previous + ' and ' + module.id);
      }
      providers.set(token.id, module.id);
    }
  }

  for (const module of modules) {
    for (const token of module.requires ?? []) {
      if (!providers.has(token.id)) throw new Error('Module ' + module.id + ' requires missing service ' + token.id);
    }
  }

  const waiting = [...modules].sort((left, right) => compareIds(left.id, right.id));
  const installed = new Set<string>();
  const order: ModuleDef[] = [];
  while (waiting.length) {
    const next = waiting.findIndex((mod) => !mod.requires ||
      mod.requires.every((token) => installed.has(providers.get(token.id)!)));
    if (next < 0) throw new Error('Module dependency cycle among ' + waiting.map((mod) => mod.id).join(', '));
    const module = waiting.splice(next, 1)[0]!;
    installed.add(module.id);
    order.push(module);
  }
  return order;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function streamSeed(seed: number, moduleId: string, streamName: string): number {
  let value = (seed ^ 2166136261) >>> 0;
  value = Math.imul(value ^ moduleId.length, 16777619);
  for (let index = 0; index < moduleId.length; index++) value = Math.imul(value ^ moduleId.charCodeAt(index), 16777619);
  value = Math.imul(value ^ streamName.length, 16777619);
  for (let index = 0; index < streamName.length; index++) value = Math.imul(value ^ streamName.charCodeAt(index), 16777619);
  return value >>> 0;
}

interface Scheduled<Definition> {
  active: boolean;
  readonly definition: Definition;
  readonly record: (durationMs: number) => void;
}

interface RegistryState {
  readonly values: Map<string, unknown>;
  readonly view: RegistryView<string, unknown>;
  entries: readonly (readonly [string, unknown])[] | undefined;
}

function startRegistry(): RegistryState {
  const values = new Map<string, unknown>();
  const state: RegistryState = {
    values,
    entries: undefined,
    view: Object.freeze({
      get: (key: string) => values.get(key),
      list() {
        state.entries ??= Object.freeze([...values.entries()]
          .sort(([left], [right]) => compareIds(left, right)).map((entry) => Object.freeze(entry)));
        return state.entries;
      },
    }),
  };
  return state;
}

function requireSynchronous(result: unknown, systemId: string) {
  if (result && typeof (result as { then?: unknown }).then === 'function') {
    // The runtime reports a synchronous failure immediately. Consume the invalid callback's
    // rejection too so it cannot surface as an unrelated unhandled rejection later.
    void Promise.resolve(result).catch(() => {});
    throw new TypeError('System must finish synchronously: ' + systemId);
  }
}

export async function bootstrap(modules: readonly ModuleDef[], options: BootstrapOptions = {}) {
  const order = orderedModules(modules);
  const seed = options.seed ?? 0;
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Invalid simulation seed');

  const clock = options.clock ?? (() => performance.now());
  const logger = options.logger ?? console;
  const workerCount = options.workerConcurrency ?? Math.max(1, Math.min(4, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1));
  const workerPool = createWorkerPool(workerCount);
  const events = createEventBus();
  const monitor = createTelemetry(clock);
  const fixedTimer = monitor.createTimer('fixed-step', 6);
  const services = new Map<string, unknown>();
  const registries = new Map<string, RegistryState>();
  const fixed = new Map(PHASES.map((phase) => [phase, [] as Scheduled<SystemDef>[]]));
  const frames = new Map(FRAME_STAGES.map((stage) => [stage, [] as Scheduled<FrameSystemDef>[]]));
  const fixedOrder = PHASES.map((phase) => fixed.get(phase)!);
  const renderOrder = FRAME_STAGES.map((stage) => frames.get(stage)!);
  const systemIds = new Set<string>();
  const frameIds = new Set<string>();
  const cleanups: Disposer[] = [];
  let installation: string | undefined;
  let disposed = false;
  let running = false;
  let failed = false;
  let remainder = 0;
  const rate = options.tickRateHz ?? 60;
  const step = { simTick: 0, deltaSeconds: 0 };
  const frame = { frameId: 0, simTick: 0, deltaMs: 0, alpha: 0, steps: 0, droppedSteps: 0 };

  function read<T>(token: ServiceToken<T>): T | undefined {
    return services.get(token.id) as T | undefined;
  }

  function use<T>(token: ServiceToken<T>): T {
    const value = read(token);
    if (value === undefined) throw new Error('Service is unavailable: ' + token.id);
    return value;
  }

  function registry<K extends string, V>(token: RegistryToken<K, V>): RegistryView<K, V> {
    let state = registries.get(token.id);
    if (!state) {
      if (running || disposed) throw new Error('Registry was not opened during installation: ' + token.id);
      state = startRegistry();
      registries.set(token.id, state);
    }
    return state.view as RegistryView<K, V>;
  }

  function assertInstalling(id: string) {
    if (installation !== id) throw new Error('Module registration is restricted to installation: ' + id);
  }

  function schedule<Definition extends { id: string; budgetMs?: number }>(
    list: Scheduled<Definition>[] | undefined, ids: Set<string>, prefix: string, definition: Definition,
  ): Disposer {
    if (!list) throw new Error('Unknown system phase or render stage: ' + definition.id);
    if (!definition.id || ids.has(definition.id)) throw new Error('Duplicate or empty system id: ' + definition.id);
    if (definition.budgetMs !== undefined && (!Number.isFinite(definition.budgetMs) || definition.budgetMs < 0)) {
      throw new RangeError('Invalid system budget: ' + definition.id);
    }
    ids.add(definition.id);
    const slot = { active: true, definition, record: monitor.createTimer(prefix + definition.id, definition.budgetMs) };
    list.push(slot);
    return () => { slot.active = false; };
  }

  function dispose(): void {
    if (disposed) return;
    if (running) throw new Error('Cannot dispose the kernel while it is advancing');
    disposed = true;

    const errors: unknown[] = [];
    for (let index = cleanups.length - 1; index >= 0; index--) {
      try { cleanups[index]!(); }
      catch (error) { errors.push(error); }
    }
    events.dispose();
    workerPool.dispose();
    services.clear();
    for (const registryState of registries.values()) {
      registryState.values.clear();
      registryState.entries = undefined;
    }
    registries.clear();
    cleanups.length = 0;
    if (errors.length) throw new AggregateError(errors, 'Module cleanup failed');
  }

  const driver = createFixedCounter(rate, (simTick, deltaSeconds) => {
    const started = clock();
    step.simTick = simTick;
    step.deltaSeconds = deltaSeconds;
    for (let phaseIndex = 0; phaseIndex < fixedOrder.length; phaseIndex++) {
      const systems = fixedOrder[phaseIndex]!;
      for (let index = 0; index < systems.length; index++) {
        const system = systems[index]!;
        if (!system.active) continue;
        const systemStart = clock();
        requireSynchronous(system.definition.run(step), system.definition.id);
        system.record(clock() - systemStart);
      }
      events.flush();
    }
    fixedTimer(clock() - started);
  });

  try {
    for (const module of order) {
      installation = module.id;
      const providedIds = new Set(module.provides?.map((token) => token.id));
      const requiredIds = new Set(module.requires?.map((token) => token.id));
      const streams = new Map<string, RandomStream>();
      const context: ModuleContext = {
        logger,
        telemetry: monitor.telemetry,
        workers: workerPool.workers,
        events: {
          emit: events.bus.emit,
          on(token, listener) {
            assertInstalling(module.id);
            return events.bus.on(token, listener);
          },
        },
        provide(token, implementation) {
          assertInstalling(module.id);
          if (!providedIds.has(token.id)) throw new Error('Module ' + module.id + ' did not declare service ' + token.id);
          if (services.has(token.id)) throw new Error('Module ' + module.id + ' registered service twice: ' + token.id);
          if (implementation === undefined) throw new Error('Cannot register an undefined service: ' + token.id);
          services.set(token.id, implementation);
        },
        use(token) {
          if (!requiredIds.has(token.id) && !providedIds.has(token.id)) {
            throw new Error('Module ' + module.id + ' did not declare dependency ' + token.id);
          }
          return use(token);
        },
        tryUse: read,
        registry,
        extend(token, key, value) {
          assertInstalling(module.id);
          registry(token);
          const state = registries.get(token.id)!;
          if (state.values.has(key)) throw new Error('Duplicate registration for ' + token.id + ': ' + key);
          state.values.set(key, value);
          state.entries = undefined;
        },
        schedule(system) {
          assertInstalling(module.id);
          if (system.order !== undefined && !Number.isFinite(system.order)) throw new RangeError('Invalid system order: ' + system.id);
          return schedule(fixed.get(system.phase), systemIds, 'fixed:', system);
        },
        onFrame(system) {
          assertInstalling(module.id);
          return schedule(frames.get(system.stage), frameIds, 'frame:', system);
        },
        rng(streamName) {
          let rng = streams.get(streamName);
          if (!rng) {
            assertInstalling(module.id);
            rng = createSeededRandom(streamSeed(seed, module.id, streamName));
            streams.set(streamName, rng);
          }
          return rng;
        },
      };

      const cleanup = await module.install(context);
      if (typeof cleanup === 'function') cleanups.push(cleanup);
      for (const token of module.provides ?? []) {
        if (!services.has(token.id)) throw new Error('Module ' + module.id + ' did not register service ' + token.id);
      }
    }
  } catch (error) {
    try { dispose(); }
    catch (failure) { throw new AggregateError([error, failure], 'Module installation and cleanup failed'); }
    throw error;
  } finally {
    installation = undefined;
  }

  for (const systems of fixedOrder) {
    systems.sort((left, right) => (left.definition.order ?? 0) - (right.definition.order ?? 0) ||
      compareIds(left.definition.id, right.definition.id));
  }
  for (const systems of renderOrder) {
    systems.sort((left, right) => compareIds(left.definition.id, right.definition.id));
  }
  for (const state of registries.values()) state.view.list();

  function assertCanRun() {
    if (disposed) throw new Error('Kernel is disposed');
    if (failed) throw new Error('Kernel advance failed; recreate from a valid snapshot');
    if (running) throw new Error('The kernel cannot advance recursively');
  }

  return {
    moduleIds: Object.freeze(order.map((module) => module.id)),
    deltaSeconds: driver.deltaSeconds,
    get simTick() { return driver.simTick; },
    read: use,
    tryRead: read,
    telemetry: monitor.telemetry,
    stepTo(targetTick: number): void {
      assertCanRun();
      if (!Number.isSafeInteger(targetTick) || targetTick < driver.simTick) throw new RangeError('Invalid target tick');
      running = true;
      try { driver.stepTo(targetTick); }
      catch (error) { failed = true; throw error; }
      finally { running = false; }
    },
    advanceFrame(elapsedMs: number, frameMetrics?: FrameMetrics): FrameInfo {
      assertCanRun();
      if (!Number.isFinite(elapsedMs) || elapsedMs < 0) throw new RangeError('Frame elapsed time must be finite and nonnegative');
      const total = remainder + elapsedMs * rate / 1000;
      // Tolerate clock conversions of exact simulation steps represented as floating point milliseconds.
      const wholeSteps = Math.floor(total + 1e-9);
      if (!Number.isSafeInteger(wholeSteps)) throw new RangeError('Frame elapsed time exceeds the clock range');

      const start = clock();
      running = true;
      try {
        const steps = Math.min(wholeSteps, MAX_CATCH_UP);
        driver.stepTo(driver.simTick + steps);
        remainder = Math.max(0, total - wholeSteps);
        frame.frameId++;
        frame.simTick = driver.simTick;
        frame.deltaMs = elapsedMs;
        frame.alpha = remainder;
        frame.steps = steps;
        frame.droppedSteps = wholeSteps - steps;
        for (let stage = 0; stage < renderOrder.length; stage++) {
          const systems = renderOrder[stage]!;
          for (let index = 0; index < systems.length; index++) {
            const system = systems[index]!;
            if (!system.active) continue;
            const systemStart = clock();
            requireSynchronous(system.definition.run(frame), system.definition.id);
            system.record(clock() - systemStart);
          }
        }
        monitor.recordFrame(frame, clock() - start, frameMetrics, workerPool.workers.queued);
        return frame;
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        running = false;
      }
    },
    dispose,
  };
}
