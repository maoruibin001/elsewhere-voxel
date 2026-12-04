/**
 * BE-05 高风险规格差异可执行用例（B4 续轮独立抽查项）
 *
 * 原版固定源码 U:
 *   kernel/src/ue-behavior.mjs:2–32,439–443,484–503, LC/LCBehavior.cpp:962–995
 *   - QuickJS 脚本契约：单批 ≤ 32、代码 ≤ 8,192 B、输出 ≤ 16,384 B、memory ≤ 4,096 B
 *   - 单条坏脚本（死循环/抛错）只标该条 fault、停止该物体驱动，同批合法规则继续运行；替换合法脚本可恢复
 *
 * 当前 V16 实现差异（B4 续轮已核）:
 *   - src/behavior/internal/runtime.ts:58–65,329–337 为声明式微型指令解释器（默认 64 ops/tick），
 *     能做到同场一好一坏故障隔离，但不支持原版 JS/QuickJS 脚本语法与预算契约。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBehaviorRuntime } from '../../../src/behavior/internal/runtime.ts';

test('BE-05-FAULT-ISOLATION: 同场一好一坏规则隔离——坏规则标 fault 且速度归零，好规则继续驱动，替换后恢复', () => {
  const rt = createBehaviorRuntime();
  rt.service.setActorPose('good-box', [0, 0, 0]);
  rt.service.setActorPose('bad-box', [5, 0, 0], [3, 0, 0]);

  assert.equal(
    rt.service.upsertBehavior({
      id: 'rule-good',
      kind: 'script-rule',
      entityId: 'good-box',
      source: 'velocity_m_s 2 0 0',
    }).ok,
    true,
  );
  assert.equal(
    rt.service.upsertBehavior({
      id: 'rule-bad',
      kind: 'script-rule',
      entityId: 'bad-box',
      source: 'loop 999999; velocity_m_s 1 0 0',
      maxOpsPerTick: 64,
    }).ok,
    true,
  );

  for (let tick = 1; tick <= 10; tick++) rt.step(tick);

  const states = new Map(rt.service.listBehaviors().map(b => [b.id, b]));
  assert.equal(states.get('rule-bad')?.status, 'faulted', '超预算坏规则必须标 faulted');
  assert.equal(states.get('rule-good')?.status, 'running', '同场好规则不得受坏规则连累');
  assert.deepEqual(rt.service.readActorPose('bad-box')?.velocityMetersPerSecond, [0, 0, 0], '故障规则必须撤除驱动速度');
  assert.ok((rt.service.readActorPose('good-box')?.positionMeters[0] ?? 0) > 0.2, '好规则必须持续驱动位移');

  // 替换为合法脚本后恢复运行
  rt.service.upsertBehavior({
    id: 'rule-bad',
    kind: 'script-rule',
    entityId: 'bad-box',
    source: 'velocity_m_s 1 0 0',
  });
  for (let tick = 11; tick <= 20; tick++) rt.step(tick);
  const recovered = rt.service.listBehaviors().find(b => b.id === 'rule-bad');
  assert.equal(recovered?.status, 'running', '替换为合法脚本后必须恢复运行');
});

test('BE-05-QUICKJS-CONTRACT [EXPECTED_FAIL_ON_V16]: 原版 U 支持 JS/QuickJS 脚本契约，V16 声明式解释器拒绝标准 JS', () => {
  const rt = createBehaviorRuntime();
  rt.service.setActorPose('js-actor', [0, 0, 0]);
  rt.service.upsertBehavior({
    id: 'rule-js',
    kind: 'script-rule',
    entityId: 'js-actor',
    source: 'function step(ctx) { return { offset: [Math.sin(ctx.t), 0, 0] }; }',
  });
  rt.step(1);
  const state = rt.service.listBehaviors().find(b => b.id === 'rule-js');
  assert.equal(
    state?.status,
    'running',
    `V16 差异：声明式 script-rule 拒绝原版 U JS 脚本契约（status=${state?.status}, error=${state?.lastError}）`,
  );
});
