import assert from 'node:assert/strict';
import test from 'node:test';
import { isModelOutputFor, parseModelOutput, readModelResult } from './protocol.ts';
import type { ModelEditContext } from '../../contracts/services/planner.ts';

test('parseModelOutput and readModelResult validate composable world-batch payloads for both edit and empty-scene structure modes', () => {
  const editContext: ModelEditContext = {
    objects: [{ ref: 'object-1', label: '飞机' }, { ref: 'object-2', label: '小马' }],
    anchors: [{ ref: 'front-ground', label: '玩家前方的地面' }],
  };

  // 1. Aircraft landing via edit patch-world
  const landRaw = JSON.stringify({
    action: 'edit',
    color: null,
    message: null,
    structure: null,
    edit: {
      operation: 'patch-world',
      operations: [{
        op: 'patch',
        objectRef: 'object-1',
        mobility: 'static',
        motion: 'static',
        snapToGround: true,
        altitudeMeters: null,
        quarterTurns: null,
        destination: null,
        scaleFactor: null,
        recolor: null,
        rename: null,
      }],
    },
  });
  const landParsed = parseModelOutput(landRaw, { editContext });
  assert.ok(landParsed && landParsed.kind === 'world-batch');
  assert.equal(landParsed.operations.length, 1);
  assert.equal(landParsed.operations[0]!.op, 'patch');
  assert.equal(isModelOutputFor(landRaw, landParsed, { editContext }), true);
  assert.deepEqual(readModelResult(landParsed, { editContext }), landParsed);

  // 2. Empty-scene spawn($cliff) + water($cliff, top) + environment(dusk, rain) via structure batch
  const waterfallRaw = JSON.stringify({
    action: 'structure',
    color: null,
    message: null,
    structure: {
      batch: true,
      operations: [
        {
          op: 'spawn',
          bindRef: '$cliff',
          structure: {
            plan: {
              planId: 'stone-cliff',
              title: '石壁',
              mobility: 'static',
              massKg: null,
              placement: { forwardMeters: 6, rightMeters: 0 },
              bounds: { min: [-4, 0, -2], max: [4, 10, 2] },
              modules: [{ moduleId: 'cliff-body', bounds: { min: [-4, 0, -2], max: [4, 10, 2] }, dependsOn: [] }],
            },
            modules: [{
              moduleId: 'cliff-body',
              revision: 1,
              description: { kind: 'grid-box-v1', materialId: 'stone' },
            }],
          },
        },
        {
          op: 'water',
          mode: 'place',
          targetRef: '$cliff',
          placement: 'top',
          depthMeters: 0.45,
          inletMetersPerSecond: 1.5,
        },
        {
          op: 'environment',
          preset: 'dusk',
          rain: 'start',
          windToward: null,
        },
      ],
    },
  });
  const wfParsed = parseModelOutput(waterfallRaw, true);
  assert.ok(wfParsed && wfParsed.kind === 'world-batch');
  assert.equal(wfParsed.operations.length, 3);
  assert.equal(wfParsed.operations[0]!.op, 'spawn');
  assert.equal(wfParsed.operations[1]!.op, 'water');
  assert.equal(wfParsed.operations[2]!.op, 'environment');
  assert.equal(isModelOutputFor(waterfallRaw, wfParsed, true), true);
  assert.deepEqual(readModelResult(wfParsed, true), wfParsed);

  // 3. Reject unknown targetRef or invalid material
  const badRefRaw = JSON.stringify({
    action: 'edit',
    color: null,
    message: null,
    structure: null,
    edit: {
      operation: 'patch-world',
      operations: [{
        op: 'patch',
        objectRef: 'object-99',
        mobility: 'static',
        motion: null,
        snapToGround: true,
        altitudeMeters: null,
        quarterTurns: null,
        destination: null,
        scaleFactor: null,
        recolor: null,
        rename: null,
      }],
    },
  });
  assert.equal(parseModelOutput(badRefRaw, { editContext }), undefined);
});
