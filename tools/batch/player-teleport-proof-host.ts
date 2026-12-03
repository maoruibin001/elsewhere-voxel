import type { PlayerTeleportEpisodeCompanion } from '../../src/contracts/player-teleport-episode.ts';
import type { PlayerKinematicState, PlayerMotionPort } from '../../src/contracts/services/player-input.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import type { SurfaceRenderService } from '../../src/contracts/services/surface-render.ts';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import { verifyReplaySingleLevel } from './replay-level-base.ts';
import { openReplayMaterialSurfaces, replayMaterialScope, type NativeMaterialSurfaceScene, type StagedSurfaceAssembly } from './replay-material-surfaces.ts';
import { assertReplayCameraBaseline } from './replay-player-camera.ts';
import { createPlayerTeleportReplay, type NativeTeleportScene } from './replay-player-teleports.ts';
import { assertSupportedWaterReplay, createWorldRenderTimeline } from './replay-world-timeline.ts';

type Scene = NativeTeleportScene & Pick<PlayerMotionPort, 'move' | 'turn' | 'readCameraAnchor'> & {
  apply(before: BrowserWorldState, after: BrowserWorldState): Promise<void>;
  close(): void;
  renderCommitted(): Promise<unknown>;
  position(): { x: number; y: number; z: number };
} & Parameters<typeof import('../../game.ts')['restorePrairiePlayerSpawn']>[1] &
  Parameters<typeof import('../../game.ts')['bindPrairiePlayerCamera']>[1] & Partial<NativeMaterialSurfaceScene>;

export async function replayPlayerTeleportProof(episode: StoredWorldEpisode, companion: PlayerTeleportEpisodeCompanion, recorded: string) {
  assertSupportedWaterReplay(episode);
  const { firstTick, endTick, seed } = episode.metadata;
  const { events } = companion;
  const initial = episode.initialState.world;
  const levelBase = verifyReplaySingleLevel(episode);
  const gameEntry = '/game.js';
  const worldEntry = '/world-state.mjs';
  const sceneEntry = '/scene.mjs';
  const playerEntry = '/src/contracts/services/player-input.js';
  const [game, world, sceneModule, { PlayerInputService }] = await Promise.all([
    import(gameEntry) as Promise<Omit<typeof import('../../game.ts'), 'createPrairieSurfaceHost'> & StagedSurfaceAssembly>,
    import(worldEntry) as Promise<{ initialWorldState(): BrowserWorldState }>,
    import(sceneEntry) as Promise<{ createPrairieScene(canvas: HTMLCanvasElement, source: undefined, capture: undefined,
      structureHost?: Awaited<ReturnType<typeof import('../../game.ts')['createPrairieStructureHost']>>,
      preview?: undefined, level?: typeof levelBase, environment?: undefined, surfaces?: SurfaceRenderService): Promise<Scene> }>,
    import(playerEntry) as Promise<typeof import('../../src/contracts/services/player-input.ts')>,
  ]);
  if (seed !== game.gameSeed || !game.restorePrairiePlayerSpawn) throw new Error('The frozen game lacks the recorded seed or spawn host');
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  document.body.append(canvas);
  let record: ((tick: number) => void) | undefined;
  const runtime = await game.startGameModules({ sample() { throw new Error('Unexpected capture in player replay proof'); } }, tick => record?.(tick));
  let scene: Scene | undefined;
  try {
    const materials = await openReplayMaterialSurfaces(game, runtime, replayMaterialScope(episode, companion.metadata));
    const hasStructures = Boolean(levelBase || initial.structureState || episode.transactions.some(item =>
      'state' in item.payload && item.payload.state.structureState));
    const structures = hasStructures ? await game.createPrairieStructureHost(runtime) : undefined;
    try { scene = await sceneModule.createPrairieScene(canvas, undefined, undefined, structures, undefined, levelBase, undefined, materials?.renderer); }
    catch (error) { structures?.close(); throw error; }
    const active = scene;
    await active.apply(world.initialWorldState(), initial);
    materials?.present(active, initial);
    game.restorePrairiePlayerSpawn(runtime, active, initial);
    const camera = game.bindPrairiePlayerCamera(runtime, active);
    await active.renderCommitted();
    const input = runtime.read(PlayerInputService);
    if (!input.createStateTrace || !input.compareStateTraces) throw new Error('The frozen stage lacks the EWPS trace service');
    input.bindMotion({ move: active.move, turn: active.turn, ...(active.readCameraAnchor && { readCameraAnchor: active.readCameraAnchor }) });
    runtime.stepTo(firstTick - 1);
    const trace = input.createStateTrace(firstTick - 1, endTick);
    const scratch = {} as PlayerKinematicState;
    record = tick => {
      active.readPlayerKinematics(scratch);
      trace.append(tick, scratch);
    };
    record(firstTick - 1);
    input.startReplay(episode.playerInput);
    assertReplayCameraBaseline(episode.playerInput, camera, Boolean(active.readCameraAnchor));
    const teleport = createPlayerTeleportReplay(events, runtime, active);
    const timeline = createWorldRenderTimeline(episode, { stepTo: teleport.stepTo,
      async apply(before, after) { await active.apply(before, after); materials?.present(active, after); } });
    const finalRevision = await timeline.stepTo(endTick);
    const { applied } = teleport.finish(endTick);
    if (applied !== events.length) throw new Error('Player replay proof did not apply all recorded teleports');
    const replayed = trace.finish();
    const comparison = await input.compareStateTraces(new Blob([Uint8Array.from(atob(recorded), char => char.charCodeAt(0))]), replayed);
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await replayed.arrayBuffer()));
    const traceSha256 = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return { comparison, traceSha256, finalRevision, finalPosition: active.position() };
  } finally {
    try { scene?.close(); }
    finally { runtime.dispose(); canvas.remove(); }
  }
}
