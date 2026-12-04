import type { FrameReceipt } from '@forgeax/engine/render';
import type { ModuleDef } from './src/contracts/kernel.ts';
import type { ChunkKey } from './src/contracts/world.ts';
import {
  ChunkSurfaceAdmissionService, ChunkSurfaceService, type ChunkSurfaceAdmissionHost,
} from './src/contracts/services/render.ts';
import { StoredStructureService } from './src/contracts/services/stored-structures.ts';
import type { BrowserWorldState } from './src/contracts/services/world.ts';
import { describeStableSurfaceBindings } from './src/capture/raw-episode.ts';
import { bootstrap } from './src/kernel/index.ts';

type Kernel = Awaited<ReturnType<typeof bootstrap>>;
type AdmissionClock = ReturnType<typeof createPrairieAdmissionClock>;
type PrairieRuntime = Pick<Kernel, 'read'> & { readonly structureAdmissionClock: AdmissionClock };

export interface PrairiePreparationFrame {
  readonly frameId: number;
  readonly deviceGeneration: number;
  readonly graphGeneration: number;
  readonly transitionRevision: number;
}

interface SceneHost extends Omit<ChunkSurfaceAdmissionHost, 'waitForPhysicsBodies'> {
  step(): void;
  hasBody(entity: number): boolean;
  paintPreparation(onReceipt: (receipt: FrameReceipt) => void): Promise<void>;
  ensurePreparationView(onReceipt: (receipt: FrameReceipt) => void): Promise<void>;
  bindSurface(key: ChunkKey, binding: ReturnType<typeof surfaceBinding> | undefined): void;
}

export function createPrairieAdmissionClock() {
  let pending: { run: (simTick: number) => void; reject(error: unknown): void } | undefined;
  let disposed = false;
  const module: ModuleDef = {
    id: 'prairie-structure-admission',
    install(ctx) {
      ctx.schedule({
        id: 'prairie-structure-admission.run',
        phase: 'admit',
        run({ simTick }) {
          const next = pending;
          pending = undefined;
          next?.run(simTick);
        },
      });
      return () => {
        disposed = true;
        pending?.reject(new Error('The prairie admission clock is closed'));
        pending = undefined;
      };
    },
  };
  function schedule(operation: (simTick: number) => void): Promise<void> {
    if (disposed || pending) return Promise.reject(new Error('The prairie admission clock is unavailable'));
    return new Promise((resolve, reject) => {
      pending = {
        reject,
        run(simTick) {
          try {
            operation(simTick);
            resolve();
          } catch (error) {
            reject(error);
          }
        },
      };
    });
  }
  return { module, schedule };
}

function surfaceBinding(key: ChunkKey, entityKey: number) {
  const instance = 'prairie/structure-chunk/' + key;
  return { entityKey, instance, part: instance + '/surface', semantic: 'structure/voxel' };
}

export function describeStructureSurfaces(runtime: Pick<Kernel, 'read'>, state: BrowserWorldState) {
  if (!state.levelBase && !state.structureState) return describeStableSurfaceBindings([]);
  const layer = runtime.read(StoredStructureService).prepareLayer(state);
  if (!layer.ok) throw new Error(layer.message);
  const keys = layer.snapshot?.chunkKeys() ?? [];
  return describeStableSurfaceBindings(keys.map((key, index) => surfaceBinding(key, index)));
}

