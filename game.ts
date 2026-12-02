import { module as playerModule } from './src/player/index.ts';
import { module as storeModule } from './src/store/index.ts';
import { module as contentModule } from './src/content/index.ts';
import { module as captureModule } from './src/capture/index.ts';
import { module as plannerModule } from './src/command/planner/index.ts';
import type { ModuleDef } from './src/contracts/kernel.ts';
import { CaptureChannels, SceneCaptureEncoder, type SceneCaptureSource } from './src/contracts/services/capture.ts';
import { bootstrap } from './src/kernel/index.ts';

export { createForgeaxSceneCaptureSource } from './src/capture/forgeax-source.ts';
export { createRgbCameraSession } from './src/capture/rgb-camera-session.ts';

export function startGameModules(source: SceneCaptureSource) {
  const sceneCapture: ModuleDef = {
    id: 'scene-capture-host',
    requires: [SceneCaptureEncoder],
    install(ctx) {
      const { rgb, camera } = ctx.use(SceneCaptureEncoder).pair(source);
      ctx.extend(CaptureChannels, 'rgb', rgb);
      ctx.extend(CaptureChannels, 'camera', camera);
    },
  };
  return bootstrap([plannerModule, playerModule, storeModule, contentModule, captureModule, sceneCapture]);
}
