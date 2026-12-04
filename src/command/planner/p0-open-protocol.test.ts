import assert from 'node:assert/strict';
import test from 'node:test';
import { isModelOutputFor, parseModelOutput, readModelResult } from './protocol.ts';

test('parseModelOutput accepts multi-material static pony, pushable bench, walkable stone gate, and behavior clarification', () => {
  const ponyJson = JSON.stringify({
    action: 'structure',
    color: null,
    message: null,
    structure: {
      plan: {
        planId: 'pony-01',
        title: '棕色小马',
        mobility: 'static',
        bounds: { min: [-2, 0, -4], max: [2, 8, 4] },
        modules: [
          { moduleId: 'legs', bounds: { min: [-2, 0, -3], max: [2, 3, 3] }, dependsOn: [] },
          { moduleId: 'body', bounds: { min: [-2, 3, -3], max: [2, 6, 3] }, dependsOn: ['legs'] },
          { moduleId: 'head', bounds: { min: [-1, 5, -4], max: [1, 8, -1] }, dependsOn: ['body'] },
        ],
      },
      modules: [
        { moduleId: 'legs', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
        { moduleId: 'body', revision: 1, description: { kind: 'grid-box-v1', materialId: 'clay' } },
        { moduleId: 'head', revision: 1, description: { kind: 'grid-box-v1', materialId: 'terracotta' } },
      ],
    },
  });
  const parsedPony = parseModelOutput(ponyJson, true);
  assert.equal(parsedPony?.kind, 'structure');
  if (parsedPony?.kind === 'structure') {
    assert.equal(parsedPony.plan.title, '棕色小马');
    assert.equal(parsedPony.plan.mobility, 'static');
    assert.equal(parsedPony.modules.length, 3);
  }

  const benchJson = JSON.stringify({
    action: 'structure',
    color: null,
    message: null,
    structure: {
      plan: {
        planId: 'bench-01',
        title: '木长椅',
        mobility: 'pushable',
        massKg: 26,
        bounds: { min: [-4, 0, -2], max: [4, 4, 2] },
        modules: [
          { moduleId: 'frame', bounds: { min: [-4, 0, -2], max: [4, 2, 2] }, dependsOn: [] },
          { moduleId: 'back', bounds: { min: [-4, 2, 1], max: [4, 4, 2] }, dependsOn: ['frame'] },
        ],
      },
      modules: [
        { moduleId: 'frame', revision: 1, description: { kind: 'grid-box-v1', materialId: 'metal' } },
        { moduleId: 'back', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
      ],
    },
  });
  const parsedBench = parseModelOutput(benchJson, true);
  assert.equal(parsedBench?.kind, 'structure');
  if (parsedBench?.kind === 'structure') {
    assert.equal(parsedBench.plan.mobility, 'pushable');
    assert.equal(parsedBench.plan.massKg, 26);
  }

  const clarifyJson = JSON.stringify({
    action: 'clarify',
    color: null,
    structure: null,
    message: '当前版本暂不支持生物自主奔跑或进食 AI 行为；需要我先为你生成一匹静态可触碰的小马吗？',
  });
  const parsedClarify = parseModelOutput(clarifyJson, true);
  assert.deepEqual(parsedClarify, {
    kind: 'clarification',
    message: '当前版本暂不支持生物自主奔跑或进食 AI 行为；需要我先为你生成一匹静态可触碰的小马吗？',
  });
});

test('a model-selected pony template expands to deterministic collision geometry in both sizes', () => {
  for (const [size, meters] of [
    ['small', [0.75, 1.5, 2]],
    ['standard', [1.25, 2.25, 2.75]],
  ] as const) {
    const raw = JSON.stringify({ action: 'structure', color: null, message: null,
      structure: { template: 'pony-v1', size, coat: 'chestnut' }, edit: null });
    const candidate = parseModelOutput(raw, {});
    assert.ok(candidate?.kind === 'structure');
    const { plan, modules } = candidate;
    assert.equal(plan.mobility, 'static');
    assert.deepEqual(plan.bounds.max.map((max, axis) => (max - plan.bounds.min[axis]!) * .25), meters);
    assert.equal(plan.modules.filter(part => part.bounds.min[1] === 0).length, 4);
    assert.equal(modules.length, 12);
    assert.notEqual(modules.find(part => part.moduleId === 'mane')?.description.materialId,
      modules.find(part => part.moduleId === 'torso')?.description.materialId);
    assert.deepEqual(readModelResult(candidate, {}), candidate);
    assert.equal(isModelOutputFor(raw, candidate, {}), true);
    assert.equal(isModelOutputFor(raw.replace('chestnut', 'light'), candidate, {}), false);
  }
});

test('pony-v2 template expands to natural sculpted geometry with grounded dark hooves and optional motion', () => {
  for (const [size, meters] of [
    ['small', [0.75, 1.75, 2]],
    ['standard', [0.75, 2, 2.5]],
  ] as const) {
    for (const motion of [undefined, 'static', 'walk', 'trot'] as const) {
      const structure = motion === undefined
        ? { template: 'pony-v2', size, coat: 'chestnut' }
        : { template: 'pony-v2', size, coat: 'chestnut', motion };
      const raw = JSON.stringify({ action: 'structure', color: null, message: null, structure, edit: null });
      const candidate = parseModelOutput(raw, {});
      assert.ok(candidate?.kind === 'structure');
      const { plan, modules } = candidate;
      assert.equal(plan.planId, 'pony-v2');
      assert.equal(plan.mobility, 'static');
      assert.deepEqual(plan.bounds.max.map((max, axis) => (max - plan.bounds.min[axis]!) * 0.25), meters);
      assert.equal(plan.modules.filter(part => part.bounds.min[1] === 0).length, 4);
      assert.equal(modules.length, 21);
      assert.equal(modules.find(part => part.moduleId === 'front-left-hoof')?.description.materialId, 'slate');
      assert.notEqual(modules.find(part => part.moduleId === 'mane-upper')?.description.materialId,
        modules.find(part => part.moduleId === 'barrel')?.description.materialId);
      assert.notEqual(modules.find(part => part.moduleId === 'muzzle')?.description.materialId,
        modules.find(part => part.moduleId === 'barrel')?.description.materialId);
      if (motion === 'walk' || motion === 'trot') {
        assert.equal(plan.motionIntent?.kind, 'ground-gait');
        assert.equal(plan.motionIntent.gaitStyle, motion);
      } else {
        assert.equal(plan.motionIntent, undefined);
      }
      assert.deepEqual(readModelResult(candidate, {}), candidate);
      assert.equal(isModelOutputFor(raw, candidate, {}), true);
    }
  }
});

test('the template requires an authorized creation response and exact bounded choices', () => {
  const input = { action: 'structure', color: null, message: null };
  const selection = { template: 'pony-v1', size: 'standard', coat: 'chestnut' };
  const proposal = (structure: unknown) => JSON.stringify({ ...input, structure });
  assert.ok(parseModelOutput(proposal(selection), true));
  for (const structure of [
    { ...selection, template: 'horse-v0' },
    { ...selection, size: 'huge' },
    { ...selection, coat: 'blue' },
    { ...selection, coordinates: [0, 0, 0] },
    { template: 'pony-v1', coat: 'chestnut' },
  ]) assert.equal(parseModelOutput(proposal(structure), true), undefined);
  assert.equal(parseModelOutput(proposal(selection), false), undefined);
  assert.equal(parseModelOutput(proposal(selection), true, 'author'), undefined);
});

test('only an explicit model-selected aircraft template creates a flying plan', () => {
  const response = { action: 'structure', color: null, message: null };
  const raw = JSON.stringify({ ...response, structure: { template: 'aircraft-v1' } });
  const result = parseModelOutput(raw, true);
  assert.ok(result?.kind === 'structure');
  assert.equal(result.plan.mobility, 'flying');
  assert.ok(result.modules.some(module => module.moduleId === 'propeller'));
  assert.equal(parseModelOutput(JSON.stringify({ ...response, structure: { plan: result.plan, modules: result.modules } }), true), undefined);
  assert.equal(parseModelOutput(raw, true, 'author'), undefined);
  assert.equal(parseModelOutput(JSON.stringify({ ...response, structure: { template: 'aircraft-v1', altitude: 1000 } }), true), undefined);
});

test('parseModelOutput accepts blue-stone and blue-glass per part while preserving glass and rejecting arbitrary tint fields', () => {
  const archPayload = {
    action: 'structure',
    color: null,
    message: null,
    structure: {
      plan: {
        planId: 'blue-arch-01',
        title: '蓝色拱门',
        mobility: 'static',
        massKg: null,
        bounds: { min: [-5, 0, -1], max: [5, 12, 1] },
        modules: [
          { moduleId: 'left-pillar', bounds: { min: [-5, 0, -1], max: [-3, 10, 1] }, dependsOn: [] },
          { moduleId: 'right-pillar', bounds: { min: [3, 0, -1], max: [5, 10, 1] }, dependsOn: [] },
          { moduleId: 'lintel', bounds: { min: [-5, 10, -1], max: [5, 12, 1] }, dependsOn: ['left-pillar', 'right-pillar'] },
        ],
      },
      modules: [
        { moduleId: 'left-pillar', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-stone' } },
        { moduleId: 'right-pillar', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
        { moduleId: 'lintel', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-glass' } },
      ],
    },
  };
  const raw = JSON.stringify(archPayload);
  const parsed = parseModelOutput(raw, true);
  assert.ok(parsed?.kind === 'structure');
  assert.equal(parsed.modules[0]?.description.materialId, 'blue-stone');
  assert.equal(parsed.modules[1]?.description.materialId, 'stone');
  assert.equal(parsed.modules[2]?.description.materialId, 'blue-glass');
  assert.deepEqual(readModelResult(parsed, true), parsed);
  assert.equal(isModelOutputFor(raw, parsed, true), true);

  // Unknown material or unvalidated tint field must still fail closed.
  const badColor = structuredClone(archPayload);
  badColor.structure.modules[0]!.description.materialId = 'blue';
  assert.equal(parseModelOutput(JSON.stringify(badColor), true), undefined);
  const withTint = structuredClone(archPayload);
  (withTint.structure.modules[0]!.description as Record<string, unknown>).tint = [0.1, 0.3, 0.8];
  assert.equal(parseModelOutput(JSON.stringify(withTint), true), undefined);
});
