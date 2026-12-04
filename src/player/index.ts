import type { ModuleDef } from '../contracts/kernel.ts';
import { PlayerCameraService } from '../contracts/services/player-camera.ts';
import { PlayerInputService } from '../contracts/services/player-input.ts';
import { PlayerSpawnService } from '../contracts/services/player-spawn.ts';
import { createPlayerInput } from './internal/input.ts';
import { choosePlayerSpawn } from './internal/spawn.ts';

export const module: ModuleDef = {
  id: 'player',
  capabilities: ['PL-01', 'PL-02'],
  provides: [PlayerCameraService, PlayerInputService, PlayerSpawnService],
  deterministic: true,
  install(ctx) {
    const input = createPlayerInput();
    ctx.schedule({ id: 'player-input-sample', phase: 'input', run: input.sample });
    ctx.schedule({ id: 'player-camera-control', phase: 'control', run: input.control });
    ctx.schedule({ id: 'player-input-motion', phase: 'physics', run: input.applyMotion });
    ctx.schedule({ id: 'player-input-record', phase: 'record', run: input.record });
    ctx.onFrame({ id: 'player-input-loss', stage: 'pre-render', run: input.observeFrame });
    ctx.provide(PlayerInputService, input.service);
    ctx.provide(PlayerCameraService, input.camera);
    ctx.provide(PlayerSpawnService, { choose: choosePlayerSpawn });
    return input.dispose;
  },
};
