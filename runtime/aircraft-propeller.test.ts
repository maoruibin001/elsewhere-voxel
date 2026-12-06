import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { expandStructureTemplate } from '../src/command/planner/structure-templates.ts';
import { propellerQuaternion, splitAircraftPropeller } from './aircraft-propeller.ts';
import type { StoredStructure, StoredStructureFill } from '../src/contracts/services/world.ts';

describe('aircraft-propeller', () => {
  it('splits aircraft-v1 propeller ops from airframe and computes valid hub and rotation', () => {
    const expanded = expandStructureTemplate({ template: 'aircraft-v1' });
    assert.ok(expanded);

    const ops: StoredStructureFill[] = expanded.plan.modules.map((mod) => {
      const detail = expanded.modules.find(item => item.moduleId === mod.moduleId);
      return { type: 'fillBox', aabb: mod.bounds, materialId: String(detail?.description.materialId ?? 'metal') };
    });
    const stored: StoredStructure = {
      id: 'structure-1',
      houseUndoDepth: 0,
      name: '小飞机',
      mobility: 'flying',
      ops,
      pose: { pivotCells: [0, 26, 0], yawQuarter: 0 },
    };

    const split = splitAircraftPropeller(stored);
    assert.ok(split);
    assert.ok(split.propeller.length > 0);
    assert.ok(split.airframe.length > 0);
    assert.equal(split.airframe.length + split.propeller.length, ops.length);
    assert.deepEqual(split.axis, [0, 0, 1]);

    const q0 = propellerQuaternion(split.axis, 0);
    const q1 = propellerQuaternion(split.axis, 5);
    assert.deepEqual(q0, [0, 0, 0, 1]);
    assert.notEqual(q1[2], 0);
    const norm = Math.hypot(q1[0], q1[1], q1[2], q1[3]);
    assert.ok(Math.abs(norm - 1) < 1e-5);
  });

  it('returns undefined for non-flying or non-aircraft structures', () => {
    const nonFlying: StoredStructure = {
      id: 'structure-2',
      houseUndoDepth: 0,
      mobility: 'static',
      ops: [{ type: 'fillBox', aabb: { min: [0, 0, 0], max: [4, 4, 4] }, materialId: 'metal' }],
    };
    assert.equal(splitAircraftPropeller(nonFlying), undefined);

    const wrongPlan: StoredStructure = {
      id: 'structure-3',
      houseUndoDepth: 0,
      mobility: 'flying',
      ops: [{ type: 'fillBox', aabb: { min: [0, 0, 0], max: [4, 4, 4] }, materialId: 'wood' }],
    };
    assert.equal(splitAircraftPropeller(wrongPlan), undefined);
  });
});
