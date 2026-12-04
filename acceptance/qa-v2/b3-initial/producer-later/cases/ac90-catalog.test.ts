/**
 * Elsewhere v2 B3 — 全量 90 项规格（排除 AI-02）独立用例完整性校验
 *
 * 校验内容：
 * 1. 总数严格等于 90，无重复 ID，明确排除 AC-AI-02。
 * 2. 13 组数量严格匹配 B1/B2 清单（PL 3, AI 5, BL 11, QS 7, TX 5, PH 5, BE 5, FX 6, DY 5, RL 4, CA 6, RC 12, WB 16）。
 * 3. 每项均具备独立正常入口（normalEntry）、预期输出路径（expectedOutputPath）、
 *    实际输出路径（actualOutputPath）、固定源码 U 引用与至少一条负例约束。
 * 4. 所有标为 EXECUTABLE_TS / EXECUTABLE_BROWSER_REUSE 的条目，其 executableCaseFile 在磁盘上真实存在。
 * 5. 严禁将缺资产（BL-07 / WB-07）或部署边界（WB-09）混标为 PASS。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { AC90_REGISTRY } from '../catalog/ac90-registry.ts';

const H_ROOT = resolve(import.meta.dirname, '../../..');

const EXPECTED_GROUP_COUNTS: Readonly<Record<string, number>> = {
  PL: 3,
  AI: 5,
  BL: 11,
  QS: 7,
  TX: 5,
  PH: 5,
  BE: 5,
  FX: 6,
  DY: 5,
  RL: 4,
  CA: 6,
  RC: 12,
  WB: 16,
};

test('AC90-COMPLETENESS: 90 项规格无重无漏、排除 AI-02 且 13 组计数严格对齐 B2', () => {
  assert.equal(AC90_REGISTRY.length, 90, `期望 90 项规格，实际 ${AC90_REGISTRY.length}`);

  const ids = new Set(AC90_REGISTRY.map(item => item.id));
  assert.equal(ids.size, 90, '存在重复的 AC ID');
  assert.equal(ids.has('AC-AI-02'), false, 'AC-AI-02 在执行方案 v2 范围外，不得纳入 90 项');

  const actualGroupCounts: Record<string, number> = {};
  for (const item of AC90_REGISTRY) {
    actualGroupCounts[item.group] = (actualGroupCounts[item.group] ?? 0) + 1;
  }
  assert.deepEqual(actualGroupCounts, EXPECTED_GROUP_COUNTS, '13 组数量必须与 B2 清单完全一致');
});

test('AC90-FIELDS-AND-PATHS: 每项均有独立正常入口、预期/实际输出路径、U 源码锚点与负例', () => {
  const expectedPaths = new Set<string>();
  const actualPaths = new Set<string>();

  for (const item of AC90_REGISTRY) {
    assert.ok(item.normalEntry.trim().length > 5, `${item.id} 缺少正常入口描述`);
    assert.ok(item.expectedOutputPath.startsWith('.runtime-cache/expert-v2-gemini-b3/reports/expected/'), `${item.id} 预期输出路径越界`);
    assert.ok(item.actualOutputPath.startsWith('.runtime-cache/expert-v2-gemini-b3/reports/actual/'), `${item.id} 实际输出路径越界`);
    assert.equal(expectedPaths.has(item.expectedOutputPath), false, `${item.id} 预期输出路径重复`);
    assert.equal(actualPaths.has(item.actualOutputPath), false, `${item.id} 实际输出路径重复`);
    expectedPaths.add(item.expectedOutputPath);
    actualPaths.add(item.actualOutputPath);
    assert.ok(item.uSourceRef.startsWith('U '), `${item.id} 必须指向固定源码 U`);
    assert.ok(item.negativeCases.length >= 1, `${item.id} 至少需有一条负例断言`);
  }
});

test('AC90-EXECUTABLE-FILES-EXIST: 已标记可执行的用例文件在磁盘上真实存在，缺资产/部署边界保持独立状态', () => {
  const executable = AC90_REGISTRY.filter(
    item => item.readiness === 'EXECUTABLE_TS' || item.readiness === 'EXECUTABLE_BROWSER_REUSE',
  );
  assert.ok(executable.length >= 12, `已写可执行条目数应 >= 12，当前 ${executable.length}`);

  for (const item of executable) {
    assert.ok(item.executableCaseFile, `${item.id} 标记可执行但未提供 executableCaseFile`);
    const abs = resolve(H_ROOT, item.executableCaseFile!);
    assert.equal(existsSync(abs), true, `${item.id} 指向的可执行文件不存在：${abs}`);
  }

  const byId = new Map(AC90_REGISTRY.map(item => [item.id, item]));
  assert.equal(byId.get('AC-BL-07')?.expectedStatusOnV16, 'BLOCKED_MISSING_ASSET');
  assert.equal(byId.get('AC-WB-07')?.expectedStatusOnV16, 'BLOCKED_MISSING_ASSET');
  assert.equal(byId.get('AC-WB-09')?.expectedStatusOnV16, 'BLOCKED_DEPLOY_BOUNDARY');
  assert.equal(byId.get('AC-RC-02')?.expectedStatusOnV16, 'FAIL');
  assert.equal(byId.get('AC-FX-05')?.expectedStatusOnV16, 'FAIL');
  assert.equal(byId.get('AC-FX-02')?.expectedStatusOnV16, 'FAIL');
  assert.equal(byId.get('AC-TX-03')?.expectedStatusOnV16, 'FAIL');
  assert.equal(byId.get('AC-BE-05')?.expectedStatusOnV16, 'FAIL');
  assert.equal(byId.get('AC-WB-08')?.expectedStatusOnV16, 'FAIL');
});
