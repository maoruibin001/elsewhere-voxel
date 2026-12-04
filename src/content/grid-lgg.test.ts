import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LggModule, LggPlan } from '../contracts/command.ts';
import type { Aabb } from '../contracts/world.ts';
import { compileGridLgg } from './internal/grid-lgg.ts';

const context = { worldRevision: 12, allowedMaterials: new Set(['sandstone', 'copper']) };

function fixture(bounds: Aabb, cutout?: Aabb) {
  const plan = { planId: 'structure', bounds, modules: [{ moduleId: 'block', bounds, dependsOn: [] }] } as const satisfies LggPlan;
  const description = { kind: 'grid-box-v1', materialId: 'sandstone', ...(cutout ? { cutout: { ...cutout } } : {}) };
  const modules = [{ moduleId: 'block', revision: 1, description }] satisfies LggModule[];
  return { plan, modules };
}

test('cutout partitions a half-open solid exactly without emitting air writes or per-cell objects', () => {
  const { plan, modules } = fixture({ min: [-2, -2, -2], max: [3, 3, 3] }, { min: [-1, -1, -1], max: [2, 2, 2] });
  const source = structuredClone({ plan, modules });
  const result = compileGridLgg(plan, modules, context);
  assert.ok(result.ok);
  assert.deepEqual(result.patch.dependencies, { worldRevision: 12 });
  assert.deepEqual(result.patch.touchedEntities, []);
  assert.deepEqual(result.patch.touchedChunks, [
    '-1,-1,-1', '-1,-1,0', '-1,0,-1', '-1,0,0', '0,-1,-1', '0,-1,0', '0,0,-1', '0,0,0',
  ]);
  assert.equal(result.patch.ops.length, 6);
  const actual = new Set<string>();
  for (const op of result.patch.ops) {
    assert.equal(op.type, 'fillBox');
    assert.equal(op.materialId, 'sandstone');
    const { min, max } = op.aabb;
    for (let x = min[0]; x < max[0]; x += 1) {
      for (let y = min[1]; y < max[1]; y += 1) {
        for (let z = min[2]; z < max[2]; z += 1) {
          const key = `${x},${y},${z}`;
          assert.ok(!actual.has(key), 'no overlapping writes');
          actual.add(key);
        }
      }
    }
  }
  const expected = new Set<string>();
  for (let x = -2; x < 3; x += 1) {
    for (let y = -2; y < 3; y += 1) {
      for (let z = -2; z < 3; z += 1) {
        if (x === -2 || x === 2 || y === -2 || y === 2 || z === -2 || z === 2) expected.add(`${x},${y},${z}`);
      }
    }
  }
  assert.deepEqual(actual, expected);
  assert.deepEqual({ plan, modules }, source);
});

test('dependencies and output are deterministic across differently ordered equivalent inputs', () => {
  const bounds = { min: [0, 0, 0], max: [4, 1, 1] } as const;
  const modules = ['a', 'b', 'c', 'd'].map((moduleId, x) => ({
    moduleId,
    bounds: { min: [x, 0, 0], max: [x + 1, 1, 1] } as Aabb,
    dependsOn: moduleId === 'a' ? ['c', 'd'] : [],
  }));
  const details = modules.map(({ moduleId }) => ({
    moduleId, revision: 1, description: { kind: 'grid-box-v1', materialId: 'copper' },
  }));
  const forward = compileGridLgg({ planId: 'assembly', bounds, modules }, details, context);
  const reverse = compileGridLgg({ planId: 'assembly', bounds, modules: modules.toReversed().map(module => ({
    ...module, dependsOn: module.dependsOn.toReversed(),
  })) }, details.toReversed(), context);
  assert.deepEqual(reverse, forward);
  assert.ok(forward.ok);
  assert.deepEqual(forward.patch.ops.map(op => op.type === 'fillBox' && op.aabb.min[0]), [2, 3, 0, 1]);
  assert.deepEqual(forward.moduleRanges, [
    { moduleId: 'c', firstOp: 0, opCount: 1 },
    { moduleId: 'd', firstOp: 1, opCount: 1 },
    { moduleId: 'a', firstOp: 2, opCount: 1 },
    { moduleId: 'b', firstOp: 3, opCount: 1 },
  ]);
});

function frameWithPanel(panel: Aabb) {
  const structure = { min: [0, 0, 0], max: [4, 4, 4] } as const;
  const plan: LggPlan = {
    planId: 'panel', bounds: structure,
    modules: [
      { moduleId: 'frame', bounds: structure, dependsOn: [] },
      { moduleId: 'panel', bounds: panel, dependsOn: ['frame'] },
    ],
  };
  const modules = [{ moduleId: 'frame', revision: 1, description: {
    kind: 'grid-box-v1', materialId: 'sandstone', cutout: { min: [0, 1, 1], max: [4, 3, 3] },
  } }, { moduleId: 'panel', revision: 1, description: { kind: 'grid-box-v1', materialId: 'copper' } }];
  return { plan, modules };
}

test('same-compile ranges attribute only solid boxes when coarse module bounds overlap', () => {
  const insert = { min: [0, 1, 1], max: [1, 3, 3] } as const;
  const { plan, modules } = frameWithPanel(insert);
  const compiled = compileGridLgg(plan, modules, context);
  assert.ok(compiled.ok);
  assert.deepEqual(compiled.moduleRanges, [
    { moduleId: 'frame', firstOp: 0, opCount: 4 },
    { moduleId: 'panel', firstOp: 4, opCount: 1 },
  ]);
  assert.deepEqual(compiled.patch.ops, [
    { type: 'fillBox', materialId: 'sandstone', aabb: { min: [0, 0, 0], max: [4, 1, 4] } },
    { type: 'fillBox', materialId: 'sandstone', aabb: { min: [0, 3, 0], max: [4, 4, 4] } },
    { type: 'fillBox', materialId: 'sandstone', aabb: { min: [0, 1, 0], max: [4, 3, 1] } },
    { type: 'fillBox', materialId: 'sandstone', aabb: { min: [0, 1, 3], max: [4, 3, 4] } },
    { type: 'fillBox', materialId: 'copper', aabb: insert },
  ]);
});

