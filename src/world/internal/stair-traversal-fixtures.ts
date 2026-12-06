import type { LggModule, LggPlan } from '../../contracts/command.ts';

/**
 * Valid authored two-storey wood-and-stone inn:
 * - Ground floor top Y=1 (0.25m), upper floor top Y=11 (2.75m), roof Y=[19,22)
 * - Nine 1-cell (0.25m) treads with >=2-cell (0.50m) depth, 3-cell (0.75m) clear width,
 *   L-turn with a 4x3 corner landing (1-cell inner-corner clearance so a 0.23m-radius capsule
 *   climbing Flight 1 along the inner side x~1.10m clears tread-5 cleanly) and 2x3 top landing
 * - Open flush stairwell through 2F floor slab with >=1.75m headroom everywhere
 * - Real through-wall window cutouts on 1F and 2F exterior walls
 */
export function validTwoStoreyInnFixture(): { plan: LggPlan; modules: LggModule[] } {
  const plan: LggPlan = {
    planId: 'walkable-inn-2f',
    bounds: { min: [-8, 0, -6], max: [8, 22, 6] },
    modules: [
      { moduleId: 'stone-foundation', bounds: { min: [-8, 0, -6], max: [8, 1, 6] }, dependsOn: [] },
      { moduleId: 'stone-front-wall', bounds: { min: [-8, 1, 5], max: [8, 10, 6] }, dependsOn: ['stone-foundation'] },
      { moduleId: 'stone-back-wall', bounds: { min: [-8, 1, -6], max: [8, 10, -5] }, dependsOn: ['stone-foundation'] },
      { moduleId: 'stone-left-wall', bounds: { min: [-8, 1, -5], max: [-7, 10, 5] }, dependsOn: ['stone-foundation'] },
      { moduleId: 'stone-right-wall', bounds: { min: [7, 1, -5], max: [8, 10, 5] }, dependsOn: ['stone-foundation'] },
      { moduleId: 'stair-tread-1', bounds: { min: [4, 1, 2], max: [7, 2, 4] }, dependsOn: ['stone-foundation'] },
      { moduleId: 'stair-tread-2', bounds: { min: [4, 1, 0], max: [7, 3, 2] }, dependsOn: ['stair-tread-1'] },
      { moduleId: 'stair-tread-3', bounds: { min: [4, 1, -2], max: [7, 4, 0] }, dependsOn: ['stair-tread-2'] },
      { moduleId: 'stair-landing-4', bounds: { min: [3, 1, -5], max: [7, 5, -2] }, dependsOn: ['stair-tread-3'] },
      { moduleId: 'stair-tread-5', bounds: { min: [1, 1, -5], max: [3, 6, -2] }, dependsOn: ['stair-landing-4'] },
      { moduleId: 'stair-tread-6', bounds: { min: [-1, 1, -5], max: [1, 7, -2] }, dependsOn: ['stair-tread-5'] },
      { moduleId: 'stair-tread-7', bounds: { min: [-3, 1, -5], max: [-1, 8, -2] }, dependsOn: ['stair-tread-6'] },
      { moduleId: 'stair-tread-8', bounds: { min: [-5, 1, -5], max: [-3, 9, -2] }, dependsOn: ['stair-tread-7'] },
      { moduleId: 'stair-landing-9', bounds: { min: [-7, 1, -5], max: [-5, 10, -2] }, dependsOn: ['stair-tread-8'] },
      { moduleId: 'wood-floor-2f-main', bounds: { min: [-7, 10, -2], max: [3, 11, 5] }, dependsOn: ['stone-front-wall', 'stone-left-wall'] },
      { moduleId: 'wood-floor-2f-front', bounds: { min: [3, 10, 1], max: [7, 11, 5] }, dependsOn: ['stone-front-wall', 'stone-right-wall'] },
      { moduleId: 'wood-upper-front', bounds: { min: [-8, 11, 5], max: [8, 19, 6] }, dependsOn: ['wood-floor-2f-main', 'wood-floor-2f-front'] },
      { moduleId: 'wood-upper-back', bounds: { min: [-8, 11, -6], max: [8, 19, -5] }, dependsOn: ['wood-floor-2f-main'] },
      { moduleId: 'wood-upper-left', bounds: { min: [-8, 11, -5], max: [-7, 19, 5] }, dependsOn: ['wood-floor-2f-main'] },
      { moduleId: 'wood-upper-right', bounds: { min: [7, 11, -5], max: [8, 19, 5] }, dependsOn: ['wood-floor-2f-front'] },
      { moduleId: 'wood-roof', bounds: { min: [-8, 19, -6], max: [8, 22, 6] }, dependsOn: ['wood-upper-front', 'wood-upper-back', 'wood-upper-left', 'wood-upper-right'] },
    ],
  };
  const modules: LggModule[] = [
    { moduleId: 'stone-foundation', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
    {
      moduleId: 'stone-front-wall',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'stone',
        cutouts: [
          { min: [-3, 1, 5], max: [3, 9, 6] },
          { min: [-7, 4, 5], max: [-4, 8, 6] },
          { min: [4, 4, 5], max: [7, 8, 6] },
        ],
      },
    },
    {
      moduleId: 'stone-back-wall',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'stone',
        cutout: { min: [-3, 4, -6], max: [3, 8, -5] },
      },
    },
    {
      moduleId: 'stone-left-wall',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'stone',
        cutout: { min: [-8, 4, -2], max: [-7, 8, 2] },
      },
    },
    {
      moduleId: 'stone-right-wall',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'stone',
        cutout: { min: [7, 4, -2], max: [8, 8, 2] },
      },
    },
    { moduleId: 'stair-tread-1', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-tread-2', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-tread-3', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-landing-4', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-tread-5', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-tread-6', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-tread-7', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-tread-8', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-landing-9', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'wood-floor-2f-main', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'wood-floor-2f-front', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    {
      moduleId: 'wood-upper-front',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'wood',
        cutouts: [
          { min: [-6, 13, 5], max: [-2, 17, 6] },
          { min: [2, 13, 5], max: [6, 17, 6] },
        ],
      },
    },
    {
      moduleId: 'wood-upper-back',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'wood',
        cutout: { min: [-3, 13, -6], max: [3, 17, -5] },
      },
    },
    {
      moduleId: 'wood-upper-left',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'wood',
        cutout: { min: [-8, 13, -2], max: [-7, 17, 2] },
      },
    },
    {
      moduleId: 'wood-upper-right',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'wood',
        cutout: { min: [7, 13, -2], max: [8, 17, 2] },
      },
    },
    { moduleId: 'wood-roof', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
  ];
  return { plan, modules };
}

