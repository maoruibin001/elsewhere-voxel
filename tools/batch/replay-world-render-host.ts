import type { CameraMetadata, FrameMetadata } from '../../src/contracts/capture.ts';
import type { ConstructionPresentationTrace } from '../../src/contracts/construction-presentation.ts';
import type { PlayerTeleportEpisodeCompanion } from '../../src/contracts/player-teleport-episode.ts';
import type { EnvironmentRenderService } from '../../src/contracts/services/environment.ts';
import type { SurfaceRenderService } from '../../src/contracts/services/surface-render.ts';
import type { PlayerInputService as PlayerInput } from '../../src/contracts/services/player-input.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import type { EnvironmentState } from '../../src/contracts/world.ts';
import type { RawCaptureReceipt, RawEntityBinding, RawEpisodeFrame, RawEpisodeIdMap, RawMaterialPreparationReceipt,
  RawStructurePreparationReceipt } from '../../src/capture/raw-episode-format.ts';
import { packReplayFrame } from '../../src/capture/replay-frame-wire.ts';
import { replayUsesEnvironment, syncReplayEnvironment } from './replay-environment.ts';
import { hasReplayStructureLayer, verifyReplaySingleLevel, type ReplayLevelBase } from './replay-level-base.ts';
import { createNativeConstructionCapture, type NativeConstructionRenderer } from './construction-native-capture.ts';
import { assertReplayCameraBaseline, type ReplayCameraAnchor, type ReplayCameraReader } from './replay-player-camera.ts';
import { createPlayerTeleportReplay, type NativeTeleportScene } from './replay-player-teleports.ts';
import { materialReplayTransitions, openReplayMaterialSurfaces, replayMaterialScope,
  type NativeMaterialSurfaceScene, type StagedSurfaceAssembly } from './replay-material-surfaces.ts';
import { checkInitialStructurePreparations, checkStructurePreparationGap, noteMaterialPreparation, noteStructurePreparation, structureReplayTransitions,
  type StagedPreparationFrame, type StructureTransition } from './replay-structure-preparation.ts';
import { mergeReplaySurfaceMaps, structureReplayStates, verifyReplaySurfaceMap } from './replay-structure-surfaces.ts';
import { assertSupportedFieldReplay, createWorldRenderTimeline, type WorldRenderTimelineInput } from './replay-world-timeline.ts';

type WorldRenderEpisode = WorldRenderTimelineInput & Pick<StoredWorldEpisode, 'playerInput'>;

type PreRoll = { camera: CameraMetadata; receipt: RawCaptureReceipt; historyVersion: number };
type Surfaces = { idMap: RawEpisodeIdMap; entries: readonly RawEntityBinding[] };
type Runtime = Awaited<ReturnType<typeof import('../../game.ts')['startGameModules']>>;
type StagedGame = Omit<typeof import('../../game.ts'), 'createPrairieSurfaceHost'> & StagedSurfaceAssembly & {
  restorePrairiePlayerSpawn?(runtime: Runtime, scene: Scene, state?: BrowserWorldState): void | Promise<void>;
  bindPrairiePlayerCamera?(runtime: Runtime, scene: Scene): ReplayCameraReader | void | Promise<ReplayCameraReader | void>;
  openPrairieConstructionCapture?(runtime: Runtime, scene: Scene): NativeConstructionRenderer | Promise<NativeConstructionRenderer>;
  createPrairieStructureHost?(runtime: Runtime, options: { onPreparationFrame(frame: StagedPreparationFrame): void }): Promise<unknown>;
  describeStructureSurfaces?(runtime: Runtime, state: BrowserWorldState): { idMap: RawEpisodeIdMap } | Promise<{ idMap: RawEpisodeIdMap }>;
};
type Scene = {
  apply(before: BrowserWorldState, after: BrowserWorldState): Promise<void>;
  move(keys: ReadonlySet<string>): boolean | undefined;
  turn(dx: number, dy: number): void;
  bindCamera?(service: ReplayCameraReader): void;
  readCameraAnchor?(out: ReplayCameraAnchor): boolean;
  syncEnvironment?(environment: EnvironmentState | undefined): void;
  prepareSurfacePresentation?(onFrame: (frame: Parameters<typeof noteMaterialPreparation>[0]) => void): Promise<void>;
  close(): void;
  renderCommitted(): Promise<unknown>;
  surfaceBindings(): Surfaces;
  fullCapture: {
    sample(frame: FrameMetadata): Promise<Omit<RawEpisodeFrame, 'bindings'>>;
    warmup(frame: FrameMetadata, options?: { historyVersion: number }): Promise<PreRoll>;
  };
} & Partial<NativeTeleportScene> & Partial<NativeMaterialSurfaceScene>;

