import assert from 'node:assert/strict';
import test from 'node:test';
import type { LegacyModelResult, ModelPlanResponse, ModelResult, ModelStructureResult } from './planner.ts';

function describe(result: ModelResult): string {
  switch (result.kind) {
    case 'command': return result.command.type;
    case 'clarification': return result.message;
    case 'structure': return [result.plan.planId, ...result.modules.map(module => module.moduleId)].join('/');
    case 'edit': return `${result.edit.operation}/${result.edit.objectRef}`;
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
