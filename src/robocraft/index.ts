import type { ModuleDef } from '../contracts/kernel.ts';

export const module: ModuleDef = {
  id: 'robocraft',
  deterministic: true,
  install() {
    // The assembly validator is private until a player-facing consumer is wired.
  },
};