export async function createPrairieStructureHost(runtime: PrairieRuntime, options: {
  readonly live?: () => boolean;
  readonly onPreparationFrame?: (receipt: PrairiePreparationFrame) => void;
} = {}) {
  const world = runtime.read(StoredStructureService);
  const surfaces = runtime.read(ChunkSurfaceService);
  const admission = runtime.read(ChunkSurfaceAdmissionService);
  const standaloneClock = createPrairieAdmissionClock();
  const standalone = await bootstrap([standaloneClock.module]);
  function atFixedStep(operation: () => void): Promise<void> {
    if (options.live?.()) return runtime.structureAdmissionClock.schedule(operation);
    const queued = standaloneClock.schedule(operation);
    standalone.stepTo(standalone.simTick + 1);
    return queued;
  }
  return {
    close: standalone.dispose,
    attach(host: SceneHost) {
      const { renderer } = host;
      let transitionRevision = 0;
      let finished = false;
      const observePreparation = ({ frameId, deviceGeneration, graphGeneration }: FrameReceipt) => {
        if (!options.onPreparationFrame) return;
        if (!Number.isSafeInteger(frameId) || !Number.isSafeInteger(deviceGeneration) ||
            graphGeneration === undefined || !Number.isSafeInteger(graphGeneration)) {
          throw new Error('The renderer omitted a preparation frame identity');
        }
        options.onPreparationFrame({ frameId, deviceGeneration, graphGeneration, transitionRevision });
      };
      const layer = admission.create({
        world: host.world,
        assets: host.assets,
        resolveMaterial: host.resolveMaterial,
        waitForPhysicsBodies(entities) {
          return atFixedStep(() => {
            host.step();
            if (entities.some(entity => !host.hasBody(entity))) throw new Error('Native structure bodies did not synchronize');
          });
        },
        renderer: {
          prepareDynamicGeometryCandidates: renderer.prepareDynamicGeometryCandidates.bind(renderer),
          async prepareDynamicGeometryPipelines(candidates, options) {
            let settled = false;
            const abort = new AbortController();
            const signal = options?.signal ? AbortSignal.any([options.signal, abort.signal]) : abort.signal;
            const preparing = renderer.prepareDynamicGeometryPipelines(candidates, { signal }).finally(() => { settled = true; });
            void preparing.catch(() => {});
            try {
              while (!settled) await host.paintPreparation(observePreparation);
              return await preparing;
            } finally {
              abort.abort();
            }
          },
          acceptDynamicGeometryCandidates: renderer.acceptDynamicGeometryCandidates.bind(renderer),
          cancelDynamicGeometry: renderer.cancelDynamicGeometry.bind(renderer),
          retireDynamicGeometry: renderer.retireDynamicGeometry.bind(renderer),
          retireSupersededDynamicGeometry: renderer.retireSupersededDynamicGeometry.bind(renderer),
          dynamicGeometryReceipt: renderer.dynamicGeometryReceipt.bind(renderer),
        },
      });
      return {
        async stage(before: BrowserWorldState, after: BrowserWorldState) {
          if (!before.levelBase && !after.levelBase && !before.structureState && !after.structureState) return undefined;
          const prepared = after.levelBase && !before.levelBase ? world.prepareLayer(after) : world.prepareLayer(after, before);
          if (!prepared.ok) throw new Error(prepared.message);
          if (!prepared.snapshot || !prepared.surfaceKeys.length) return undefined;
          transitionRevision = after.revision;
          await host.ensurePreparationView(observePreparation);
          const artifacts = await surfaces.prepare(prepared.snapshot, prepared.surfaceKeys);
          const staged = await layer.stage(artifacts);
          try {
            await atFixedStep(() => {
              staged.enqueue();
              host.step();
            });
          } catch (error) {
            if (staged.inspect().status === 'prepared') staged.cancel();
            throw error;
          }
          const ready = staged.inspect();
          if (ready.status !== 'native-ready') {
            throw ready.status === 'rejected' ? ready.error : new Error('Native structure admission did not finish');
          }
          return () => {
            staged.finalize();
            for (const { key, visualEntity } of ready.chunks) {
              host.bindSurface(key, visualEntity === undefined ? undefined : surfaceBinding(key, visualEntity));
            }
          };
        },
        close() {
          if (finished) return;
          finished = true;
          try { layer.dispose(); }
          finally { standalone.dispose(); }
        },
      };
    },
  };
}
