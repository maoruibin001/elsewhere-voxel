import assert from 'node:assert/strict';
import test from 'node:test';
import type { LggModule, LggPlan } from '../../contracts/command.ts';
import { openCreationMaterials } from './protocol.ts';
import { createStructureStreamParser } from './structure-stream.ts';

const allowedMaterials = new Set<string>(openCreationMaterials);

const cratePayload = {
  action: 'structure',
  color: null,
  message: null,
  structure: {
    plan: {
      planId: 'wooden-crate',
      title: '小木箱',
      mobility: 'pushable',
      massKg: 24,
      bounds: { min: [-2, 0, -2], max: [2, 4, 2] },
      modules: [
        { moduleId: 'base', bounds: { min: [-2, 0, -2], max: [2, 2, 2] }, dependsOn: [] },
        { moduleId: 'walls', bounds: { min: [-2, 2, -2], max: [2, 3, 2] }, dependsOn: ['base'] },
        { moduleId: 'lid', bounds: { min: [-2, 3, -2], max: [2, 4, 2] }, dependsOn: ['walls'] },
      ],
    },
    modules: [
      { moduleId: 'base', revision: 1, description: { kind: 'grid-box-v1', materialId: 'wood' } },
      {
        moduleId: 'walls', revision: 1, description: {
          kind: 'grid-box-v1', materialId: 'wood', cutout: { min: [-1, 2, -1], max: [1, 3, 1] },
        },
      },
      { moduleId: 'lid', revision: 1, description: { kind: 'grid-box-v1', materialId: 'bronze' } },
    ],
  },
};

test('streams coarse plan then each validated module linearly across 1-char deltas with zero duplicates', () => {
  const json = '  ' + JSON.stringify(cratePayload);
  const events: string[] = [];
  let coarse: LggPlan | undefined;
  const modules: LggModule[] = [];
  const parser = createStructureStreamParser({
    allowTemplatePreview: true,
    allowedMaterials,
    onCoarsePlan(plan) {
      coarse = plan;
      events.push(`coarse:${plan.planId}`);
    },
    onModuleReady(mod) {
      modules.push(mod);
      events.push(`module:${mod.moduleId}`);
    },
  });
  for (let i = 0; i < json.length; i++) parser.push(json[i]!);
  assert.equal(parser.aborted, false);
  assert.equal(coarse?.planId, 'wooden-crate');
  assert.equal(modules.length, 3);
  assert.deepEqual(events, ['coarse:wooden-crate', 'module:base', 'module:walls', 'module:lid']);
});

test('does not mistake inner plan.modules for detailed modules and emits two same-delta modules once each', () => {
  const json = JSON.stringify(cratePayload);
  const innerPlanModules = json.indexOf('"modules":[{') + '"modules":['.length;
  const outerDetailedModules = json.lastIndexOf('"modules":[{') + '"modules":['.length;
  const beforeLid = json.lastIndexOf('{"moduleId":"lid"');
  assert.ok(innerPlanModules < outerDetailedModules && outerDetailedModules < beforeLid);
  const events: string[] = [];
  const parser = createStructureStreamParser({
    allowTemplatePreview: true,
    allowedMaterials,
    onCoarsePlan(plan) { events.push(`coarse:${plan.planId}`); },
    onModuleReady(mod) { events.push(`module:${mod.moduleId}`); },
  });
  // Splitting inside plan.modules must not prematurely emit coarse or detailed modules.
  parser.push(json.slice(0, innerPlanModules));
  assert.deepEqual(events, []);
  // Once root.structure.plan closes, coarse plan emits exactly once.
  parser.push(json.slice(innerPlanModules, outerDetailedModules));
  assert.deepEqual(events, ['coarse:wooden-crate']);
  // Both 'base' and 'walls' arrive in a single delta chunk; each emits once with zero double-counting.
  parser.push(json.slice(outerDetailedModules, beforeLid));
  assert.deepEqual(events, ['coarse:wooden-crate', 'module:base', 'module:walls']);
  parser.push(json.slice(beforeLid));
  assert.deepEqual(events, ['coarse:wooden-crate', 'module:base', 'module:walls', 'module:lid']);
});

