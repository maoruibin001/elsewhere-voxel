import assert from 'node:assert/strict';
import test from 'node:test';
import { requestModelPlan } from './client.ts';
import { isModelOutputFor, parseModelOutput, readModelResult } from './protocol.ts';
import { readModelTeleportContext, teleportAuthorization } from './teleport-candidate.ts';

const direct = '现在把我送到喷泉边';
const explicitDrop = '把我传送到石台上空，让我从那里落下';
const one = { targets: [{ ref: 't1', label: '喷泉边' }] } as const;
const multiple = { targets: [...one.targets, { ref: 't2', label: '另一个喷泉边' }] } as const;
const grant = { kind: 'teleport', teleport: { targetRef: 't1' } } as const;

function raw(teleport: unknown, overlay: object = {}) {
  return JSON.stringify({ action: 'teleport', color: null, message: null, teleport, ...overlay });
}

test('direct first-person orders name one destination and do not infer an airborne permission', () => {
  for (const [input, expected] of [[direct, '喷泉边'], ['麻烦把我传送到北侧石台。', '北侧石台'],
    ['请帮我传到桥头吧！', '桥头'], ['现在送我去瑶池', '瑶池'], ['Please teleport me to the fountain!', 'the fountain'],
    ['把我送到石台上空', '石台上空']]) {
    assert.deepEqual(teleportAuthorization(input as string), { targetText: expected }, input as string);
  }
  assert.deepEqual(teleportAuthorization(explicitDrop), { targetText: '石台上空', allowAirborne: true });
  assert.deepEqual(teleportAuthorization('Teleport me to the tower, let me fall from there.'), { targetText: 'the tower', allowAirborne: true });
});

test('questions, conditionals, negations, quotations, combination and unresolved directions never authorize movement', () => {
  for (const input of ['能把我送到喷泉边吗', '现在把我送到喷泉边？', '送我去喷泉边好吗', '把我送到喷泉边？让我掉下去',
    '如果安全，就把我送到喷泉边', '把我送到喷泉边的话', '别把我送到喷泉边', '把我送到喷泉边，不要真的传送',
    '他说把我送到喷泉边', '「现在把我送到喷泉边」', '念一下 现在把我送到喷泉边', '把树传送到喷泉边',
    '把我送到那边', '把我送到喷泉边或桥头', '把我送到喷泉边并引水', '把我传送到 t1', '把我送到 house-42',
    '把我送到喷泉边但别真传', '把我送到喷泉边前提是能落脚', '把我送到喷泉边等会儿',
    '把我送到喷泉上方 30 米', '把我送到 (1, 2, 3)', '让玩家站在传送门边', '不是让你把我送到喷泉',
    'Can you send me to the fountain?', 'Teleport me to the fountain or the bench', 'Teleport me to the tower if it is safe',
    'Do not teleport me to the fountain', '"Teleport me to the fountain"', 'Teleport me to somewhere']) {
    assert.equal(teleportAuthorization(input), null, input);
  }
});

test('context rejects durable target identity, coordinates, duplicated references and invented airborne access', () => {
  assert.deepEqual(readModelTeleportContext(one, direct), one);
  assert.deepEqual(readModelTeleportContext({ ...one, allowAirborne: true }, explicitDrop), { ...one, allowAirborne: true });
  for (const value of [{ ...one, allowAirborne: true }, { ...one, allowAirborne: false }, { ...one, stamp: 'scope-b' },
    { targets: [{ ref: 't1', label: '喷泉 house-77' }] }, { targets: [{ ref: 'house-77', label: '喷泉' }] },
    { targets: [{ ...one.targets[0], positionMeters: [0, 0, 0] }] }, { targets: [{ ref: 't33', label: '喷泉' }] },
    { targets: [one.targets[0], one.targets[0]] }]) assert.equal(readModelTeleportContext(value, direct), undefined);
  assert.equal(readModelTeleportContext(one, '把我送到喷泉边吗？'), undefined);
  assert.equal(readModelTeleportContext({ targets: Array.from({ length: 32 }, (_, i) => ({ ref: 't' + (i + 1), label: '石台' })) }, direct)?.targets.length, 32);
});

