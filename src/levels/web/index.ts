import type { ModuleDef } from '../../contracts/kernel.ts';
import { gravelCourt } from './internal/content/gravel-court.ts';
import { loadSceneCatalog } from './internal/scene-catalog.ts';

export const module: ModuleDef = {
  id: 'web',
  deterministic: true,
  capabilities: ['WB-01', 'WB-05'],
  install() {
    // Validate built-in data at bootstrap until W-01 defines the shared registry.
    loadSceneCatalog([gravelCourt]);
  },
};
