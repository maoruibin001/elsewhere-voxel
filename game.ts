import { module as playerModule } from './src/player/index.ts';
import { module as storeModule } from './src/store/index.ts';
import { module as contentModule } from './src/content/index.ts';
import { module as plannerModule } from './src/command/planner/index.ts';
import { bootstrap } from './src/kernel/index.ts';

export function startGameModules() {
  return bootstrap([plannerModule, playerModule, storeModule, contentModule]);
}
