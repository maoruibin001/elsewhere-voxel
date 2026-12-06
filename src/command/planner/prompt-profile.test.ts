import assert from 'node:assert/strict';
import test from 'node:test';
import { openCreationMaterials } from './protocol.ts';
import { buildSlimStructureInstructions, classifyPlannerPromptIntent } from './prompt-profile.ts';

test('classifyPlannerPromptIntent routes creature, simple prop, walkable structure, edit, and freeform accurately', () => {
  assert.equal(classifyPlannerPromptIntent('生成一个会走的小马'), 'template-creature');
  assert.equal(classifyPlannerPromptIntent('生成一个飞机'), 'template-creature');
  assert.equal(classifyPlannerPromptIntent('造一个可推木箱'), 'simple-prop');
  assert.equal(classifyPlannerPromptIntent('造一个蓝色石拱门'), 'walkable-structure');
  assert.equal(classifyPlannerPromptIntent('把木箱向左移动2米', true), 'edit-existing');
  assert.equal(classifyPlannerPromptIntent('建一个纪念碑雕塑'), 'freeform');
});

test('buildSlimStructureInstructions stays coarse-outline-first, intent-slimmed, and preserves single-source materials', () => {
  const baseCmd = ['build = default house'];
  const full = buildSlimStructureInstructions({ input: '建一个纪念碑雕塑', commandInstructions: baseCmd }).join('\n');
  const prop = buildSlimStructureInstructions({ input: '造一个木箱', commandInstructions: baseCmd }).join('\n');
  const creature = buildSlimStructureInstructions({ input: '生成一个小马', commandInstructions: baseCmd }).join('\n');
  const edit = buildSlimStructureInstructions({ input: '删除木箱', hasEditContext: true, commandInstructions: baseCmd }).join('\n');

  assert.ok(prop.length < full.length, 'simple-prop prompt must be slimmer than full freeform prompt');
  assert.ok(creature.length < full.length, 'template-creature prompt must be slimmer than full freeform prompt');
  assert.ok(edit.length < full.length, 'edit-existing prompt must be slimmer than full freeform prompt');

  for (const text of [full, prop, creature, edit]) {
    assert.ok(text.includes('Small-outline-first'), 'must enforce coarse-outline-first');
    assert.ok(text.includes('One cell is 0.25 m'), 'must preserve grid cell scale contract');
    for (const mat of openCreationMaterials) {
      assert.ok(text.includes(mat), `must include single-source material ${mat}`);
    }
  }
});