test('ambiguous solid overlap exposes no patch or module ranges', () => {
  const { plan, modules } = frameWithPanel({ min: [0, 0, 1], max: [1, 3, 3] });
  const overlap = compileGridLgg(plan, modules, context);
  assert.ok(!overlap.ok);
  assert.equal(overlap.code, 'INVALID_INPUT');
  assert.match(overlap.message, /overlaps/);
  assert.ok(!Object.hasOwn(overlap, 'patch'));
  assert.ok(!Object.hasOwn(overlap, 'moduleRanges'));
});

test('exclusive maximum and floor division keep exact negative-edge chunk bounds', () => {
  const { plan, modules } = fixture({ min: [-33, -32, -0], max: [-32, 0, 1] });
  const result = compileGridLgg(plan, modules, context);
  assert.ok(result.ok);
  assert.deepEqual(result.patch.touchedChunks, ['-2,-1,0']);
  const op = result.patch.ops[0];
  assert.equal(op.type, 'fillBox');
  assert.ok(Object.is(op.aabb.min[2], 0));
});

test('rejects untrusted malformed coordinates, writes, materials and cutouts without returning a patch', () => {
  const bounds = { min: [0, 0, 0], max: [4, 4, 4] } as const;
  const { plan, modules } = fixture(bounds);
  const invalidInputs = [
    compileGridLgg({ ...plan, bounds: { min: [0.25, 0, 0], max: [4, 4, 4] } }, modules, context),
    compileGridLgg({ ...plan, bounds: { min: [0, , 0], max: [4, 4, 4] } }, modules, context),
    compileGridLgg(plan, [{ ...modules[0], revision: 0 }], context),
    compileGridLgg(plan, [{ ...modules[0], description: { ...modules[0].description, materialId: 'unlisted' } }], context),
    compileGridLgg(plan, [{ ...modules[0], description: { ...modules[0].description, cells: [[0, 0, 0]] } }], context),
    compileGridLgg(plan, fixture(bounds, { min: [0, 0, 0], max: [5, 5, 5] }).modules, context),
    compileGridLgg(plan, fixture(bounds, bounds).modules, context),
    compileGridLgg(plan, modules, { ...context, worldRevision: -1 }),
    compileGridLgg(plan, [], context),
  ];
  for (const result of invalidInputs) {
    assert.ok(!result.ok);
    assert.equal(result.code, 'INVALID_INPUT');
    assert.ok(!Object.hasOwn(result, 'patch'));
  }
});

test('rejects missing, cyclic and repeated module references', () => {
  const bounds = { min: [0, 0, 0], max: [1, 1, 1] } as const;
  const { plan, modules } = fixture(bounds);
  for (const dependsOn of [['missing'], ['block'], ['block', 'block']]) {
    const result = compileGridLgg({ ...plan, modules: [{ moduleId: 'block', bounds, dependsOn }] }, modules, context);
    assert.ok(!result.ok);
    assert.equal(result.code, 'INVALID_INPUT');
  }
  const duplicate = compileGridLgg({ ...plan, modules: [plan.modules[0], plan.modules[0]] }, modules, context);
  assert.ok(!duplicate.ok);
  assert.equal(duplicate.code, 'INVALID_INPUT');
});

test('fails closed on coordinate, occupied-cell, operation and touched-chunk budgets', () => {
  function packedFixtures(fixtures: ReturnType<typeof fixture>[]) {
    const bounds = { min: [-32_768, -32_768, -32_768], max: [32_768, 32_768, 32_768] } as const;
    const modules = fixtures.map(({ plan }, index) => ({ ...plan.modules[0], moduleId: `m-${index}` }));
    const details = fixtures.map(({ modules }, index) => ({ ...modules[0], moduleId: `m-${index}` }));
    return compileGridLgg({ planId: 'budget', bounds, modules }, details, context);
  }

  const coordinate = fixture({ min: [0, 0, 0], max: [32_769, 1, 1] });
  const occupied = fixture({ min: [0, 0, 0], max: [128, 128, 65] });
  const singleManyChunks = fixture({ min: [0, 0, 0], max: [8_193, 1, 1] });
  const operationModules = Array.from({ length: 43 }, (_, index) => {
    const x = 4 * index;
    return fixture({ min: [x, 0, 0], max: [x + 3, 3, 3] }, { min: [x + 1, 1, 1], max: [x + 2, 2, 2] });
  });
  const chunkModules = Array.from({ length: 64 }, (_, index) => {
    const z = 32 * index;
    return fixture({ min: [-64, 0, z], max: [65, 1, z + 1] });
  });
  const cases = [
    [compileGridLgg(coordinate.plan, coordinate.modules, context), /coordinate/],
    [compileGridLgg(occupied.plan, occupied.modules, context), /cells/],
    [compileGridLgg(singleManyChunks.plan, singleManyChunks.modules, context), /chunks/],
    [packedFixtures(operationModules), /fill boxes/],
    [packedFixtures(chunkModules), /chunks/],
    [packedFixtures([...chunkModules, chunkModules[0]]), /Too many structure modules/],
  ] as const;
  for (const [result, message] of cases) {
    assert.ok(!result.ok);
    assert.equal(result.code, 'RESOURCE_LIMIT');
    assert.match(result.message, message);
    assert.ok(!Object.hasOwn(result, 'patch'));
  }
});
