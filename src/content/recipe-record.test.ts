import assert from 'node:assert/strict';
import test from 'node:test';
import { isRecipeRevision, normalizeRecipeName, parseHouseAppearance, parseRecipeRef, parseStoredRecipe } from './internal/recipe-record.ts';

test('recipe names have a canonical spelling, preserve case and allow Chinese names', () => {
  assert.equal(normalizeRecipeName('  林间木屋  '), '林间木屋');
  assert.equal(normalizeRecipeName('Cafe\u0301'), 'Café');
  assert.equal(normalizeRecipeName('Upper'), 'Upper');
  assert.equal(normalizeRecipeName('a'.repeat(40)), 'a'.repeat(40));
  for (const name of [null, 12, '', '　', 'a\nb', '\x00控件', 'a'.repeat(41)]) {
    assert.equal(normalizeRecipeName(name), null);
  }
});

test('recipe appearance takes only validated portable fields and freezes the snapshot', () => {
  const worldHouse = { id: 'house-1', x: 365, z: -19, floors: 2, doorColor: '#315EBF' };
  const appearance = parseHouseAppearance(worldHouse);
  worldHouse.floors = 1;
  assert.deepEqual(appearance, { floors: 2, doorColor: '#315ebf' });
  assert.ok(Object.isFrozen(appearance));
  for (const value of [null, [], {}, { floors: 0, doorColor: '#315ebf' },
    { floors: '2', doorColor: '#315ebf' }, { floors: 3, doorColor: '#315ebf' },
    { floors: 1, doorColor: '#abc' }, { floors: 1, doorColor: '#315ebf\n' }]) {
    assert.equal(parseHouseAppearance(value), null);
  }
});

test('revision reads never coerce to a different version', () => {
  assert.deepEqual(parseRecipeRef({ name: '旧屋', revision: 3 }), { name: '旧屋', revision: 3 });
  assert.ok(isRecipeRevision(Number.MAX_SAFE_INTEGER));
  for (const revision of [undefined, '1', 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(parseRecipeRef({ name: '旧屋', revision }), null);
  }
});

test('a missing record is distinct from a corrupt or newer stored recipe', () => {
  const stored = { schemaVersion: 1, name: '屋', revision: 1, appearance: { floors: 1, doorColor: '#123456' } };
  assert.equal(parseStoredRecipe(undefined), null);
  assert.deepEqual(parseStoredRecipe(stored), stored);
  const derived = { ...stored, name: '新屋', parent: { name: '屋', revision: 1 } };
  assert.deepEqual(parseStoredRecipe(derived), derived);
  assert.ok(Object.isFrozen(parseStoredRecipe(derived)?.parent));
  for (const value of [null, { ...stored, schemaVersion: 2 }, { ...stored, name: ' 屋 ' }, { ...stored, parent: {} }]) {
    assert.throws(() => parseStoredRecipe(value), /无法读取/);
  }
});