export interface RenderReplayPlan {
  readonly firstSampleTick: number;
  readonly frameCount: number;
  readonly width: number;
  readonly height: number;
  readonly uploadPath: string;
  readonly episodeId: string;
}

export interface RenderReplayHost {
  readonly preRoll: PreRoll;
  readonly idMap: RawEpisodeIdMap;
  readonly initialStructurePreparationFrames?: readonly RawStructurePreparationReceipt[];
  renderNext(frameId: number): Promise<void>;
  finish(): Promise<{ worldRevision: number; simTick: number; structurePreparationFrames?: readonly RawStructurePreparationReceipt[];
    materialPreparationFrames?: readonly RawMaterialPreparationReceipt[];
    teleports?: { applied: number; lastTick: number | null } }>;
  close(): void;
}

export async function openRenderReplay(plan: RenderReplayPlan, episode: WorldRenderEpisode,
  constructionTrace?: ConstructionPresentationTrace, teleportTrace?: PlayerTeleportEpisodeCompanion): Promise<RenderReplayHost> {
  assertSupportedFieldReplay(episode);
  const gameEntry = '/game.js';
  const sceneEntry = '/scene.mjs';
  const worldEntry = '/world-state.mjs';
  const playerContract = '/src/contracts/services/player-input.js';
  const environmentContract = '/src/contracts/services/environment.js';
  const usesEnvironment = replayUsesEnvironment(episode);
  const [game, sceneModule, worldModule, playerModule] = await Promise.all([
    import(gameEntry) as Promise<StagedGame>,
    import(sceneEntry) as Promise<{ createPrairieScene(canvas: HTMLCanvasElement, unused: undefined,
      host: { createAttachments: StagedGame['createForgeaxAttachmentCapture']; describeBindings: StagedGame['describeStableSurfaceBindings'] },
      structureHost?: unknown, previewService?: unknown, levelBase?: ReplayLevelBase, environment?: EnvironmentRenderService,
      surfaces?: SurfaceRenderService): Promise<Scene> }>,
    import(worldEntry) as Promise<{ initialWorldState(): BrowserWorldState }>,
    import(playerContract) as Promise<typeof import('../../src/contracts/services/player-input.ts')>,
  ]);
  const { seed, firstTick, endTick, tickRateHz, candidateId, initialRevision } = episode.metadata;
  if (seed !== game.gameSeed || tickRateHz !== 60) throw new Error('Replay clock or seed differs from the staged game');
  const initialWorld = episode.initialState.world;
  const levelBase = verifyReplaySingleLevel(episode);
  if (levelBase && !game.restorePrairiePlayerSpawn) throw new Error('The frozen stage lacks the recorded level spawn host');
  const initialTransition = hasReplayStructureLayer(initialWorld) ?
    { requestId: null, transitionRevision: initialRevision, admittedTick: firstTick - 1 } : undefined;
  const structureStates = structureReplayStates(episode);
  const hasStructures = structureStates.length > 0;
  const transitions = hasStructures ? structureReplayTransitions(episode) : undefined;
  const { createPrairieStructureHost, describeStructureSurfaces } = game;
  if (hasStructures && (!createPrairieStructureHost || !describeStructureSurfaces)) {
    throw new Error('The frozen stage lacks the durable structure scene host');
  }
  const needsConstruction = Boolean(constructionTrace?.presentations.length);
  if (needsConstruction && !game.openPrairieConstructionCapture) throw new Error('The frozen stage lacks native construction capture');
  const environmentToken = usesEnvironment
    ? (await (import(environmentContract) as Promise<typeof import('../../src/contracts/services/environment.ts')>)
      .catch(error => { throw new Error('The frozen stage lacks the recorded environment render contract', { cause: error }); })).EnvironmentRenderService
    : undefined;
  const materialScope = replayMaterialScope(episode, teleportTrace?.metadata);
  const materialWork = materialReplayTransitions(episode);
  if (materialScope.usesMaterials && !game.createPrairieSurfaceHost) throw new Error('The frozen stage cannot render the recorded durable material slots');
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  document.body.append(canvas);
  const fullCaptureHost = { createAttachments: game.createForgeaxAttachmentCapture, describeBindings: game.describeStableSurfaceBindings };
  const startRuntime = () => game.startGameModules({ sample() { throw new Error('Unexpected dual-channel draw during offline replay'); } }, () => {});
  let runtime: Runtime | undefined;
  let attachedScene: Scene | undefined;
  let construction: Awaited<ReturnType<typeof createNativeConstructionCapture>> | undefined;
  let activeTransition: StructureTransition | undefined;
  const preparations: RawStructurePreparationReceipt[] = [];
  const materialPreparations: RawMaterialPreparationReceipt[] = [];
  function close() {
    try { construction?.close(); }
    finally {
      try {
        if (hasStructures) {
          try { attachedScene?.close(); } finally { runtime?.dispose(); }
        } else {
          try { runtime?.dispose(); } finally { attachedScene?.close(); }
        }
      } finally { canvas.remove(); }
    }
  }
  try {
    const projectedMaps: RawEpisodeIdMap[] = [];
    if (hasStructures || usesEnvironment || game.createPrairieSurfaceHost) runtime = await startRuntime();
    const environmentRenderer = environmentToken && runtime?.tryRead(environmentToken);
    if (usesEnvironment && !environmentRenderer) throw new Error('The frozen stage lacks the recorded environment render service');
    const materials = runtime && await openReplayMaterialSurfaces(game, runtime, materialScope);
    function createScene(structureHost?: unknown) {
      const create = sceneModule.createPrairieScene;
      if (environmentRenderer || materials) {
        return create(canvas, undefined, fullCaptureHost, structureHost, undefined, levelBase, environmentRenderer, materials?.renderer);
      }
      if (levelBase) return create(canvas, undefined, fullCaptureHost, structureHost, undefined, levelBase);
      return structureHost ? create(canvas, undefined, fullCaptureHost, structureHost) : create(canvas, undefined, fullCaptureHost);
    }
    if (hasStructures && createPrairieStructureHost && describeStructureSurfaces) {
      if (!runtime) throw new Error('Missing staged game runtime for durable structures');
      const structureHost = await createPrairieStructureHost(runtime, {
        onPreparationFrame(frame) { preparations.push(noteStructurePreparation(frame, activeTransition)); },
      });
      if (!structureHost) throw new Error('The frozen stage returned no structure host');
      for (const state of structureStates) projectedMaps.push((await describeStructureSurfaces(runtime, state)).idMap);
      if (levelBase) {
        activeTransition = initialTransition;
        try { attachedScene = await createScene(structureHost); }
        finally { activeTransition = undefined; }
      } else {
        attachedScene = await createScene(structureHost);
      }
    } else {
      attachedScene = await createScene();
      runtime ??= await startRuntime();
    }
    const scene = attachedScene;
    if (materialWork.requiresPreparationHost && !scene.prepareSurfacePresentation) {
      throw new Error('The frozen stage lacks native preparation frame evidence for durable material changes');
    }
    const { stepTo } = runtime;
    let teleports: ReturnType<typeof createPlayerTeleportReplay> | undefined;
    if (teleportTrace) {
      if (!scene.commitTeleportLanding || !scene.readPlayerKinematics || !runtime.structureAdmissionClock?.schedule) {
        throw new Error('The frozen stage lacks the native player teleport admission host');
      }
      teleports = createPlayerTeleportReplay(teleportTrace.events, runtime, {
        commitTeleportLanding: scene.commitTeleportLanding.bind(scene), readPlayerKinematics: scene.readPlayerKinematics.bind(scene),
      });
    }
    async function applySceneSnapshot(before: BrowserWorldState, after: BrowserWorldState, transition?: StructureTransition) {
      activeTransition = transition;
      try { await scene.apply(before, after); }
      finally { activeTransition = undefined; }
    }
    if (usesEnvironment) {
      if (!scene.syncEnvironment) throw new Error('The frozen scene lacks committed environment synchronization');
      syncReplayEnvironment(scene, undefined, initialWorld);
    }
    await applySceneSnapshot(worldModule.initialWorldState(), initialWorld, initialTransition);
    materials?.present(scene, initialWorld);
    await game.restorePrairiePlayerSpawn?.(runtime, scene, initialWorld);
    const camera = await game.bindPrairiePlayerCamera?.(runtime, scene);
    if (needsConstruction && constructionTrace && game.openPrairieConstructionCapture) {
      const renderer = await game.openPrairieConstructionCapture(runtime, scene);
      try { construction = await createNativeConstructionCapture(constructionTrace, renderer, game.describeStableSurfaceBindings); }
      catch (error) { renderer.dispose(); throw error; }
    }
    await scene.renderCommitted();
    const player: PlayerInput = runtime.read(playerModule.PlayerInputService);
    const motion = { move: scene.move, turn: scene.turn,
      ...(scene.readCameraAnchor ? { readCameraAnchor: scene.readCameraAnchor.bind(scene) } : {}) };
    player.bindMotion(motion);
    stepTo(firstTick - 1);
    player.startReplay(episode.playerInput);
    assertReplayCameraBaseline(episode.playerInput, camera, Boolean(motion.readCameraAnchor));
    const base = { candidateId, episodeId: plan.episodeId, width: plan.width, height: plan.height };
    const boundaryFrame = { ...base, frameId: 0, simTick: firstTick - 1, worldRevision: initialRevision };
    const warmup = () => scene.fullCapture.warmup(boundaryFrame);
    const warm = await (construction ? construction.warmHidden(warmup) : warmup());
    construction?.renderAt(boundaryFrame.simTick);
    const preRoll = await scene.fullCapture.warmup(boundaryFrame, { historyVersion: (warm.historyVersion + 1) >>> 0 });
    const initialStructurePreparationFrames = preparations.splice(0);
    checkInitialStructurePreparations(initialStructurePreparationFrames, preRoll.receipt, firstTick - 1, initialRevision);
    let surfaces = scene.surfaceBindings();
    const worldIdMap = hasStructures ? mergeReplaySurfaceMaps([surfaces.idMap, ...projectedMaps]) : surfaces.idMap;
    const idMap = construction ? mergeReplaySurfaceMaps([worldIdMap, construction.idMap]) : worldIdMap;
    const timeline = createWorldRenderTimeline(episode, { stepTo: teleports?.stepTo ?? stepTo, async apply(before, after, commit) {
      construction?.beforeWorldAdmission(commit.admittedTick);
      await applySceneSnapshot(before, after, transitions?.get(commit.worldRevision));
      if (usesEnvironment && 'receipt' in commit.payload) syncReplayEnvironment(scene, before, after, commit.payload.receipt);
      const changedSlots = materials?.present(scene, after);
      if (changedSlots) {
        const transition = materialWork.transitions.get(commit.worldRevision);
        if (!transition || !scene.prepareSurfacePresentation) throw new Error('The native material change has no verified preparation host');
        const before = materialPreparations.length;
        await scene.prepareSurfacePresentation(frame => { materialPreparations.push(noteMaterialPreparation(frame, transition)); });
        if (materialPreparations.length === before || materialPreparations.at(-1)?.presentation !== 'ready') {
          throw new Error('The native material change did not produce a ready preparation receipt');
        }
      }
      if (hasStructures) verifyReplaySurfaceMap(worldIdMap, scene.surfaceBindings().idMap, true);
    } });
    let nextFrame = 0;
    let simTick = firstTick - 1;
    let rendererFrame = preRoll.receipt;
    let rendering = false;
    let failed = false;

    return {
      idMap, preRoll, close, ...(hasStructures ? { initialStructurePreparationFrames } : {}),
      async renderNext(frameId) {
        if (failed || rendering || frameId !== nextFrame || frameId >= plan.frameCount) {
          throw new Error(`Unexpected offline frame request ${frameId}`);
        }
        rendering = true;
        const previousSampleTick = simTick;
        simTick = plan.firstSampleTick + 2 * frameId;
        try {
          const worldRevision = await timeline.stepTo(simTick);
          construction?.renderAt(simTick);
          const snapshot = scene.surfaceBindings();
          if (snapshot !== surfaces) verifyReplaySurfaceMap(worldIdMap, snapshot.idMap, hasStructures);
          surfaces = snapshot;
          const entries = construction?.readBindings(surfaces.entries) ?? surfaces.entries;
          const frame = { ...base, frameId, simTick, worldRevision };
          const raw = await scene.fullCapture.sample(frame);
          const structurePreparationFrames = preparations.splice(0);
          const materialPreparationFrames = materialPreparations.splice(0);
          checkStructurePreparationGap(rendererFrame, previousSampleTick, raw.receipt, simTick, structurePreparationFrames, transitions,
            { proofs: materialPreparationFrames, transitions: materialWork.transitions });
          const bindings = { frame, receipt: { ...raw.receipt, readbackIdentity: raw.visible.metadata.readbackIdentity }, entries };
          const body = packReplayFrame({ ...raw, bindings, ...(structurePreparationFrames.length ? { structurePreparationFrames } : {}),
            ...(materialPreparationFrames.length ? { materialPreparationFrames } : {}) });
          const response = await fetch(`${plan.uploadPath}/${frameId}`, { method: 'POST', body });
          if (!response.ok) throw new Error(`Binary replay frame transport rejected HTTP ${response.status}`);
          rendererFrame = raw.receipt;
          nextFrame++;
        } catch (error) {
          failed = true;
          const reason = error instanceof Error ? error.message + (error.cause ? ` (${String(error.cause)})` : '') : JSON.stringify(error);
          throw new Error(`Offline frame ${frameId} tick ${simTick} failed: ${reason}`);
        } finally {
          rendering = false;
        }
      },
      async finish() {
        if (failed || rendering || nextFrame !== plan.frameCount) throw new Error('Cannot finish an incomplete offline stream');
        const previousSampleTick = simTick;
        if (simTick + 2 > endTick) simTick = endTick;
        const worldRevision = await timeline.stepTo(simTick);
        construction?.beforeWorldAdmission(simTick);
        const structurePreparationFrames = preparations.splice(0);
        const materialPreparationFrames = materialPreparations.splice(0);
        checkStructurePreparationGap(rendererFrame, previousSampleTick, undefined, simTick, structurePreparationFrames, transitions,
          { proofs: materialPreparationFrames, transitions: materialWork.transitions });
        return { worldRevision, simTick, ...(structurePreparationFrames.length ? { structurePreparationFrames } : {}),
          ...(materialPreparationFrames.length ? { materialPreparationFrames } : {}),
          ...(teleports ? { teleports: teleports.finish(simTick) } : {}) };
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
