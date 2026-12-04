import assert from 'node:assert/strict';
import test from 'node:test';
import { getModelCatalog, requestModelPlan } from './client.ts';
import { maxModelProtocolBytes } from './protocol.ts';

const requestId = 'receipt-1';
const input = '把门涂成黄色';
const rawOutput = '\t  {\n  "message": null, "color":"#cb9129", "action": "paint-door"\n}\n';
const success = {
  ok: true,
  requestId,
  route: { kind: 'codex', provider: 'openai', model: 'fixture', threadId: 'thread-1', turnId: 'turn-1' },
  result: { kind: 'command', command: { type: 'paint-door', color: '#cb9129' } },
};
const structureOption = { accepts: 'structure-v1' } as const;
const structure = {
  plan: {
    planId: 'lintel',
    bounds: { min: [-4, 0, 0], max: [4, 6, 2] },
    modules: [{ moduleId: 'lintel', bounds: { min: [-4, 0, 0], max: [4, 6, 2] }, dependsOn: [] }],
  },
  modules: [{
    moduleId: 'lintel', revision: 1,
    description: { kind: 'grid-box-v1', materialId: 'stone', cutout: { min: [-2, 0, 0], max: [2, 4, 2] } },
  }],
};
const structureRaw = '\t' + JSON.stringify({ action: 'structure', color: null, message: null, structure }, null, 2) + '\n';
const structureSuccess = { ...success, result: { kind: 'structure', ...structure }, rawOutput: structureRaw };

test('model catalog preserves an unavailable default separately from actually selectable models', async t => {
  const catalog = { ok: true, defaultModel: 'fixture-default', models: [
    { model: 'fixture-alternate', label: '可选模型', supportsImages: false },
  ] };
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/api/model-plan/status?models=1');
    return Response.json(catalog);
  });
  assert.deepEqual(await getModelCatalog(), catalog);
  fetch.mock.mockImplementation(async () => Response.json({ ...catalog, models: [...catalog.models, ...catalog.models] }));
  assert.equal((await getModelCatalog()).ok, false);
});

test('explicit model selection cannot accept a different actual route or a model ID with extra URL syntax', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.deepEqual(JSON.parse(String(options.body)), { requestId, input, model: 'fixture-selected' });
    return Response.json({ ...success, rawOutput });
  });
  const mismatch = await requestModelPlan(requestId, input, { model: 'fixture-selected' });
  assert.ok(!mismatch.ok && mismatch.code === 'MODEL_PLAN_ROUTE_UNVERIFIED');
  const invalid = await requestModelPlan(requestId, input, { model: 'fixture/selected' });
  assert.ok(!invalid.ok && invalid.code === 'MODEL_PLAN_INVALID_REQUEST');
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => Response.json({ ...success, route: { ...success.route, model: 'fixture-selected' }, rawOutput }));
  assert.equal((await requestModelPlan(requestId, input, { model: 'fixture-selected' })).ok, true);
});

test('edit client verifies the returned references and the exact same-turn edit against its caller snapshot', async t => {
  const edit = { operation: 'delete', objectRef: 'object-1' };
  const proposed = { ...success, result: { kind: 'edit', edit } };
  const editContext = { objects: [{ ref: 'object-1', label: '石门' }, { ref: 'object-2', label: '石墙' }], anchors: [] };
  const rawOutput = JSON.stringify({ action: 'edit', color: null, message: null, structure: null, edit });
  const options = { accepts: 'structure-edit-v1', editContext } as const;
  const transport = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init.body)), { requestId, input, ...options });
    return Response.json({ ...proposed, rawOutput });
  });
  assert.deepEqual(await requestModelPlan(requestId, input, options), { ...proposed, rawOutput });
  for (const result of [
    { ...proposed, result: { kind: 'edit', edit: { ...edit, objectRef: 'object-2' } }, rawOutput },
    { ...proposed, result: { kind: 'edit', edit: { ...edit, objectRef: 'unlisted' } }, rawOutput },
    proposed,
  ]) {
    transport.mock.mockImplementation(async () => Response.json(result));
    assert.equal((await requestModelPlan(requestId, input, options)).ok, false);
  }
  transport.mock.mockImplementation(async () => Response.json({ ...proposed, rawOutput }));
  assert.equal((await requestModelPlan(requestId, input)).ok, false);
  assert.equal((await requestModelPlan(requestId, input, { accepts: 'structure-edit-v1' })).ok, false);
});