test('exact target and same raw turn protect the write and coexist with legacy query, structure and water', () => {
  assert.deepEqual(parseModelOutput(raw(grant.teleport), false, undefined, undefined, undefined, one), grant);
  assert.equal(isModelOutputFor(raw(grant.teleport), grant, false, undefined, undefined, undefined, one), true);
  assert.equal(isModelOutputFor(raw({ targetRef: 't2' }), grant, false, undefined, undefined, undefined, one), false);
  const payload = { structure: null, edit: null, query: null, water: null };
  assert.deepEqual(parseModelOutput(raw(grant.teleport, payload), {}, undefined, 'allow', { sources: [] }, one), grant);
  assert.deepEqual(parseModelOutput(raw(null, { ...payload, action: 'water', water: { kind: 'place-here', depthMeters: null,
    inletMetersPerSecond: null } }), {}, undefined, 'allow', { sources: [] }, one), { kind: 'water', water: { kind: 'place-here' } });
  for (const invalid of [{ targetRef: 't2' }, { targetRef: 't1', allowAirborne: true }, { targetRef: 't1', feetMeters: [1, 0, 1] },
    { targetRef: 't1', worldId: 'foreign' }, { targetRef: 'house-44' }]) {
    assert.equal(parseModelOutput(raw(invalid), false, undefined, undefined, undefined, one), undefined);
  }
  assert.equal(parseModelOutput(raw(grant.teleport), false, undefined, undefined, undefined, multiple), undefined);
  assert.equal(parseModelOutput(raw(null, { action: 'build' }), false, undefined, undefined, undefined, multiple), undefined);
  assert.equal(parseModelOutput(raw(grant.teleport), false, undefined, undefined, undefined, { targets: [] }), undefined);
  assert.equal(readModelResult({ ...grant, yaw: 1 }, false, undefined, undefined, undefined, one), undefined);
  assert.equal(parseModelOutput(raw(grant.teleport), false, undefined, 'only', undefined, one), undefined);
  assert.equal(parseModelOutput(raw(grant.teleport), true, 'author', undefined, undefined, one), undefined);
  const clarify = raw(null, { action: 'clarify', message: '具体是哪座喷泉？' });
  assert.deepEqual(parseModelOutput(clarify, false, undefined, undefined, undefined, multiple), { kind: 'clarification', message: '具体是哪座喷泉？' });
});

test('the browser independently blocks unsupported requests before HTTP and verifies the exact raw receipt', async t => {
  const id = 'teleport-client';
  const response = { ok: true, requestId: id, result: grant, rawOutput: raw(grant.teleport),
    route: { kind: 'codex', provider: 'openai', model: 'fixture', threadId: 'teleport-thread', turnId: 'teleport-turn' } };
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/model-plan');
    assert.deepEqual(JSON.parse(String(init.body)), { requestId: id, input: direct, teleport: one });
    return Response.json(response);
  });
  assert.deepEqual(await requestModelPlan(id, direct, { teleport: one }), response);
  for (const variant of [{ ...response, rawOutput: undefined }, { ...response, requestId: 'previous' },
    { ...response, rawOutput: raw({ targetRef: 't2' }) }]) {
    fetch.mock.mockImplementation(async () => Response.json(variant));
    assert.equal((await requestModelPlan(id, direct, { teleport: one })).ok, false);
  }
  const before = fetch.mock.callCount();
  const notAuthorized = await requestModelPlan(id, '如果安全，把我送到喷泉边', { teleport: one });
  assert.ok(!notAuthorized.ok && notAuthorized.code === 'MODEL_PLAN_TELEPORT_NOT_AUTHORIZED');
  assert.equal((await requestModelPlan(id, direct, { teleport: { ...one, allowAirborne: true } })).ok, false);
  assert.equal((await requestModelPlan(id, direct, { teleport: one, query: 'only' })).ok, false);
  assert.equal(fetch.mock.callCount(), before);
});
