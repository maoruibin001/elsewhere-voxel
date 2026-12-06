import { module as behaviorModule } from './src/behavior/index.ts';
import { module as motionModule } from './src/motion/index.ts';
import { module as captureModule } from './src/capture/index.ts';
import { module as localCommandModule } from './src/command/local/index.ts';
import { module as plannerModule } from './src/command/planner/index.ts';
import { module as companionModule } from './src/companion/index.ts';
import { module as contentModule } from './src/content/index.ts';
import { module as arenaModule } from './src/levels/arena/index.ts';
import { module as webLevelsModule } from './src/levels/web/index.ts';
import { module as physicsModule } from './src/physics/index.ts';
import { module as playerModule } from './src/player/index.ts';
import { module as presentationModule } from './src/presentation/index.ts';
import { module as queryModule } from './src/query/index.ts';
import { module as renderModule } from './src/render/index.ts';
import { module as robocraftModule } from './src/robocraft/index.ts';
import { module as rulesModule } from './src/rules/index.ts';
import { module as fieldModule } from './src/sim/index.ts';
import { module as storeModule } from './src/store/index.ts';
import { module as terrainModule } from './src/terrain/index.ts';
import { module as chatModule } from './src/ui/chat/index.ts';
import { module as inputMenuModule } from './src/ui/input/index.ts';
import { module as receiptModule } from './src/ui/receipt/index.ts';
import { module as worldModule } from './src/world/index.ts';
import type { ModuleDef } from './src/contracts/kernel.ts';
import { CaptureChannels, SceneCaptureEncoder, type SceneCaptureSource } from './src/contracts/services/capture.ts';
import { Levels } from './src/contracts/services/levels.ts';
import { PlayerCameraService } from './src/contracts/services/player-camera.ts';
import { PlayerSpawnService } from './src/contracts/services/player-spawn.ts';
import { ConstructionCaptureGeometryService, type ConstructionCaptureGeometryRenderer } from './src/contracts/services/render.ts';
import type { BrowserWorldState, StoredLevelBase } from './src/contracts/services/world.ts';
import { bootstrap } from './src/kernel/index.ts';
import { createPrairieConstructionClock } from './game-construction-host.ts';
import { createPrairieEntityViewHost } from './game-entity-view-host.ts';
import { createPrairieAdmissionClock } from './game-structure-host.ts';

export { createPrairieStructureHost, describeStructureSurfaces } from './game-structure-host.ts';
export { capturePrairieEditContext } from './game-structure-edit-host.ts';
export { createPrairieConstructionEpisode } from './game-construction-episode.ts';
export { encodePrairieReviewFrame, mountPrairieReview } from './game-review-host.ts';
export {
  bindPrairieConstructionParts,
  buildTentativeWireframePlan,
  planConstructionPresentationTiming,
  resolveStreamedModulePreviewBoxes,
  shouldShowTentativeWireframe,
  trackVisibleConstructionParts,
  verifyCompiledStructureClearance,
} from './game-construction-host.ts';
export { createConstructionTurnController } from './game-construction-turn.ts';
export { createPrairieLevelConversation, createPrairieLevelHost } from './game-level-host.ts';
export { createPrairieWaterHost } from './game-water-host.ts';
export { createPrairieTeleportHost } from './game-teleport-host.ts';
export { createPrairieTeleportEpisode } from './game-teleport-episode.ts';
export { createPrairieSurfaceHost } from './game-surface-host.ts';
export { createPrairieFireWeatherHost, translateModelFireWeatherProposal } from './game-fire-weather-host.ts';
export { createGameplayRuntimeHost } from './game-gameplay-hosts.ts';
export { createForgeaxSceneCaptureSource } from './src/capture/forgeax-source.ts';
export { createRgbCameraSession } from './src/capture/rgb-camera-session.ts';
export { describeStableSurfaceBindings, openBrowserRawEpisode } from './src/capture/raw-episode.ts';
export { createForgeaxAttachmentCapture } from './src/render/forgeax-attachments.ts';
export { encodePlayerInputEpisode } from './src/kernel/index.ts';
export { defaultStoredStructureName } from './src/kernel/index.ts';
export { createStoredWorldEpisodeRecorder } from './src/kernel/index.ts';
export { capturePlayerTeleportPlanning } from './src/kernel/index.ts';
export {
  orientLocalPlanAndModules,
  reconcileModuleOverlapsBounded,
  resolveCandidateAnchorOffset,
} from './src/world/internal/model-structure-placement.ts';

export const gameSeed = 0;

/** Complete 22-module domain manifest covering all 90 capabilities (91 minus excluded AI-02). */
export const domainModules: readonly ModuleDef[] = [
  plannerModule,
  localCommandModule,
  playerModule,
  physicsModule,
  storeModule,
  terrainModule,
  contentModule,
  captureModule,
  chatModule,
  inputMenuModule,
  receiptModule,
  companionModule,
  worldModule,
  renderModule,
  behaviorModule,
  rulesModule,
  fieldModule,
  arenaModule,
  robocraftModule,
  webLevelsModule,
  presentationModule,
  queryModule,
];

const prairieCatalog: ModuleDef = {
  id: 'prairie-catalog',
  install(ctx) {
    ctx.extend(Levels, 'prairie@1', {
      schemaVersion: 1, id: 'prairie', revision: 1, title: '草原', requires: [], rules: [], panels: [],
      spawn: { origin: [0.125, 0, 6.5], yawQuarter: 0 }, setup: [],
    });
  },
};

export function restorePrairiePlayerSpawn(runtime: Pick<Awaited<ReturnType<typeof bootstrap>>, 'read'>,
  scene: { prepareInitialPlayer(service: PlayerSpawnService, spawn?: StoredLevelBase['spawn']): void },
  state?: BrowserWorldState) {
  scene.prepareInitialPlayer(runtime.read(PlayerSpawnService), state?.levelBase?.spawn);
}

export function bindPrairiePlayerCamera(runtime: Pick<Awaited<ReturnType<typeof bootstrap>>, 'read'>,
  scene: { bindCamera(service: PlayerCameraService): void }) {
  const camera = runtime.read(PlayerCameraService);
  scene.bindCamera(camera);
  return camera;
}

export function openPrairieConstructionCapture(runtime: Pick<Awaited<ReturnType<typeof bootstrap>>, 'read'>,
  scene: { createConstructionCapture(service: ConstructionCaptureGeometryService): ConstructionCaptureGeometryRenderer }) {
  return scene.createConstructionCapture(runtime.read(ConstructionCaptureGeometryService));
}

export async function startGameModules(source: SceneCaptureSource, record: (simTick: number) => void) {
  const sceneCapture: ModuleDef = {
    id: 'scene-capture-host',
    requires: [SceneCaptureEncoder],
    install(ctx) {
      const { rgb, camera } = ctx.use(SceneCaptureEncoder).pair(source);
      ctx.extend(CaptureChannels, 'rgb', rgb);
      ctx.extend(CaptureChannels, 'camera', camera);
      ctx.schedule({
        id: 'scene-capture-host.record', phase: 'record',
        run(step) { record(step.simTick); },
      });
    },
  };
  const structureAdmissionClock = createPrairieAdmissionClock();
  const constructionClock = createPrairieConstructionClock();
  const entityViews = createPrairieEntityViewHost();
  const runtime = await bootstrap([
    ...domainModules,
    motionModule,
    prairieCatalog,
    sceneCapture,
    structureAdmissionClock.module,
    constructionClock.module,
    entityViews.module,
  ], { seed: gameSeed });
  return Object.assign(runtime, { structureAdmissionClock, constructionClock, entityViews });
}
