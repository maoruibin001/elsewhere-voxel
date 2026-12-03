import assert from 'node:assert/strict';
import test from 'node:test';
import { requestModelPlan } from './client.ts';
import { isModelOutputFor, parseModelOutput, readModelResult } from './protocol.ts';
import { readModelWaterContext, readModelWaterIntent } from './water-candidate.ts';

const placeContext = { sources: [] } as const;
const selected = { sources: [{ ref: 'w1', label: '蓝色平台旁的水源' }] } as const;

function raw(water: unknown, patch: object = {}) {
  return JSON.stringify({ action: 'water', color: null, message: null, water, ...patch });
}

test('temporary water context admits only bounded display labels and unique whitelisted aliases', () => {
  assert.deepEqual(readModelWaterContext(placeContext), placeContext);
  assert.deepEqual(readModelWaterContext(selected), selected);
  for (const value of [null, { sources: [], worldId: 'current' }, { sources: [{ ref: 'w1', label: '岸侧', id: 'water-private' }] },
    { sources: [{ ref: 'water-durable1', label: '岸侧' }] }, { sources: [{ ref: 'w33', label: '岸侧' }] },
    { sources: [{ ref: 'ｗ1', label: '岸侧' }] }, { sources: [{ ref: 'w1', label: '岸侧 water-durable1' }] },
    { sources: [{ ref: 'w1', label: '岸\u202e侧' }] }, { sources: [selected.sources[0], selected.sources[0]] }]) {
    assert.equal(readModelWaterContext(value), undefined, JSON.stringify(value));
  }
  assert.equal(readModelWaterContext({ sources: Array.from({ length: 32 }, (_, i) => ({ ref: `w${i + 1}`, label: `${i + 1}号水源` })) })?.sources.length, 32);
});

test('native water proposals preserve defaults and only resolve edits against the current caller context', () => {
  const place = { kind: 'place-here', depthMeters: null, inletMetersPerSecond: null };
  assert.deepEqual(parseModelOutput(raw(place), false, undefined, undefined, placeContext), { kind: 'water', water: { kind: 'place-here' } });
  assert.equal(parseModelOutput(raw(place)), undefined);
  const remove = { kind: 'remove', sourceRef: 'w1' } as const;
  const removeResult = { kind: 'water', water: remove } as const;
  assert.deepEqual(parseModelOutput(raw(remove), false, undefined, undefined, selected), removeResult);
  assert.equal(parseModelOutput(raw(remove), false, undefined, undefined, placeContext), undefined);
  assert.equal(isModelOutputFor(raw(remove), removeResult, false, undefined, undefined, selected), true);
  assert.equal(isModelOutputFor(raw({ ...remove, sourceRef: 'w2' }), removeResult, false, undefined, undefined, selected), false);
  const update = { kind: 'update', sourceRef: 'w1', depthMeters: 0.5, inletMetersPerSecond: null, moveHere: true };
  assert.deepEqual(parseModelOutput(raw(update, { structure: null, edit: null, query: null }), {}, undefined, 'allow', selected),
    { kind: 'water', water: { kind: 'update', depthMeters: 0.5, sourceRef: 'w1', moveHere: true } });
  assert.equal(readModelResult({ kind: 'water', water: remove, sourceId: 'water-private' }, false, undefined, undefined, selected), undefined);
});

test('wrong scope, injected simulator state and impossible water values fail closed', () => {
  const place = { kind: 'place-here', depthMeters: null, inletMetersPerSecond: null };
  const update = { kind: 'update', sourceRef: 'w1', depthMeters: null, inletMetersPerSecond: null, moveHere: null };
  for (const invalid of [{ ...place, x: 1 }, { ...place, position: [0, 0, 1] }, { ...place, worldId: 'other-slot' },
    { ...place, regionId: 'water-other' }, { ...place, targetDepthUnits: 100 }, { ...place, inletMetersPerSecond: 3.1 },
    { ...place, depthMeters: 0.049 }, { ...place, depthMeters: 2.5 }, { ...place, depthMeters: '0.2' },
    { ...update }, { ...update, moveHere: false }, { ...update, sourceRef: 'w32', depthMeters: 0.6 },
    { kind: 'remove', sourceRef: 'w1', depthMeters: 0.5 }, { kind: 'place-here' }, { kind: 'fire' }]) {
    assert.equal(readModelWaterIntent(invalid, selected, true), undefined, JSON.stringify(invalid));
  }
  assert.equal(readModelWaterIntent({ kind: 'place-here', depthMeters: NaN }, selected), undefined);
  assert.equal(parseModelOutput(raw(place), false, 'author', undefined, selected), undefined);
  assert.equal(parseModelOutput(raw(place), false, undefined, 'only', selected), undefined);
});

test('open query, clarity and legacy commands keep mutually exclusive payloads', () => {
  const query = { filters: { name: null, role: 'wall', area: null, source: null }, order: null, limit: null };
  const queryRaw = raw(null, { action: 'query', query, structure: null, edit: null });
  assert.deepEqual(parseModelOutput(queryRaw, {}, undefined, 'allow', selected), { kind: 'query', query: { filters: { role: 'wall' } } });
  const clarifies = raw(null, { action: 'clarify', message: '要删除哪个水源？' });
  assert.deepEqual(parseModelOutput(clarifies, false, undefined, undefined, selected), { kind: 'clarification', message: '要删除哪个水源？' });
  assert.equal(parseModelOutput(raw({ kind: 'remove', sourceRef: 'w1' }, { action: 'build' }), false, undefined, undefined, selected), undefined);
  assert.equal(parseModelOutput(raw({ kind: 'remove', sourceRef: 'w1' }, { query, structure: null, edit: null }), {}, undefined, 'allow', selected), undefined);
  assert.deepEqual(parseModelOutput(JSON.stringify({ action: 'build', color: null, message: null })), { kind: 'command', command: { type: 'build' } });
});

test('browser verifies both the request-bound raw water proposal and selected reference', async t => {
  const id = 'water-client-provenance';
  const options = { water: selected } as const;
  const water = { kind: 'remove', sourceRef: 'w1' };
  const response = { ok: true, requestId: id, route: { kind: 'codex', provider: 'openai', model: 'fixture', threadId: 't', turnId: 'u' },
    result: { kind: 'water', water }, rawOutput: raw(water) };
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/model-plan');
    assert.deepEqual(JSON.parse(String(init.body)), { requestId: id, input: '删掉选中的水源', ...options });
    return Response.json(response);
  });
  assert.deepEqual(await requestModelPlan(id, '删掉选中的水源', options), response);
  for (const altered of [{ ...response, rawOutput: undefined }, { ...response, requestId: 'previous' },
    { ...response, rawOutput: raw({ ...water, sourceRef: 'w2' }) },
    { ...response, result: { kind: 'water', water: { ...water, sourceId: 'water-persisted' } } }]) {
    fetch.mock.mockImplementation(async () => Response.json(altered));
    assert.equal((await requestModelPlan(id, '删掉选中的水源', options)).ok, false);
  }
  const sent = fetch.mock.callCount();
  assert.equal((await requestModelPlan(id, '查水源', { ...options, query: 'only' })).ok, false);
  assert.equal((await requestModelPlan(id, '看参考图', { ...options, imageInput: { mode: 'analyze', references: [] } })).ok, false);
  assert.equal(fetch.mock.callCount(), sent);
});
