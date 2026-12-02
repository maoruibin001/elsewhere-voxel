import assert from 'node:assert/strict';
import test from 'node:test';
import { isModelOutputFor, parseModelOutput, readModelResult } from './protocol.ts';

const payload = {
  filters: { name: null, role: '墙体', area: '院内', source: null }, order: 'distance', limit: 2,
};
const raw = (query: unknown) => JSON.stringify({ action: 'query', message: null, query });
const expected = { kind: 'query', query: { filters: { role: '墙体', area: '院内' }, order: 'distance', limit: 2 } } as const;

test('the query mode normalizes the provider shape to the C result and requires identical raw output', () => {
  assert.deepEqual(parseModelOutput(raw(payload), false, undefined, 'only'), expected);
  assert.deepEqual(readModelResult(expected, false, undefined, 'only'), expected);
  assert.equal(isModelOutputFor(raw(payload), expected, false, undefined, 'only'), true);
  assert.equal(isModelOutputFor(raw({ ...payload, limit: 3 }), expected, false, undefined, 'only'), false);
  assert.equal(parseModelOutput(raw(payload)), undefined);
  assert.equal(readModelResult(expected, false), undefined);
  assert.equal(parseModelOutput(raw(payload), false, 'author', 'only'), undefined);
});

test('query rejects invalid role/sort/scoped names and all coordinates, IDs and mutation shapes', () => {
  for (const [field, value] of [['worldId', 'slot:other'], ['entityId', 'house-1'], ['partId', 'wall-b'], ['originMeters', [0, 0, 0]],
    ['radiusMeters', 2], ['cursor', 'q1.32'], ['operation', 'delete'], ['limit', 257], ['limit', 2.5], ['order', 'reverse-distance']]) {
    assert.equal(parseModelOutput(raw({ ...payload, [field as string]: value }), false, undefined, 'only'), undefined, String(field));
  }
  for (const [field, value] of [['role', 'house-1'], ['role', 'role/with/path'], ['role', '墙\u0000体'], ['role', '  '], ['role', ['墙']],
    ['area', 'world:foreign'], ['name', 'structure-200'], ['source', 'ambient'], ['world', 'elsewhere'], ['bounds', {}], ['parent', { entityId: 'house-1' }]]) {
    assert.equal(parseModelOutput(raw({ ...payload, filters: { ...payload.filters, [field as string]: value } }), false, undefined, 'only'),
      undefined, String(value));
  }
  assert.equal(readModelResult({ ...expected, op: 'remove' }, false, undefined, 'only'), undefined);
  assert.equal(readModelResult({ kind: 'clarification', message: '选择哪一个？', operations: [] }, false, undefined, 'only'), undefined);
  assert.equal(readModelResult({ kind: 'command', command: { type: 'undo' } }, false, undefined, 'only'), undefined);
  assert.equal(parseModelOutput(JSON.stringify({ action: 'query', message: null, color: null, query: payload }), false, undefined, 'only'), undefined);
});

test('allow accepts query or the pre-existing result set with mutually exclusive payloads', () => {
  const allowed = JSON.stringify({ action: 'query', message: null, color: null, structure: null, edit: null, query: payload });
  assert.deepEqual(parseModelOutput(allowed, {}, undefined, 'allow'), expected);
  for (const key of ['structure', 'edit']) {
    assert.equal(parseModelOutput(JSON.stringify({ ...JSON.parse(allowed), [key]: {} }), {}, undefined, 'allow'), undefined);
  }
  assert.deepEqual(parseModelOutput(JSON.stringify({ action: 'undo', color: null, message: null, query: null }), false, undefined, 'allow'),
    { kind: 'command', command: { type: 'undo' } });
  assert.equal(parseModelOutput(JSON.stringify({ action: 'undo', color: null, message: null, query: payload }), false, undefined, 'allow'), undefined);
  const all = { filters: null, limit: null, order: null };
  assert.deepEqual(parseModelOutput(raw(all), false, undefined, 'only'), { kind: 'query', query: {} });
  assert.equal(parseModelOutput(raw({ order: null, limit: null }), false, undefined, 'only'), undefined);
});
