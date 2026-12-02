import { module as plannerModule } from './src/command/planner/index.ts';
import { bootstrap } from './src/kernel/index.ts';

export function startGameModules() {
  return bootstrap([plannerModule]);
}
