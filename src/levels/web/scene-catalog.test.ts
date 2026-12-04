import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { bootstrap } from '../../kernel/index.ts';
import { module } from './index.ts';
import { gravelCourt } from './internal/content/gravel-court.ts';
import { loadSceneCatalog, prepareScenePatch, SceneManifestError } from './internal/scene-catalog.ts';

const fill = (min: readonly number[], max: readonly number[], materialId: string | null = 'stone') =>
  ({ type: 'fillBox', aabb: { min, max }, materialId });

function draft() {
  return { ...gravelCourt, requires: ['rules@1', 'chunk-patch@1'], rules: ['two', 'one'],
    panels: ['zeta', 'alpha'], setup: [fill([-32, -32, -32], [0, 0, 0]), fill([-1, -1, -1], [1, 1, 1], null)] };
}

const available = {
  worldRevision: 7,
  services: new Set(['chunk-patch@1', 'rules@1']),
  materials: new Set(['stone']),
  rules: new Set(['one', 'two']),
  panels: new Set(['zeta', 'alpha']),
};

function failure(code: SceneManifestError['code'], path: string) {
  return (error: unknown) => error instanceof SceneManifestError && error.code === code && error.path === path;
}

test('assembles the original sandbox module and prepares version-locked compressed terrain', async () => {
  const host = await bootstrap([module], { clock: () => 0 });
  try {
    host.stepTo(2);
    assert.equal(host.simTick, 2);
  } finally {
    host.dispose();
  }

  const catalog = loadSceneCatalog([gravelCourt]);
  const scene = catalog.get('gravel-court', 1);
  const patch = prepareScenePatch(scene, available);
  assert.equal(scene.title, '碎石庭院');
  assert.deepEqual(scene.spawn, { origin: [0, 0, 2], yawQuarter: 2 });
  assert.equal(patch?.ops.length, 5);
  assert.equal(scene.cellWrites, 3_946);
  assert.deepEqual(patch?.dependencies, { worldRevision: 7 });
  assert.deepEqual(patch?.touchedEntities, []);
  assert.ok(patch?.ops.every((op) => op.type === 'fillBox'));
});

test('keeps scene versions distinct and canonicalizes indexes and dependency lists', () => {
  const scene = draft();
  const other = { ...scene, id: 'amber-terrace' };
  const sources = [JSON.stringify(scene), { ...scene, revision: 10 }, { ...scene, revision: 2 }, other];
  const first = loadSceneCatalog(sources);
  const second = loadSceneCatalog(sources.slice().reverse());
  assert.deepEqual(first.list, second.list);
  assert.deepEqual(first.list.map(({ id, revision }) => [id, revision]), [
    ['amber-terrace', 1], ['gravel-court', 1], ['gravel-court', 2], ['gravel-court', 10],
  ]);
  assert.deepEqual(first.get(scene.id, 1).requires, ['chunk-patch@1', 'rules@1']);
  assert.deepEqual(first.get(scene.id, 1).rules, ['one', 'two']);
  assert.deepEqual(first.get(scene.id, 1).panels, ['alpha', 'zeta']);
  assert.throws(() => first.get(scene.id, 3), failure('NOT_FOUND', 'catalog'));
  assert.throws(() => loadSceneCatalog([scene, JSON.stringify(scene)]), failure('INVALID_INPUT', 'catalog'));
});

test('preserves fill order and computes exact half-open chunk keys across negative coordinates', () => {
  const scene = loadSceneCatalog([draft()]).list[0];
  const patch = prepareScenePatch(scene, available);
  assert.deepEqual(patch?.touchedChunks, [
    '-1,-1,-1', '-1,-1,0', '-1,0,-1', '-1,0,0', '0,-1,-1', '0,-1,0', '0,0,-1', '0,0,0',
  ]);
  assert.equal(scene.cellWrites, 32 ** 3 + 8);
  assert.equal(scene.ops[0].materialId, 'stone');
  assert.equal(scene.ops[1].materialId, null);

  const boundary = { ...draft(), setup: [
    fill([-32768, 32767, 32767], [-32767, 32768, 32768]),
    fill([32767, -32768, -32768], [32768, -32767, -32767]),
  ] };
  assert.deepEqual(loadSceneCatalog([boundary]).list[0].chunks, ['-1024,1023,1023', '1023,-1024,-1024']);
});

test('reports missing service version, material, rule, or panel before returning any patch', () => {
  const scene = loadSceneCatalog([draft()]).list[0];
  assert.throws(() => prepareScenePatch(scene, { ...available, services: new Set(['chunk-patch@2', 'rules@1']) }),
    failure('MISSING_DEPENDENCY', 'requires'));
  assert.throws(() => prepareScenePatch(scene, { ...available, materials: new Set() }),
    failure('MISSING_DEPENDENCY', 'materials'));
  assert.throws(() => prepareScenePatch(scene, { ...available, rules: new Set() }), failure('MISSING_DEPENDENCY', 'rules'));
  assert.throws(() => prepareScenePatch(scene, { ...available, panels: new Set() }), failure('MISSING_DEPENDENCY', 'panels'));
  assert.throws(() => prepareScenePatch(scene, { ...available, worldRevision: -1 }), failure('INVALID_INPUT', 'worldRevision'));
  assert.equal(prepareScenePatch(loadSceneCatalog([{ ...draft(), setup: [] }]).list[0], available), null);
});

