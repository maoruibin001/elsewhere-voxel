import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleDef } from '../../../contracts/kernel.ts';
import { LggCompiler } from '../../../contracts/services/content.ts';
import { HelpService } from '../../../contracts/services/help.ts';
import { RuleKinds, RuleService } from '../../../contracts/services/rules.ts';
import { bootstrap } from '../../../kernel/index.ts';
import { module } from '../index.ts';
import { createHelpCatalog } from './catalog.ts';

test('help aliases and ranked candidate retrieval keep a stable source and a versioned detail', () => {
  const help = createHelpCatalog({ structure: true, entityQuery: true, ruleKinds: ['periodic-trigger'] });
  const structured = help.search('查一下部件结构与相似设计');
  assert.equal(structured.status, 'ok');
  assert.deepEqual(structured.topics.map(topic => topic.id), ['grid-structure']);
  assert.equal(structured.cases.length, 3);
  assert.ok(structured.cases.every(entry => entry.reviewStatus === 'candidate' && !('design' in entry)));
  const results = help.search('看看有廊柱的雨棚');
  assert.equal(results.cases[0]?.id, 'twin-pier-canopy');
  const result = help.openCase('twin-pier-canopy');
  assert.ok(result.status === 'ok');
  assert.equal(result.indexRevision, structured.indexRevision);
  assert.deepEqual(result.entry.source, results.cases[0]?.source);
  assert.equal(result.entry.source.path, 'src/command/planner/help/examples.ts');
  assert.ok(result.entry.design.some(line => line.includes('0.25 米')));
  assert.deepEqual(help.search(' ＬＧＧ＿ＭＯＤＵＬＥ ').topics.map(topic => topic.id), ['grid-structure']);
  assert.equal(help.search('距离排序').topics[0]?.source.revision, 'entity-query@1');
  assert.equal(help.search('周期规则').topics[0]?.source.revision, 'rule-kinds@1');
  assert.equal(help.search('规则').topics[0]?.id, 'rule-periodic-trigger');
  assert.equal(help.search('传送规则').status, 'unknown-topic');
  assert.equal(help.search('螺旋星云绘画').status, 'unknown-topic');
  assert.equal(help.openCase('../twin-pier-canopy').status, 'unknown-case');
});

test('offered topics exclude disabled legacy tools and no roster leaves no usable examples', () => {
  const help = createHelpCatalog({ structure: false, entityQuery: false, ruleKinds: [] });
  assert.deepEqual(help.search('').topics, []);
  assert.equal(help.search('部件结构和相似设计').status, 'unknown-topic');
  assert.equal(help.openCase('twin-pier-canopy').status, 'unknown-case');
  for (const request of ['lgg_card', 'ｌｇｇ＿ｄｒａｆｔ', '怎么用 lgg-run 查门洞？']) {
    const result = help.search(request);
    assert.equal(result.status, 'disabled-tool');
    assert.deepEqual(result.topics, []);
    assert.deepEqual(result.cases, []);
  }
  assert.equal(help.search('墙'.repeat(181)).status, 'invalid');
  assert.equal(help.search('网格\u0000盒').status, 'invalid');
});

test('the planner module follows installed services and registry entries without invoking a compiler or rule write', async () => {
  const compiler: ModuleDef = { id: 'qs07-test-lgg', provides: [LggCompiler], install(ctx) {
    ctx.provide(LggCompiler, { compile() { throw Error('Help must not invoke the compiler'); } });
  } };
  const kind: ModuleDef = { id: 'qs07-test-rule-kind', install(ctx) {
    ctx.extend(RuleKinds, 'sample-clock', { compile() { throw Error('Help must not compile a rule'); } });
  } };
  const rules: ModuleDef = { id: 'qs07-test-rules', provides: [RuleService], install(ctx) {
    ctx.provide(RuleService, { configure() { throw Error('Help must not register a rule'); }, takeRequest: () => false,
      snapshot() { throw Error('Help reads the tool roster without reading world state'); } });
  } };
  const partial = await bootstrap([module, kind]);
  const enabled = await bootstrap([module, kind, compiler, rules]);
  try {
    assert.equal(partial.read(HelpService).search('sample-clock').status, 'unknown-topic');
    assert.equal(enabled.read(HelpService).search('sample-clock').topics[0]?.id, 'rule-sample-clock');
    assert.equal(enabled.read(HelpService).openCase('twin-pier-canopy').status, 'ok');
    assert.equal(enabled.read(HelpService).search('距离排序').status, 'unknown-topic');
    assert.notEqual(partial.read(HelpService).search('').indexRevision, enabled.read(HelpService).search('').indexRevision);
  } finally {
    partial.dispose();
    enabled.dispose();
  }
});
