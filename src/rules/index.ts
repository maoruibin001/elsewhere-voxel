import type { ModuleDef } from '../contracts/kernel.ts';

export const module: ModuleDef = {
  id: 'rules',
  deterministic: true,
  // J-01 requests the public tokens for configuration and request consumption.
  install() {},
};
