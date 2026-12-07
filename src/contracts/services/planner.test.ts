import assert from 'node:assert/strict';
import test from 'node:test';
import type { LegacyModelResult, ModelFireWeatherResult, ModelPlanOptions, ModelPlanResponse, ModelResult,
  ModelStructureResult, ModelSurfaceAuthorization, ModelSurfaceResult } from './planner.ts';

function describe(result: ModelResult): string {
  switch (result.kind) {
    case 'command': return result.command.type;
    case 'clarification': return result.message;
    case 'structure': return [result.plan.planId, ...result.modules.map(module => module.moduleId)].join('/');
    case 'edit': return `${result.edit.operation}/${result.edit.objectRef}`;
    case 'image-analysis': return result.message;
    case 'query': return result.query.filters?.name ?? 'entity query';
    case 'water': return result.water.kind === 'place-here' ? result.water.kind : `${result.water.kind}/${result.water.sourceRef}`;
    case 'teleport': return result.teleport.targetRef;
    case 'surface': return result.surface.edits.map(({ targetRef, presetRef }) => `${targetRef}/${presetRef}`).join(',');
    case 'fire-weather':
      return result.fireWeather.kind === 'ignite-here'
        ? `ignite/${result.fireWeather.targetRef}`
        : `weather/${result.fireWeather.rain ?? '-'}/${result.fireWeather.windToward ?? '-'}`;
    case 'world-batch':
      return `world-batch/${result.operations.map(op => op.op).join(',')}`;
  }
}

test('legacy command and clarification still narrow to their existing payloads', () => {
  const command: LegacyModelResult = { kind: 'command', command: { type: 'add-floor' } };
  const clarification: LegacyModelResult = { kind: 'clarification', message: 'How high?' };
  assert.equal(describe(command), 'add-floor');
  assert.equal(describe(clarification), 'How high?');
});

test('an edit narrows to an operation carrying a host-issued reference', () => {
  assert.equal(describe({ kind: 'edit', edit: { operation: 'delete', objectRef: 'object-1' } }), 'delete/object-1');
});

test('image analysis has a separate read-only result and accepts an immutable attachment snapshot', () => {
  const options: ModelPlanOptions = { imageInput: { mode: 'analyze', references: [new Blob()] } };
  assert.equal(options.imageInput?.mode, 'analyze');
  assert.equal(options.imageInput?.references.length, 1);
  const analysis: ModelResult = { kind: 'image-analysis', message: 'An open frame is visible.' };
  assert.equal(describe(analysis), 'An open frame is visible.');
  assert.deepEqual(Object.keys(analysis), ['kind', 'message']);
});

test('entity query proposes semantic filters without supplying a location or authority', () => {
  const options: ModelPlanOptions = { query: 'only' };
  assert.equal(options.query, 'only');
  const result: ModelResult = { kind: 'query', query: { filters: { name: '庭院墙', role: 'wall' }, order: 'distance' } };
  assert.equal(describe(result), '庭院墙');
  assert.deepEqual(Object.keys(result.query), ['filters', 'order']);
});

test('water proposals use request-local references and permit new sources with an empty roster', () => {
  const empty: ModelPlanOptions = { water: { sources: [] } };
  const existing: ModelPlanOptions = { query: 'allow', water: { sources: [{ ref: 'w1', label: '庭院水源' }] } };
  assert.deepEqual(empty.water?.sources, []);
  const sourceRef = existing.water?.sources[0]?.ref;
  assert.ok(sourceRef);
  assert.equal(describe({ kind: 'water', water: { kind: 'place-here', depthMeters: 0.5 } }), 'place-here');
  assert.equal(describe({ kind: 'water', water: { kind: 'update', sourceRef, moveHere: true, inletMetersPerSecond: 1.2 } }), 'update/w1');
  assert.equal(describe({ kind: 'water', water: { kind: 'remove', sourceRef } }), 'remove/w1');
});

test('a teleport result carries only the host-issued reference and uses the existing clarification kind', () => {
  const options: ModelPlanOptions = { teleport: { targets: [{ ref: 't1', label: '庭院喷泉' }], allowAirborne: true }, query: 'allow' };
  const targetRef = options.teleport?.targets[0]?.ref;
  assert.ok(targetRef);
  const proposal: ModelResult = { kind: 'teleport', teleport: { targetRef } };
  assert.equal(describe(proposal), 't1');
  assert.deepEqual(Object.keys(proposal.teleport), ['targetRef']);
  assert.equal(describe({ kind: 'clarification', message: '请明确传送目标。' }), '请明确传送目标。');
});

test('a surface proposal carries ordered temporary pairs and keeps authorized values out of the model result', () => {
  const authorization: ModelSurfaceAuthorization = { edits: [
    { targetText: '柱身', presetText: '青铜', values: { roughness: 0.3 } },
    { targetText: '地面', presetText: '石灰石' },
  ] };
  const options = { surface: { pairs: [
    { targetRef: 's1', targetLabel: '柱身', presetRef: 'p1', presetLabel: '青铜' },
    { targetRef: 's2', targetLabel: '地面', presetRef: 'p2', presetLabel: '石灰石' },
  ] } } satisfies ModelPlanOptions;
  const proposal: ModelSurfaceResult = { kind: 'surface', surface: { edits: options.surface.pairs.map(
    ({ targetRef, presetRef }) => ({ targetRef, presetRef }),
  ) } };
  assert.deepEqual(options.surface.pairs.map(({ targetLabel }) => targetLabel), authorization.edits.map(({ targetText }) => targetText));
  assert.equal(describe(proposal), 's1/p1,s2/p2');
  assert.ok(proposal.surface.edits.every(edit => Object.keys(edit).length === 2));
  const clarificationOnly: ModelPlanOptions = { surface: { pairs: [] } };
  assert.deepEqual(clarificationOnly.surface?.pairs, []);
  assert.equal(describe({ kind: 'clarification', message: '请指明要更改材质的表面。' }), '请指明要更改材质的表面。');
});

test('a fire-weather proposal carries only f1 ignition or finite weather directions', () => {
  const ignite: ModelFireWeatherResult = { kind: 'fire-weather', fireWeather: { kind: 'ignite-here', targetRef: 'f1' } };
  const weather: ModelFireWeatherResult = { kind: 'fire-weather', fireWeather: { kind: 'weather', rain: 'start', windToward: 'east' } };
  assert.equal(describe(ignite), 'ignite/f1');
  assert.equal(describe(weather), 'weather/start/east');
});

test('a successful structure exposes its plan and modules as a separate result kind', () => {
  const bounds = { min: [0, 0, 0], max: [4, 2, 1] } as const;
  const structure: ModelStructureResult = {
    kind: 'structure',
    plan: { planId: 'frame', bounds, modules: [{ moduleId: 'wall', bounds, dependsOn: [] }] },
    modules: [{ moduleId: 'wall', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } }],
  };
  const response: ModelPlanResponse = {
    ok: true, requestId: 'test',
    route: { kind: 'codex', provider: 'openai', model: 'test', threadId: 'thread', turnId: 'turn' },
    result: structure,
  };
  assert.equal(describe(response.result), 'frame/wall');
  assert.equal(Object.hasOwn(response.result, 'command'), false);
});
