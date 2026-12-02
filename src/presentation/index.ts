import type { ModuleDef } from '../contracts/kernel.ts';

export const module: ModuleDef = {
  id: 'presentation',
  deterministic: true,
  install() {
    // The host will consume the fixed-step timeline through the shared presenter contract.
  },
};
