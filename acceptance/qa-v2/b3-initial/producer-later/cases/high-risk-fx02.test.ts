/**
 * FX-02 高风险规格差异可执行用例
 *
 * 原版固定源码 U:
 *   LC/LCPrairieField.cpp:48–120,159–201,231–267,273–315,378–419
 *   - 水场以米为单位：半径 1–100 m、深度 0.05–15 m、传播速度 0.05–50 m/s
 *   - 缺地面、错 kind、未知 ID、越界参数拒绝
 *   - 高障碍保干，打通低路径后水漫入，删除源与撤销可复原
 *
 * 当前 V16 实现差异（B4 续轮已核）:
 *   - src/command/planner/water-candidate.ts:30–48 仅接受 depthMeters ∈ [0.05, 2]、
 *     inletMetersPerSecond ∈ [0.1, 3]，且白名单不含 radiusMeters（传半径直接拒绝）
 *   因此 3 m / 15 m 深度与显式 radiusMeters 边界用例在 V16 上必须真实 FAIL！
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readModelWaterIntent } from '../../../src/command/planner/water-candidate.ts';
import type { ModelWaterContext } from '../../../src/contracts/services/planner.ts';
import { createWaterField } from '../../../src/sim/internal/water-field.ts';

const emptyWaterCtx: ModelWaterContext = { sources: [] };
const existingWaterCtx: ModelWaterContext = { sources: [{ ref: 'w1', label: '低地水潭' }] };

test('FX-02-SIM-BARRIER-AND-FLOW: 水场低地漫入、高障碍保干、打通低路径后湿润、移除/抽干生效', () => {
  // 5x1 地形：x=0 为水源，x=2 为高障碍墙（barrier=1），x=4 为目标低地
  const floor = new Int32Array([0, 0, 0, 0, 0]);
  const barriers = new Uint8Array([0, 0, 1, 0, 0]);
  const field = createWaterField({ width: 5, height: 1, floor, barriers, unitsPerEdge: 16 });

  assert.equal(field.enqueue({ kind: 'add', x: 0, z: 0, units: 100 }), true);
  for (let tick = 1; tick <= 20; tick++) field.step(tick);

  assert.ok(field.depthAt(1, 0) > 0, '水源邻格应被润湿');
  assert.equal(field.depthAt(3, 0), 0, '障碍另一侧必须保持干燥');
  assert.equal(field.depthAt(4, 0), 0, '障碍另一侧远处必须保持干燥');

  // 打通障碍
  assert.equal(field.enqueue({ kind: 'barrier', x: 2, z: 0, closed: false }), true);
  for (let tick = 21; tick <= 50; tick++) field.step(tick);
  assert.ok(field.depthAt(3, 0) > 0, '打通低路径后水应漫过原障碍格');
  assert.ok(field.depthAt(4, 0) > 0, '打通低路径后水应漫入目标低地');

  // 负例：非法坐标越界与非连续 tick 拒绝
  assert.throws(() => field.enqueue({ kind: 'add', x: 99, z: 0, units: 10 }), RangeError);
  assert.throws(() => field.step(999), RangeError);
});

test('FX-02-REJECT-INVALID-INTENTS: 错 kind、未知 sourceRef、深度 < 0.05 m 或 > 15 m 均拒绝', () => {
  assert.equal(readModelWaterIntent({ kind: 'invalid' }, emptyWaterCtx), undefined);
  assert.equal(readModelWaterIntent({ kind: 'remove', sourceRef: 'w99' }, existingWaterCtx), undefined);
  assert.equal(readModelWaterIntent({ kind: 'place-here', depthMeters: 0.01 }, emptyWaterCtx), undefined);
  assert.equal(readModelWaterIntent({ kind: 'place-here', depthMeters: 15.1 }, emptyWaterCtx), undefined);
  // 合法交集区间（0.05..2 m）可接受
  const ok = readModelWaterIntent({ kind: 'place-here', depthMeters: 1.5, inletMetersPerSecond: 1.2 }, emptyWaterCtx);
  assert.deepEqual(ok, { kind: 'place-here', depthMeters: 1.5, inletMetersPerSecond: 1.2 });
});

test('FX-02-DEPTH-3M-AND-15M [EXPECTED_FAIL_ON_V16]: 原版 U 支持水深 0.05–15 m（3 m 与 15 m 须接受），V16 仅限 2 m', () => {
  const depth3m = readModelWaterIntent({ kind: 'place-here', depthMeters: 3.0 }, emptyWaterCtx);
  assert.notEqual(
    depth3m,
    undefined,
    'V16 差异：readModelWaterIntent 拒绝 3.0 m 水深（当前上限硬编码为 2 m，原版 U 规格允许 0.05–15 m）',
  );

  const depth15m = readModelWaterIntent({ kind: 'place-here', depthMeters: 15.0 }, emptyWaterCtx);
  assert.notEqual(
    depth15m,
    undefined,
    'V16 差异：readModelWaterIntent 拒绝 15.0 m 水深（原版 U 规格上限为 15 m）',
  );
});

test('FX-02-RADIUS-1-TO-100M [EXPECTED_FAIL_ON_V16]: 原版 U 支持显式水场半径 1–100 m，V16 白名单缺失 radiusMeters', () => {
  const withRadius = readModelWaterIntent(
    { kind: 'place-here', depthMeters: 1.0, radiusMeters: 25 } as unknown,
    emptyWaterCtx,
  );
  assert.notEqual(
    withRadius,
    undefined,
    'V16 差异：readModelWaterIntent 拒绝显式 radiusMeters=25（原版 U 规格支持 1–100 m 半径）',
  );
});