/**
 * Legacy broken two-storey inn fixture (reproducing the QA-OLD-INN failure mode):
 * - Same wood-and-stone 2F footprint ([-8,0,-6]..[8,22,6]), 1F top Y=1 (0.25m), 2F top Y=11 (2.75m)
 * - Unwalkable stairs with 2-cell (0.50m) / 3-cell (0.75m) risers and a sealed 2F floor slab (0m headroom)
 * - Deterministic bounded repair replaces only the broken stairs & opens the 2F stairwell while preserving all windows & doorway.
 */
export function legacyBrokenTwoStoreyInnFixture(): { plan: LggPlan; modules: LggModule[] } {
  const plan: LggPlan = {
    planId: 'legacy-broken-inn-2f',
    bounds: { min: [-8, 0, -6], max: [8, 22, 6] },
    modules: [
      { moduleId: 'stone-foundation', bounds: { min: [-8, 0, -6], max: [8, 1, 6] }, dependsOn: [] },
      { moduleId: 'stone-front-wall', bounds: { min: [-8, 1, 5], max: [8, 10, 6] }, dependsOn: ['stone-foundation'] },
      { moduleId: 'stone-back-wall', bounds: { min: [-8, 1, -6], max: [8, 10, -5] }, dependsOn: ['stone-foundation'] },
      { moduleId: 'stone-left-wall', bounds: { min: [-8, 1, -5], max: [-7, 10, 5] }, dependsOn: ['stone-foundation'] },
      { moduleId: 'stone-right-wall', bounds: { min: [7, 1, -5], max: [8, 10, 5] }, dependsOn: ['stone-foundation'] },
      { moduleId: 'stair-step-1', bounds: { min: [4, 1, 2], max: [7, 3, 4] }, dependsOn: ['stone-foundation'] },
      { moduleId: 'stair-step-2', bounds: { min: [4, 1, 0], max: [7, 5, 2] }, dependsOn: ['stair-step-1'] },
      { moduleId: 'stair-step-3', bounds: { min: [4, 1, -3], max: [7, 8, 0] }, dependsOn: ['stair-step-2'] },
      { moduleId: 'stair-step-4', bounds: { min: [4, 1, -5], max: [7, 10, -3] }, dependsOn: ['stair-step-3'] },
      { moduleId: 'wood-floor-2f', bounds: { min: [-7, 10, -5], max: [7, 11, 5] }, dependsOn: ['stone-front-wall', 'stone-back-wall'] },
      { moduleId: 'wood-upper-front', bounds: { min: [-8, 11, 5], max: [8, 19, 6] }, dependsOn: ['wood-floor-2f'] },
      { moduleId: 'wood-upper-back', bounds: { min: [-8, 11, -6], max: [8, 19, -5] }, dependsOn: ['wood-floor-2f'] },
      { moduleId: 'wood-upper-left', bounds: { min: [-8, 11, -5], max: [-7, 19, 5] }, dependsOn: ['wood-floor-2f'] },
      { moduleId: 'wood-upper-right', bounds: { min: [7, 11, -5], max: [8, 19, 5] }, dependsOn: ['wood-floor-2f'] },
      { moduleId: 'wood-roof', bounds: { min: [-8, 19, -6], max: [8, 22, 6] }, dependsOn: ['wood-upper-front', 'wood-upper-back', 'wood-upper-left', 'wood-upper-right'] },
    ],
  };
  const modules: LggModule[] = [
    { moduleId: 'stone-foundation', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
    {
      moduleId: 'stone-front-wall',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'stone',
        cutouts: [
          { min: [-3, 1, 5], max: [3, 9, 6] },
          { min: [-7, 4, 5], max: [-4, 8, 6] },
          { min: [4, 4, 5], max: [7, 8, 6] },
        ],
      },
    },
    {
      moduleId: 'stone-back-wall',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'stone',
        cutout: { min: [-3, 4, -6], max: [3, 8, -5] },
      },
    },
    {
      moduleId: 'stone-left-wall',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'stone',
        cutout: { min: [-8, 4, -2], max: [-7, 8, 2] },
      },
    },
    {
      moduleId: 'stone-right-wall',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'stone',
        cutout: { min: [7, 4, -2], max: [8, 8, 2] },
      },
    },
    { moduleId: 'stair-step-1', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-step-2', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-step-3', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'stair-step-4', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'wood-floor-2f', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    {
      moduleId: 'wood-upper-front',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'wood',
        cutouts: [
          { min: [-6, 13, 5], max: [-2, 17, 6] },
          { min: [2, 13, 5], max: [6, 17, 6] },
        ],
      },
    },
    {
      moduleId: 'wood-upper-back',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'wood',
        cutout: { min: [-3, 13, -6], max: [3, 17, -5] },
      },
    },
    {
      moduleId: 'wood-upper-left',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'wood',
        cutout: { min: [-8, 13, -2], max: [-7, 17, 2] },
      },
    },
    {
      moduleId: 'wood-upper-right',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'wood',
        cutout: { min: [7, 13, -2], max: [8, 17, 2] },
      },
    },
    { moduleId: 'wood-roof', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
  ];
  return { plan, modules };
}