test('edit negotiation remains a strict superset of construction and legacy results', async t => {
  const format = { action: 'structure', color: null, message: null, structure, edit: null };
  const structureWire = { ...structureSuccess, rawOutput: JSON.stringify(format) };
  const built = { ...success, rawOutput: JSON.stringify({ action: 'paint-door', color: '#cb9129', message: null, structure: null, edit: null }) };
  const fetchStub = t.mock.method(globalThis, 'fetch', async () => Response.json(structureWire));
  const options = { accepts: 'structure-edit-v1' } as const;
  assert.deepEqual(await requestModelPlan(requestId, input, options), structureWire);
  fetchStub.mock.mockImplementation(async () => Response.json(built));
  assert.deepEqual(await requestModelPlan(requestId, input, options), built);
});

test('client query negotiation requires the same request ID and matching read-only raw answer', async t => {
  const text = '把庭院的墙按距离排序';
  const options = { query: 'only' } as const;
  const result = { kind: 'query', query: { filters: { role: 'wall', area: 'courtyard' }, order: 'distance' } };
  const query = { filters: { name: null, role: 'wall', area: 'courtyard', source: null }, order: 'distance', limit: null };
  const output = (query: unknown) => JSON.stringify({ action: 'query', message: null, query });
  const proposed = { ...success, result };
  const transport = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init.body)), { requestId, input: text, query: 'only' });
    return Response.json({ ...proposed, rawOutput: output(query) });
  });
  assert.deepEqual(await requestModelPlan(requestId, text, options), { ...proposed, rawOutput: output(query) });
  for (const response of [proposed, { ...proposed, requestId: 'older-request', rawOutput: output(query) },
    { ...proposed, rawOutput: output({ ...query, order: 'id' }) }, { ...success, rawOutput },
    { ...proposed, rawOutput: output({ ...query, originMeters: [0, 0, 0] }) }]) {
    transport.mock.mockImplementation(async () => Response.json(response));
    assert.equal((await requestModelPlan(requestId, text, options)).ok, false);
  }
  const count = transport.mock.callCount();
  const combined = await requestModelPlan(requestId, text, { ...options, imageInput: { mode: 'analyze', references: [] } });
  assert.equal(transport.mock.callCount(), count);
  assert.ok(!combined.ok && combined.code === 'MODEL_PLAN_INVALID_REQUEST');
});

test('BL-10 browser requires the exact same ordered proposal in the verified assistant text', async t => {
  const text = '把柱身改成青铜，粗糙度设为0.4，地面用石灰石';
  const surface = { pairs: [
    { targetRef: 's1', targetLabel: '柱身', presetRef: 'p1', presetLabel: '青铜' },
    { targetRef: 's2', targetLabel: '地面', presetRef: 'p2', presetLabel: '石灰石' },
  ] };
  const proposed = { edits: surface.pairs.map(({ targetRef, presetRef }) => ({ targetRef, presetRef })) };
  const result = { kind: 'surface', surface: proposed };
  const raw = (value: unknown) => '\t' + JSON.stringify({ action: 'surface', color: null, message: null, surface: value }, null, 2) + '\n';
  const response = { ...success, result, rawOutput: raw(proposed) };
  const transport = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init.body)), { requestId, input: text, surface });
    return Response.json(response);
  });
  assert.deepEqual(await requestModelPlan(requestId, text, { surface }), response);
  for (const invalid of [
    { ...response, rawOutput: undefined }, { ...response, requestId: 'previous-id' },
    { ...response, rawOutput: raw({ edits: proposed.edits.toReversed() }) },
    { ...response, rawOutput: raw({ edits: [proposed.edits[0], { ...proposed.edits[1], worldId: 'world-1' }] }) },
    { ...response, result: { kind: 'command', command: { type: 'build' } } },
  ]) {
    transport.mock.mockImplementation(async () => Response.json(invalid));
    assert.equal((await requestModelPlan(requestId, text, { surface })).ok, false);
  }
  const calls = transport.mock.callCount();
  for (const options of [{ surface, water: { sources: [] } }, { surface, query: 'only' } as const, { surface, teleport: { targets: [] } }]) {
    const refused = await requestModelPlan(requestId, text, options);
    assert.ok(!refused.ok && refused.code === 'MODEL_PLAN_SURFACE_NOT_AUTHORIZED');
  }
  assert.equal(transport.mock.callCount(), calls);
});

