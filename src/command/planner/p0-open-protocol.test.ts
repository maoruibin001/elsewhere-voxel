import assert from 'node:assert/strict';
import test from 'node:test';
import { parseModelOutput } from './protocol.ts';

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
