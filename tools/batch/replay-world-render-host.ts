import type { CameraMetadata, FrameMetadata } from '../../src/contracts/capture.ts';
import type { PlayerInputService as PlayerInput } from '../../src/contracts/services/player-input.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import type { RawCaptureReceipt, RawEntityBinding, RawEpisodeFrame, RawEpisodeIdMap } from '../../src/capture/raw-episode-format.ts';
import { packReplayFrame } from './replay-frame-wire.ts';
import { createWorldRenderTimeline, type WorldRenderTimelineInput } from './replay-world-timeline.ts';

type WorldRenderEpisode = WorldRenderTimelineInput & Pick<StoredWorldEpisode, 'playerInput'>;

type PreRoll = { camera: CameraMetadata; receipt: RawCaptureReceipt; historyVersion: number };
type Surfaces = { idMap: RawEpisodeIdMap; entries: readonly RawEntityBinding[] };
type StagedGame = typeof import('../../game.ts');
type Scene = {
  apply(before: BrowserWorldState, after: BrowserWorldState): Promise<void>;
  move(keys: ReadonlySet<string>): boolean | undefined;
  turn(dx: number, dy: number): void;
  close(): void;
  renderCommitted(): Promise<unknown>;
  surfaceBindings(): Surfaces;
  fullCapture: {
    sample(frame: FrameMetadata): Promise<Omit<RawEpisodeFrame, 'bindings'>>;
    warmup(frame: FrameMetadata, options?: { historyVersion: number }): Promise<PreRoll>;
  };
};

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
  renderNext(frameId: number): Promise<void>;
  finish(): Promise<{ worldRevision: number; simTick: number }>;
  close(): void;
}

function verifySurfaceMap(initial: RawEpisodeIdMap, current: RawEpisodeIdMap): void {
  for (const kind of ['instance', 'part', 'semantic'] as const) {
    const expected = initial[kind];
    const actual = current[kind];
    if (Object.keys(expected).length !== Object.keys(actual).length ||
        Object.entries(actual).some(([id, name]) => expected[Number(id)] !== name)) {
      throw new Error(`World replay changed the episode's ${kind} ID map`);
    }
  }
}

export async function openRenderReplay(plan: RenderReplayPlan, episode: WorldRenderEpisode): Promise<RenderReplayHost> {
  const gameEntry = '/game.js';
  const sceneEntry = '/scene.mjs';
  const worldEntry = '/world-state.mjs';
  const playerContract = '/src/contracts/services/player-input.js';
  const [game, sceneModule, worldModule, playerModule] = await Promise.all([
    import(gameEntry) as Promise<StagedGame>,
    import(sceneEntry) as Promise<{ createPrairieScene(canvas: HTMLCanvasElement, unused: undefined,
      host: { createAttachments: StagedGame['createForgeaxAttachmentCapture']; describeBindings: StagedGame['describeStableSurfaceBindings'] }): Promise<Scene> }>,
    import(worldEntry) as Promise<{ initialWorldState(): BrowserWorldState }>,
    import(playerContract) as Promise<typeof import('../../src/contracts/services/player-input.ts')>,
  ]);
  const { seed, firstTick, endTick, tickRateHz, candidateId, initialRevision } = episode.metadata;
  if (seed !== game.gameSeed || tickRateHz !== 60) throw new Error('Replay clock or seed differs from the staged game');
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  document.body.append(canvas);
  const scene = await sceneModule.createPrairieScene(canvas, undefined, {
    createAttachments: game.createForgeaxAttachmentCapture, describeBindings: game.describeStableSurfaceBindings,
  });
  let runtime: Awaited<ReturnType<StagedGame['startGameModules']>> | undefined;
  function close() {
    runtime?.dispose();
    scene.close();
    canvas.remove();
  }
  try {
    runtime = await game.startGameModules({ sample() { throw new Error('Unexpected dual-channel draw during offline replay'); } }, () => {});
    const { stepTo } = runtime;
    await scene.apply(worldModule.initialWorldState(), episode.initialState.world);
    await scene.renderCommitted();
    const player: PlayerInput = runtime.read(playerModule.PlayerInputService);
    player.bindMotion({ move: scene.move, turn: scene.turn });
    stepTo(firstTick - 1);
    player.startReplay(episode.playerInput);
    const timeline = createWorldRenderTimeline(episode, { stepTo, apply: scene.apply });
    const base = { candidateId, episodeId: plan.episodeId, width: plan.width, height: plan.height };
    const boundaryFrame = { ...base, frameId: 0, simTick: firstTick - 1, worldRevision: initialRevision };
    const warm = await scene.fullCapture.warmup(boundaryFrame);
    const preRoll = await scene.fullCapture.warmup(boundaryFrame, { historyVersion: (warm.historyVersion + 1) >>> 0 });
    let surfaces = scene.surfaceBindings();
    const { idMap } = surfaces;
    let nextFrame = 0;
    let simTick = firstTick - 1;
    let rendererFrame = preRoll.receipt.frameId;
    let rendering = false;
    let failed = false;

    return {
      idMap, preRoll, close,
      async renderNext(frameId) {
        if (failed || rendering || frameId !== nextFrame || frameId >= plan.frameCount) {
          throw new Error(`Unexpected offline frame request ${frameId}`);
        }
        rendering = true;
        simTick = plan.firstSampleTick + 2 * frameId;
        try {
          const worldRevision = await timeline.stepTo(simTick);
          const snapshot = scene.surfaceBindings();
          if (snapshot !== surfaces) verifySurfaceMap(idMap, snapshot.idMap);
          surfaces = snapshot;
          const frame = { ...base, frameId, simTick, worldRevision };
          const raw = await scene.fullCapture.sample(frame);
          if (raw.receipt.frameId !== rendererFrame + 1 || raw.receipt.deviceGeneration !== preRoll.receipt.deviceGeneration) {
            throw new Error('Unexpected intervening renderer draw or changed device between scheduled captures');
          }
          const bindings = { frame, receipt: { ...raw.receipt, readbackIdentity: raw.visible.metadata.readbackIdentity }, entries: surfaces.entries };
          const response = await fetch(`${plan.uploadPath}/${frameId}`, { method: 'POST', body: packReplayFrame({ ...raw, bindings }) });
          if (!response.ok) throw new Error(`Binary replay frame transport rejected HTTP ${response.status}`);
          rendererFrame = raw.receipt.frameId;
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
        if (simTick + 2 > endTick) simTick = endTick;
        const worldRevision = await timeline.stepTo(simTick);
        return { worldRevision, simTick };
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}
