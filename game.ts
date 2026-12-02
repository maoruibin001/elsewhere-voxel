import { module as playerModule } from './src/player/index.ts';
import { module as storeModule } from './src/store/index.ts';
import { module as contentModule } from './src/content/index.ts';
import { module as captureModule } from './src/capture/index.ts';
import { module as plannerModule } from './src/command/planner/index.ts';
import { module as localCommandModule } from './src/command/local/index.ts';
import { module as chatModule } from './src/ui/chat/index.ts';
import { module as worldModule } from './src/world/index.ts';
import { module as renderModule } from './src/render/index.ts';
import { module as rulesModule } from './src/rules/index.ts';
import { module as fieldModule } from './src/sim/index.ts';
import { module as webLevelsModule } from './src/levels/web/index.ts';
import { module as presentationModule } from './src/presentation/index.ts';
import type { ModuleDef } from './src/contracts/kernel.ts';
import { CaptureChannels, SceneCaptureEncoder, type SceneCaptureSource } from './src/contracts/services/capture.ts';
import { PlayerCameraService } from './src/contracts/services/player-camera.ts';
import { PlayerSpawnService } from './src/contracts/services/player-spawn.ts';
import { ConstructionCaptureGeometryService, type ConstructionCaptureGeometryRenderer } from './src/contracts/services/render.ts';
import { bootstrap } from './src/kernel/index.ts';
import { createPrairieConstructionClock } from './game-construction-host.ts';
import { createPrairieAdmissionClock } from './game-structure-host.ts';

export { createPrairieStructureHost, describeStructureSurfaces } from './game-structure-host.ts';
export { createPrairieConstructionEpisode } from './game-construction-episode.ts';
export { createForgeaxSceneCaptureSource } from './src/capture/forgeax-source.ts';
export { createRgbCameraSession } from './src/capture/rgb-camera-session.ts';
export { describeStableSurfaceBindings, openBrowserRawEpisode } from './src/capture/raw-episode.ts';
export { createForgeaxAttachmentCapture } from './src/render/forgeax-attachments.ts';
export { encodePlayerInputEpisode } from './src/kernel/index.ts';
export { createStoredWorldEpisodeRecorder } from './src/kernel/index.ts';

export const gameSeed = 0;

export function restorePrairiePlayerSpawn(runtime: Pick<Awaited<ReturnType<typeof bootstrap>>, 'read'>,
  scene: { prepareInitialPlayer(service: PlayerSpawnService): void }) {
  scene.prepareInitialPlayer(runtime.read(PlayerSpawnService));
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
  const runtime = await bootstrap([
    plannerModule, localCommandModule, playerModule, storeModule, contentModule, captureModule, chatModule,
    worldModule, renderModule, rulesModule, fieldModule, webLevelsModule, presentationModule,
    sceneCapture, structureAdmissionClock.module, constructionClock.module,
  ], { seed: gameSeed });
  return Object.assign(runtime, { structureAdmissionClock, constructionClock });
}