test('validates schema, allowed fields, geometry and explicit IDs', () => {
  const scene = draft();
  assert.throws(() => loadSceneCatalog(['{']), failure('INVALID_INPUT', 'manifest'));
  assert.throws(() => loadSceneCatalog([{ ...scene, unknowable: true }]), failure('INVALID_INPUT', 'manifest'));
  assert.throws(() => loadSceneCatalog([{ ...scene, schemaVersion: 2 }]), failure('INVALID_INPUT', 'schemaVersion'));
  assert.throws(() => loadSceneCatalog([{ ...scene, id: 'Case Matters' }]), failure('INVALID_INPUT', 'id'));
  assert.throws(() => loadSceneCatalog([{ ...scene, revision: 0 }]), failure('INVALID_INPUT', 'revision'));
  assert.throws(() => loadSceneCatalog([{ ...scene, title: 'broken\nlabel' }]), failure('INVALID_INPUT', 'title'));
  assert.throws(() => loadSceneCatalog([{ ...scene, requires: ['rules'] }]), failure('INVALID_INPUT', 'requires'));
  assert.throws(() => loadSceneCatalog([{ ...scene, requires: ['rules@1', 'rules@1'] }]), failure('INVALID_INPUT', 'requires'));
  assert.throws(() => loadSceneCatalog([{ ...scene, spawn: { origin: [0, NaN, 0], yawQuarter: 0 } }]),
    failure('INVALID_INPUT', 'spawn.origin'));
  assert.throws(() => loadSceneCatalog([{ ...scene, spawn: { origin: [0, 0, 0], yawQuarter: 4 } }]),
    failure('INVALID_INPUT', 'spawn.yawQuarter'));
  assert.throws(() => loadSceneCatalog([{ ...scene, setup: [{ type: 'setCells' }] }]),
    failure('INVALID_INPUT', 'setup[0].type'));
  assert.throws(() => loadSceneCatalog([{ ...scene, setup: [fill([0.25, 0, 0], [1, 1, 1])] }]),
    failure('INVALID_INPUT', 'setup[0].aabb.min'));
  assert.throws(() => loadSceneCatalog([{ ...scene, setup: [fill([1, 0, 0], [1, 1, 1])] }]),
    failure('INVALID_INPUT', 'setup[0]'));
});

test('limits source bytes, entries, references, cumulative writes and chunks', () => {
  const scene = draft();
  assert.throws(() => loadSceneCatalog([' '.repeat(131_073)]), failure('RESOURCE_LIMIT', 'manifest'));
  assert.throws(() => loadSceneCatalog(['砂'.repeat(43_691)]), failure('RESOURCE_LIMIT', 'manifest'));
  assert.throws(() => loadSceneCatalog(Array.from({ length: 65 }, () => scene)), failure('RESOURCE_LIMIT', 'catalog'));
  assert.throws(() => loadSceneCatalog([{ ...scene, panels: Array.from({ length: 33 }, (_, index) => `p-${index}`) }]),
    failure('RESOURCE_LIMIT', 'panels'));
  assert.throws(() => loadSceneCatalog([{ ...scene, setup: Array.from({ length: 257 }, () => scene.setup[0]) }]),
    failure('RESOURCE_LIMIT', 'setup'));
  assert.throws(() => loadSceneCatalog([{ ...scene, setup: [fill([0, 0, 0], [128, 64, 128]), fill([0, 0, 0], [1, 1, 1])] }]),
    failure('RESOURCE_LIMIT', 'setup[1]'));
  assert.throws(() => loadSceneCatalog([{ ...scene, setup: [fill([0, 0, 0], [8_193, 1, 1])] }]),
    failure('RESOURCE_LIMIT', 'setup[0]'));
  assert.throws(() => loadSceneCatalog([{ ...scene, setup: [fill([0, 0, 0], [4_128, 1, 1]), fill([-4_096, 0, 0], [0, 1, 1])] }]),
    failure('RESOURCE_LIMIT', 'setup[1]'));
});

test('detaches input arrays and produces identical logical hashes over multiple loads', () => {
  const source = draft();
  const second = { ...draft(), id: 'amber-terrace' };
  const catalog = loadSceneCatalog([source, second]);
  const reloaded = loadSceneCatalog([
    JSON.stringify(second),
    JSON.stringify({ ...source, requires: source.requires.slice().reverse(), rules: source.rules.slice().reverse() }),
  ]);
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  assert.equal(hash(catalog.list), hash(reloaded.list));
  assert.equal(hash(prepareScenePatch(catalog.get('gravel-court', 1), available)),
    hash(prepareScenePatch(reloaded.get('gravel-court', 1), available)));
  source.requires.push('field@1');
  source.setup.length = 0;
  assert.equal(catalog.list[1].ops.length, 2);
  assert.equal(catalog.list[1].requires.length, 2);
  assert.ok(Object.isFrozen(catalog.list[1].ops[0].aabb.min));
  assert.ok(Object.isFrozen(catalog.list[1].spawn.origin));
});
