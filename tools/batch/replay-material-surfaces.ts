import type { MaterialRegistry } from '../../src/contracts/services/material.ts';
import type { StoredSurfaceService } from '../../src/contracts/services/stored-surface.ts';
import type { SurfaceRenderBinding, SurfaceRenderInput, SurfaceRenderResult, SurfaceRenderService } from '../../src/contracts/services/surface-render.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import type { PlayerTeleportEpisodeMetadata } from '../../src/contracts/player-teleport-episode.ts';
import type { ServiceToken } from '../../src/contracts/kernel.ts';
import type { MaterialTransition } from './replay-structure-preparation.ts';
import type { WorldRenderTimelineInput } from './replay-world-timeline.ts';

export interface NativeMaterialSurfaceScene {
  surfaceTargets(worldId: string): readonly (SurfaceRenderBinding & { readonly label: string })[];
  presentSurfaces(input: SurfaceRenderInput): SurfaceRenderResult | undefined;
}

export interface StagedSurfaceAssembly {
  createPrairieSurfaceHost?(catalog: MaterialRegistry, stored: StoredSurfaceService): {
    present(scene: NativeMaterialSurfaceScene, state: BrowserWorldState,
      stamp: Pick<SurfaceRenderInput, 'worldId' | 'sessionEpoch' | 'worldRevision'>): { readonly changedSlots: number };
  };
}

type ReplaySurfaceScope = Pick<PlayerTeleportEpisodeMetadata, 'worldId' | 'sessionEpoch'>;

/** Read only states that are actually rendered, excluding unused named checkpoints. */
export function replayMaterialScope(episode: WorldRenderTimelineInput, recorded?: ReplaySurfaceScope) {
  let source: string | undefined;
  function read(state: BrowserWorldState) {
    for (const edit of state.surfaceState?.edits ?? []) {
      for (const { ref } of edit.changes) {
        source ??= ref.worldId;
        if (ref.worldId !== source || (recorded && ref.worldId !== recorded.worldId)) {
          throw new Error('Offline material replay cannot cross the recorded world slot');
        }
      }
    }
  }
  read(episode.initialState.world);
  for (const transaction of episode.transactions) {
    if (transaction.kind === 'commit' && 'state' in transaction.payload) read(transaction.payload.state);
  }
  return { usesMaterials: source !== undefined,
    worldId: recorded?.worldId ?? source ?? 'prairie', sessionEpoch: recorded?.sessionEpoch ?? 1 };
}

export function materialReplayTransitions(episode: WorldRenderTimelineInput) {
  const transitions = new Map<number, MaterialTransition>();
  let requiresPreparationHost = false;
  let before = episode.initialState.world.surfaceState;
  for (const transaction of episode.transactions) {
    if (transaction.kind !== 'commit' || !('state' in transaction.payload)) continue;
    const after = transaction.payload.state.surfaceState;
    if (before || after) {
      if (JSON.stringify(before) !== JSON.stringify(after)) requiresPreparationHost = true;
      const { worldRevision: transitionRevision, admittedTick, requestId } = transaction;
      transitions.set(transitionRevision, { transitionRevision, admittedTick, requestId });
    }
    before = after;
  }
  return { transitions, requiresPreparationHost };
}

export async function openReplayMaterialSurfaces(game: StagedSurfaceAssembly,
  runtime: { read<T>(token: ServiceToken<T>): T }, scope: ReturnType<typeof replayMaterialScope>) {
  if (!game.createPrairieSurfaceHost) {
    if (scope.usesMaterials) throw new Error('The frozen stage cannot render the recorded durable material slots');
    return;
  }
  const materialContract = '/src/contracts/services/material.js';
  const storedContract = '/src/contracts/services/stored-surface.js';
  const renderContract = '/src/contracts/services/surface-render.js';
  const [{ MaterialRegistry }, { StoredSurfaceService }, { SurfaceRenderService }] = await Promise.all([
    import(materialContract) as Promise<typeof import('../../src/contracts/services/material.ts')>,
    import(storedContract) as Promise<typeof import('../../src/contracts/services/stored-surface.ts')>,
    import(renderContract) as Promise<typeof import('../../src/contracts/services/surface-render.ts')>,
  ]);
  const host = game.createPrairieSurfaceHost(runtime.read(MaterialRegistry), runtime.read(StoredSurfaceService));
  return {
    renderer: runtime.read(SurfaceRenderService),
    present(scene: Partial<NativeMaterialSurfaceScene>, state: BrowserWorldState) {
      if (!scene.surfaceTargets || !scene.presentSurfaces) throw new Error('The frozen scene lacks native material slot synchronization');
      const { changedSlots } = host.present({ surfaceTargets: scene.surfaceTargets.bind(scene), presentSurfaces: scene.presentSurfaces.bind(scene) },
        state, { worldId: scope.worldId, sessionEpoch: scope.sessionEpoch, worldRevision: state.revision });
      if (!Number.isSafeInteger(changedSlots) || changedSlots < 0) throw new Error('The native material host omitted its applied slot count');
      return changedSlots;
    },
  };
}