/**
 * Non-isomorphic valid authored two-storey control:
 * - Different footprint (20x10 cells = 5.0m x 2.5m), different storey height (1F Y=1 -> 2F Y=9, +2.00m rise, 2F top 2.25m)
 * - Left-side front doorway (x: [-9, -5), z: [4, 5)) leading into a clear approach foyer (x: [-9, -7), z: [-4, 4))
 * - Straight 7-tread flight climbing +X along the back wall (z: [-4, -1), width 3 cells = 0.75m, depth 2 cells = 0.50m, riser 1 cell = 0.25m)
 * - Open stairwell along the entire back strip with >= 2.25m headroom and direct exit onto 2F landing (x: [7, 9)) and front deck
 * - Real through-wall window cutouts on front and back walls
 */
export function validStraightStairLoftFixture(): { plan: LggPlan; modules: LggModule[] } {
  const plan: LggPlan = {
    planId: 'straight-stair-loft-2f',
    bounds: { min: [-10, 0, -5], max: [10, 18, 5] },
    modules: [
      { moduleId: 'loft-foundation', bounds: { min: [-10, 0, -5], max: [10, 1, 5] }, dependsOn: [] },
      { moduleId: 'loft-front-wall', bounds: { min: [-10, 1, 4], max: [10, 17, 5] }, dependsOn: ['loft-foundation'] },
      { moduleId: 'loft-back-wall', bounds: { min: [-10, 1, -5], max: [10, 17, -4] }, dependsOn: ['loft-foundation'] },
      { moduleId: 'loft-left-wall', bounds: { min: [-10, 1, -4], max: [-9, 17, 4] }, dependsOn: ['loft-foundation'] },
      { moduleId: 'loft-right-wall', bounds: { min: [9, 1, -4], max: [10, 17, 4] }, dependsOn: ['loft-foundation'] },
      { moduleId: 'loft-stair-1', bounds: { min: [-7, 1, -4], max: [-5, 2, -1] }, dependsOn: ['loft-foundation'] },
      { moduleId: 'loft-stair-2', bounds: { min: [-5, 1, -4], max: [-3, 3, -1] }, dependsOn: ['loft-stair-1'] },
      { moduleId: 'loft-stair-3', bounds: { min: [-3, 1, -4], max: [-1, 4, -1] }, dependsOn: ['loft-stair-2'] },
      { moduleId: 'loft-stair-4', bounds: { min: [-1, 1, -4], max: [1, 5, -1] }, dependsOn: ['loft-stair-3'] },
      { moduleId: 'loft-stair-5', bounds: { min: [1, 1, -4], max: [3, 6, -1] }, dependsOn: ['loft-stair-4'] },
      { moduleId: 'loft-stair-6', bounds: { min: [3, 1, -4], max: [5, 7, -1] }, dependsOn: ['loft-stair-5'] },
      { moduleId: 'loft-stair-7', bounds: { min: [5, 1, -4], max: [7, 8, -1] }, dependsOn: ['loft-stair-6'] },
      { moduleId: 'loft-2f-landing', bounds: { min: [7, 8, -4], max: [9, 9, 4] }, dependsOn: ['loft-right-wall'] },
      { moduleId: 'loft-2f-front', bounds: { min: [-9, 8, -1], max: [7, 9, 4] }, dependsOn: ['loft-front-wall', 'loft-left-wall'] },
      { moduleId: 'loft-roof', bounds: { min: [-10, 17, -5], max: [10, 18, 5] }, dependsOn: ['loft-front-wall', 'loft-back-wall', 'loft-left-wall', 'loft-right-wall'] },
    ],
  };
  const modules: LggModule[] = [
    { moduleId: 'loft-foundation', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
    {
      moduleId: 'loft-front-wall',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'brick',
        cutouts: [
          { min: [-9, 1, 4], max: [-5, 8, 5] },
          { min: [0, 3, 4], max: [5, 7, 5] },
          { min: [-4, 11, 4], max: [2, 15, 5] },
        ],
      },
    },
    {
      moduleId: 'loft-back-wall',
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: 'brick',
        cutout: { min: [-3, 11, -5], max: [3, 15, -4] },
      },
    },
    { moduleId: 'loft-left-wall', revision: 1, description: { kind: 'grid-box-v1', materialId: 'brick' } },
    { moduleId: 'loft-right-wall', revision: 1, description: { kind: 'grid-box-v1', materialId: 'brick' } },
    { moduleId: 'loft-stair-1', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'loft-stair-2', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'loft-stair-3', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'loft-stair-4', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'loft-stair-5', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'loft-stair-6', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'loft-stair-7', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'loft-2f-landing', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'loft-2f-front', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'loft-roof', revision: 1, description: { kind: 'grid-box-v1', materialId: 'slate' } },
  ];
  return { plan, modules };
}

