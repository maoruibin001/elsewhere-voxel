import type { LevelDef } from '../../../../contracts/services/levels.ts';

/** Original small sandbox chamber. World cell boxes use a 0.25 metre grid. */
export const gravelCourt = {
  schemaVersion: 1,
  id: 'gravel-court',
  revision: 1,
  title: '碎石庭院',
  requires: ['chunk-patch@1'],
  rules: [],
  panels: [],
  spawn: { origin: [0, 0, 2], yawQuarter: 2 },
  setup: [
    { type: 'fillBox', materialId: 'stone', aabb: { min: [-24, -2, -16], max: [24, 0, 20] } },
    { type: 'fillBox', materialId: 'stone', aabb: { min: [5, 0, -12], max: [20, 1, -4] } },
    { type: 'fillBox', materialId: 'stone', aabb: { min: [10, 1, -12], max: [20, 2, -7] } },
    { type: 'fillBox', materialId: 'stone', aabb: { min: [-22, 0, -16], max: [0, 4, -14] } },
    { type: 'fillBox', materialId: 'stone', aabb: { min: [-22, 0, -14], max: [-20, 4, 4] } },
  ],
} as const satisfies LevelDef;