test('ignores decoy nested modules in clarify messages and rejects invalid materials, cutouts, and duplicate modules', () => {
  const clarifyDecoy = JSON.stringify({
    action: 'clarify',
    color: null,
    message: '需要确认 "plan":{"planId":"x"} 和 "modules":[{"moduleId":"base"}]',
    structure: null,
  });
  const decoyEvents: string[] = [];
  const decoyParser = createStructureStreamParser({
    allowTemplatePreview: true,
    allowedMaterials,
    onCoarsePlan() { decoyEvents.push('coarse'); },
    onModuleReady() { decoyEvents.push('module'); },
  });
  decoyParser.push(clarifyDecoy);
  assert.equal(decoyParser.aborted, true);
  assert.deepEqual(decoyEvents, []);

  // Invalid material in second module: first valid module may stream, second fails closed and stops further emits.
  const badMaterialPayload = structuredClone(cratePayload);
  badMaterialPayload.structure.modules[1]!.description.materialId = 'unsupported-material';
  const badEvents: string[] = [];
  const badParser = createStructureStreamParser({
    allowTemplatePreview: true,
    allowedMaterials,
    onCoarsePlan(plan) { badEvents.push(`coarse:${plan.planId}`); },
    onModuleReady(mod) { badEvents.push(`module:${mod.moduleId}`); },
  });
  badParser.push(JSON.stringify(badMaterialPayload));
  assert.equal(badParser.aborted, true);
  assert.deepEqual(badEvents, ['coarse:wooden-crate', 'module:base']);

  // Duplicate moduleId fails closed.
  const dupPayload = structuredClone(cratePayload);
  dupPayload.structure.modules[1]!.moduleId = 'base';
  const dupEvents: string[] = [];
  const dupParser = createStructureStreamParser({
    allowTemplatePreview: true,
    allowedMaterials,
    onCoarsePlan(plan) { dupEvents.push(`coarse:${plan.planId}`); },
    onModuleReady(mod) { dupEvents.push(`module:${mod.moduleId}`); },
  });
  dupParser.push(JSON.stringify(dupPayload));
  assert.equal(dupParser.aborted, true);
  assert.deepEqual(dupEvents, ['coarse:wooden-crate', 'module:base']);

  // Cutout removing entire module fails closed.
  const fullCutPayload = structuredClone(cratePayload);
  fullCutPayload.structure.modules[1]!.description = {
    kind: 'grid-box-v1',
    materialId: 'wood',
    cutout: { min: [-2, 2, -2], max: [2, 3, 2] },
  };
  const cutEvents: string[] = [];
  const cutParser = createStructureStreamParser({
    allowTemplatePreview: true,
    allowedMaterials,
    onCoarsePlan(plan) { cutEvents.push(`coarse:${plan.planId}`); },
    onModuleReady(mod) { cutEvents.push(`module:${mod.moduleId}`); },
  });
  cutParser.push(JSON.stringify(fullCutPayload));
  assert.equal(cutParser.aborted, true);
  assert.deepEqual(cutEvents, ['coarse:wooden-crate', 'module:base']);

  // Freeform mobility: 'flying' is never streamed as coarse or modules.
  const flyingPayload = structuredClone(cratePayload);
  (flyingPayload.structure.plan as { mobility: string }).mobility = 'flying';
  const flyingEvents: string[] = [];
  const flyingParser = createStructureStreamParser({
    allowTemplatePreview: true,
    allowedMaterials,
    onCoarsePlan() { flyingEvents.push('coarse'); },
    onModuleReady() { flyingEvents.push('module'); },
  });
  flyingParser.push(JSON.stringify(flyingPayload));
  assert.equal(flyingParser.aborted, true);
  assert.deepEqual(flyingEvents, []);
});

test('expands compact aircraft and pony templates into both coarse plan and validated modules', () => {
  for (const [structure, expectedId] of [
    [{ template: 'aircraft-v1' }, 'aircraft-v1'],
    [{ template: 'pony-v1', size: 'small', coat: 'chestnut' }, 'pony-v1'],
  ] as const) {
    let coarse: LggPlan | undefined;
    const mods: LggModule[] = [];
    const parser = createStructureStreamParser({
      allowTemplatePreview: true,
      allowedMaterials,
      onCoarsePlan(plan) { coarse = plan; },
      onModuleReady(mod) { mods.push(mod); },
    });
    parser.push(JSON.stringify({ action: 'structure', color: null, message: null, structure, water: null }));
    assert.equal(parser.aborted, false);
    assert.equal(coarse?.planId, expectedId);
    assert.equal(mods.length, coarse?.modules.length);
  }
});
