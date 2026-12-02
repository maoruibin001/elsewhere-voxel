import type { ModuleDef } from '../../contracts/kernel.ts';

export const module: ModuleDef = {
  id: 'local',
  deterministic: true,
  // E1-01 requests the public tokens for registration and assembly.
  install() {},
};