test('BL-10 ordinary material text without host bindings sends only an empty shortlist', async t => {
  const text = '把柱身改成没有登记的材质';
  const message = '请选择可用材质。';
  const result = { kind: 'clarification', message };
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init.body)), { requestId, input: text, surface: { pairs: [] } });
    return Response.json({ ...success, result, rawOutput: JSON.stringify({ action: 'clarify', color: null, message, surface: null }) });
  });
  const clarified = await requestModelPlan(requestId, text);
  assert.ok(clarified.ok && clarified.result.kind === 'clarification');
});

test('an already cancelled planner call returns its original ID without sending an HTTP request', async t => {
  const fetchStub = t.mock.method(globalThis, 'fetch', async () => Response.json(success));
  const cancel = new AbortController();
  cancel.abort();
  assert.deepEqual(await requestModelPlan(requestId, input, { signal: cancel.signal }), {
    ok: false, requestId, code: 'MODEL_PLAN_CANCELLED', message: '已取消本次模型规划。',
  });
  assert.equal(fetchStub.mock.callCount(), 0);
});

test('caller cancellation aborts HTTP and a late response cannot supply an executable proposal', async t => {
  const cancel = new AbortController();
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.equal(options.signal?.aborted, false);
    assert.deepEqual(JSON.parse(String(options.body)), { requestId, input, accepts: 'structure-v1' });
    cancel.abort();
    assert.equal(options.signal?.aborted, true);
    return Response.json(structureSuccess);
  });
  assert.deepEqual(await requestModelPlan(requestId, input, { accepts: 'structure-v1', signal: cancel.signal }), {
    ok: false, requestId, code: 'MODEL_PLAN_CANCELLED', message: '已取消本次模型规划。',
  });
});

test('fixture wire retains raw output without normalizing whitespace and still accepts legacy responses', async t => {
  const fetchStub = t.mock.method(globalThis, 'fetch', async () => Response.json({ ...success, rawOutput }));
  assert.deepEqual(await requestModelPlan(requestId, input), { ...success, rawOutput });
  fetchStub.mock.mockImplementation(async () => Response.json(success));
  const legacy = await requestModelPlan(requestId, input);
  assert.deepEqual(legacy, success);
  assert.equal(Object.hasOwn(legacy, 'rawOutput'), false);
});

test('fixture wire keeps Unicode and preserves different display and raw clarification whitespace', async t => {
  const rawOutput = '{"action":"clarify","color":null,"message":"  你指哪扇门？  "}\r\n';
  const expected = { ...success, result: { kind: 'clarification', message: '你指哪扇门？' }, rawOutput };
  t.mock.method(globalThis, 'fetch', async () => Response.json(expected));
  assert.deepEqual(await requestModelPlan(requestId, input), expected);
});

test('fixture wire rejects supplied provenance that is malformed, mismatched or beyond the protocol ceiling', async t => {
  const fetchStub = t.mock.method(globalThis, 'fetch', async () => Response.json(success));
  const cases = [
    null,
    48,
    '',
    'not planner JSON',
    '{"action":"undo","color":null,"message":null}',
    '{"action":"paint-door","color":"#995d39","message":null}',
    '{"action":"paint-door","color":"#cb9129","message":null,"source":"unknown"}',
    ' '.repeat(maxModelProtocolBytes) + rawOutput,
  ];
  for (const rawOutput of cases) {
    fetchStub.mock.mockImplementation(async () => Response.json({ ...success, rawOutput }));
    const receipt = await requestModelPlan(requestId, input);
    assert.equal(receipt.ok, false);
    assert.equal(Object.hasOwn(receipt, 'rawOutput'), false);
  }
});

