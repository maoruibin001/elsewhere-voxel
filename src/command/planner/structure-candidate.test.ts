import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGridBoxCandidate } from './structure-candidate.ts';

function example() {
  const first = { min: [-4, 0, -2], max: [1, 4, 0] };
  const second = { min: [1, 0, -2], max: [5, 4, 0] };
  return {
    plan: {
      planId: 'two-blocks',
      bounds: { min: first.min, max: second.max },
      modules: [
        { moduleId: 'first', bounds: first, dependsOn: [] as string[] },
        { moduleId: 'second', bounds: second, dependsOn: ['first'] },
      ],
    },
    modules: [
      { moduleId: 'second', revision: 2, description: { kind: 'grid-box-v1', materialId: 'blue' } },
      { moduleId: 'first', revision: 1, description: {
        kind: 'grid-box-v1', materialId: 'unpainted', cutout: { min: [-3, 1, -2], max: [-1, 3, 0] },
      } },
    ],
  };
}

function expectFailure(raw: string, path: string, code = 'INVALID_INPUT') {
  const result = parseGridBoxCandidate(raw);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, code);
    assert.equal(result.path, path);
  }
}

test('bounded JSON fixture parses half-open negative cells and reordered details', () => {
  const value = example();
  assert.deepEqual(parseGridBoxCandidate(JSON.stringify(value)), { ok: true, ...value });
});

test('candidate rejects coordinate overflow, fractions, non-positive boxes and escaping extents', () => {
  const value = example();
  value.plan.modules[0].bounds = { min: [-4, 0, -2], max: [1, 4, 32_769] };
  expectFailure(JSON.stringify(value), 'plan.modules[0].bounds.max', 'RESOURCE_LIMIT');
  value.plan.modules[0].bounds.max = [0.5, 4, 0];
  expectFailure(JSON.stringify(value), 'plan.modules[0].bounds.max');
  value.plan.modules[0].bounds.max = [1, 4, -2];
  expectFailure(JSON.stringify(value), 'plan.modules[0].bounds');
  value.plan.modules[0].bounds.max = [6, 4, 0];
  expectFailure(JSON.stringify(value), 'plan.modules[0].bounds');
});

test('candidate rejects outside, empty and malformed cutouts', () => {
  const value = example();
  const open = value.modules[1].description;
  open.cutout = { min: [-5, 1, -2], max: [-1, 3, 0] };
  expectFailure(JSON.stringify(value), 'modules[1].description.cutout');
  open.cutout = value.plan.modules[0].bounds;
  expectFailure(JSON.stringify(value), 'modules[1].description.cutout');
  const malformed = { ...value, modules: [value.modules[0], { ...value.modules[1], description: { ...open, cutout: null } }] };
  expectFailure(JSON.stringify(malformed), 'modules[1].description.cutout');
});

test('candidate rejects arbitrary cells, executable fields and host-controlled context', () => {
  const value = example();
  expectFailure(JSON.stringify({ ...value, worldRevision: 4, allowedMaterials: ['unpainted'] }), 'output');
  const module = value.modules[0];
  const rawCells = { ...module, description: { ...module.description, cells: [[1, 2, 3]] } };
  expectFailure(JSON.stringify({ ...value, modules: [rawCells, value.modules[1]] }), 'modules[0].description');
  const code = { ...module, description: { ...module.description, source: 'return 1' } };
  expectFailure(JSON.stringify({ ...value, modules: [code, value.modules[1]] }), 'modules[0].description');
  expectFailure(JSON.stringify({ ...value, modules: [{ ...module, revision: 0 }, value.modules[1]] }), 'modules[0].revision');
  expectFailure('{"unfinished":', 'output');
});

test('candidate rejects mismatched module rosters and repeated or unknown dependency IDs', () => {
  const value = example();
  value.plan.modules[1].dependsOn = ['unknown'];
  expectFailure(JSON.stringify(value), 'plan.modules[1].dependsOn');
  value.plan.modules[1].dependsOn = ['first', 'first'];
  expectFailure(JSON.stringify(value), 'plan.modules[1].dependsOn');
  value.plan.modules[1].dependsOn = ['first'];
  value.modules[1].moduleId = 'second';
  expectFailure(JSON.stringify(value), 'modules[1].moduleId');
  value.plan.modules[1].moduleId = 'first';
  expectFailure(JSON.stringify(value), 'plan.modules[1].moduleId');
});

test('candidate rejects a cycle through otherwise valid coarse dependencies', () => {
  const value = example();
  value.plan.modules[0].dependsOn = ['second'];
  expectFailure(JSON.stringify(value), 'plan.modules');
});

test('candidate caps UTF-8 bytes, module count and per-module dependencies before expansion', () => {
  const value = example();
  expectFailure('界'.repeat(22_000), 'output', 'RESOURCE_LIMIT');
  value.plan.modules[1].dependsOn = Array.from({ length: 64 }, (_, index) => 'module-' + index);
  expectFailure(JSON.stringify(value), 'plan.modules[1].dependsOn', 'RESOURCE_LIMIT');
  value.plan.modules = Array.from({ length: 65 }, () => value.plan.modules[0]);
  expectFailure(JSON.stringify(value), 'plan.modules', 'RESOURCE_LIMIT');
});
