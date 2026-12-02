import assert from 'node:assert/strict';
import test from 'node:test';
import type { LegacyModelResult, ModelPlanOptions, ModelPlanResponse, ModelResult, ModelStructureResult } from './planner.ts';

function describe(result: ModelResult): string {
  switch (result.kind) {
    case 'command': return result.command.type;
    case 'clarification': return result.message;
    case 'structure': return [result.plan.planId, ...result.modules.map(module => module.moduleId)].join('/');
    case 'edit': return `${result.edit.operation}/${result.edit.objectRef}`;
    case 'image-analysis': return result.message;
    case 'query': return result.query.filters?.name ?? 'entity query';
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