test('fixture wire surfaces a failure without its injected raw text and discards unassociated or unknown routes', async t => {
  const fetchStub = t.mock.method(globalThis, 'fetch', async () => Response.json({
    ok: false, requestId, code: 'MODEL_PLAN_ROUTE_UNVERIFIED', message: '路由无效', rawOutput,
  }, { status: 502 }));
  assert.deepEqual(await requestModelPlan(requestId, input), {
    ok: false, requestId, code: 'MODEL_PLAN_ROUTE_UNVERIFIED', message: '路由无效',
  });
  for (const fields of [{ requestId: 'elsewhere' }, { route: { ...success.route, provider: 'unknown' } }]) {
    fetchStub.mock.mockImplementation(async () => Response.json({ ...success, rawOutput, ...fields }));
    const receipt = await requestModelPlan(requestId, input);
    assert.equal(receipt.ok, false);
    assert.equal(Object.hasOwn(receipt, 'rawOutput'), false);
  }
});

test('structure is accepted only when the game opts in, with the unchanged same-turn text', async t => {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    bodies.push(JSON.parse(String(options.body)));
    return Response.json(structureSuccess);
  });
  assert.deepEqual(await requestModelPlan(requestId, '造一座石拱', structureOption), structureSuccess);
  assert.equal((await requestModelPlan(requestId, '造一座石拱')).ok, false);
  assert.deepEqual(bodies, [
    { requestId, input: '造一座石拱', accepts: 'structure-v1' },
    { requestId, input: '造一座石拱' },
  ]);
});

test('structure requires matching raw output, legal bounds, and the configured material', async t => {
  const fetchStub = t.mock.method(globalThis, 'fetch', async () => Response.json(structureSuccess));
  const movedBounds = { min: [-3, 0, 0], max: [4, 6, 2] };
  const otherMaterial = {
    ...structure, modules: [{ ...structure.modules[0], description: { kind: 'grid-box-v1', materialId: 'foreign' } }],
  };
  const extraModuleField = { ...structure, modules: [{ ...structure.modules[0], worldRevision: 5 }] };
  const revisedDetail = { ...structure, modules: [{ ...structure.modules[0], revision: 2 }] };
  for (const reply of [
    { ...structureSuccess, rawOutput: undefined },
    { ...structureSuccess, rawOutput },
    { ...structureSuccess, rawOutput: '界'.repeat(22_000) + structureRaw },
    { ...structureSuccess, result: { ...structureSuccess.result, plan: { ...structure.plan, bounds: movedBounds } } },
    { ...structureSuccess, result: { kind: 'structure', ...revisedDetail } },
    { ...structureSuccess, result: { kind: 'structure', ...otherMaterial },
      rawOutput: JSON.stringify({ action: 'structure', color: null, message: null, structure: otherMaterial }) },
    { ...structureSuccess, result: { kind: 'structure', ...extraModuleField } },
  ]) {
    fetchStub.mock.mockImplementation(async () => Response.json(reply));
    const result = await requestModelPlan(requestId, '造一座石拱', structureOption);
    assert.equal(result.ok, false);
    assert.equal(Object.hasOwn(result, 'rawOutput'), false);
  }
});

test('opted-in client retains the existing command and clarification when structure is null', async t => {
  const command = { ...success, rawOutput: '{"action":"paint-door","color":"#cb9129","message":null,"structure":null}' };
  const clarification = {
    ...success, result: { kind: 'clarification', message: '哪座？' },
    rawOutput: '{"action":"clarify","color":null,"message":"哪座？","structure":null}',
  };
  const fetchStub = t.mock.method(globalThis, 'fetch', async () => Response.json(command));
  assert.deepEqual(await requestModelPlan(requestId, input, structureOption), command);
  fetchStub.mock.mockImplementation(async () => Response.json(clarification));
  assert.deepEqual(await requestModelPlan(requestId, '那座', structureOption), clarification);
});

test('client aborts an oversized HTTP reply before parsing it', async t => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(new Uint8Array(maxModelProtocolBytes)); },
    cancel() { cancelled = true; },
  });
  t.mock.method(globalThis, 'fetch', async () => new Response(stream));
  assert.equal((await requestModelPlan(requestId, '造一座石拱', structureOption)).ok, false);
  assert.equal(cancelled, true);
});