/**
 * Negative control whose stairs are explicitly identified as unwalkable (0.75m risers + sealed slab)
 * inside a 5x5-cell interior cavity that is geometrically too cramped for any bounded 0.25m-riser repair.
 */
export function unrepairableCrampedStairTowerFixture(): { plan: LggPlan; modules: LggModule[] } {
  const plan: LggPlan = {
    planId: 'cramped-unrepairable-tower',
    bounds: { min: [-3, 0, -3], max: [4, 20, 4] },
    modules: [
      { moduleId: 'tower-base', bounds: { min: [-3, 0, -3], max: [4, 1, 4] }, dependsOn: [] },
      { moduleId: 'tower-front', bounds: { min: [-3, 1, 3], max: [4, 19, 4] }, dependsOn: ['tower-base'] },
      { moduleId: 'tower-back', bounds: { min: [-3, 1, -3], max: [4, 19, -2] }, dependsOn: ['tower-base'] },
      { moduleId: 'tower-left', bounds: { min: [-3, 1, -2], max: [-2, 19, 3] }, dependsOn: ['tower-base'] },
      { moduleId: 'tower-right', bounds: { min: [3, 1, -2], max: [4, 19, 3] }, dependsOn: ['tower-base'] },
      { moduleId: 'tower-stair-1', bounds: { min: [0, 1, 0], max: [3, 4, 2] }, dependsOn: ['tower-base'] },
      { moduleId: 'tower-stair-2', bounds: { min: [0, 4, -2], max: [3, 7, 0] }, dependsOn: ['tower-stair-1'] },
      { moduleId: 'tower-stair-3', bounds: { min: [-2, 7, -2], max: [0, 10, 0] }, dependsOn: ['tower-stair-2'] },
      { moduleId: 'tower-2f-slab', bounds: { min: [-2, 10, -2], max: [3, 11, 3] }, dependsOn: ['tower-front', 'tower-back'] },
      { moduleId: 'tower-roof', bounds: { min: [-3, 19, -3], max: [4, 20, 4] }, dependsOn: ['tower-front', 'tower-back', 'tower-left', 'tower-right'] },
    ],
  };
  const modules: LggModule[] = [
    { moduleId: 'tower-base', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
    {
      moduleId: 'tower-front',
      revision: 1,
      description: { kind: 'grid-box-v1', materialId: 'stone', cutout: { min: [-1, 1, 3], max: [2, 8, 4] } },
    },
    { moduleId: 'tower-back', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
    { moduleId: 'tower-left', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
    { moduleId: 'tower-right', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
    { moduleId: 'tower-stair-1', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'tower-stair-2', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'tower-stair-3', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'tower-2f-slab', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
    { moduleId: 'tower-roof', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
  ];
  return { plan, modules };
}
