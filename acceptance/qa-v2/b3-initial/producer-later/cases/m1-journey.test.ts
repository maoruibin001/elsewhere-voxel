/**
 * M1（J1–J12）可执行 TypeScript 用例集
 *
 * 1. 复用已跑通的本地键鼠基线路线：
 *    H/acceptance/baseline/2026-12-05-d852568-continuation/m1-browser-visible-chat-locator/normal-m1.mjs
 *    校验其基线产物（journey.json / exit-code.txt / 8 张截图 / 修订序列 0->1->2->3->4 / 同原件 ID）。
 * 2. 对当前 V16 产品在 M1 本地快道中已确认存在的差异（J8 可推木箱、J10「把门框改成蓝色」措辞）
 *    执行真实断言——当前 V16 确实不识别，因此用例必须真实 FAIL。
 * 3. 明确保留真实模型分支（J2/J8/J10 真实模型路径）与未完成项（J11 完整视角/输入捕获、J12 全段重放）
 *    的独立阻塞状态，绝不伪造通过或悄悄删减。
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { normalizeLocalText, parsePrairiePhrase } from '../../../src/command/local/internal/parser.ts';
import { formatBlockedNote, PINNED_V16_SHA } from '../harness/status.ts';
import { buildM1LocalInvocation, PROVEN_M1_BASELINE_DIR, PROVEN_M1_SCRIPT } from '../runners/run-m1-local.ts';

interface JourneyStep {
  readonly step: string;
  readonly revision: number;
  readonly floor: number;
  readonly house?: { readonly id: string; readonly floors: number; readonly doorColor?: string };
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
}

interface JourneyArtifact {
  readonly scope: string;
  readonly audioRoute: string | null;
  readonly browser: string;
  readonly steps: readonly JourneyStep[];
  readonly pageErrors: readonly string[];
  readonly requestedOrigins: readonly string[];
  readonly failure?: string;
}

test('M1-LOCAL-REUSE: 已跑通的本地键鼠路线 normal-m1.mjs 与基线产物完整可复用（J1/J2-local/J3/J4/J5/J6/J7/J9/J10）', () => {
  assert.equal(existsSync(PROVEN_M1_SCRIPT), true, 'normal-m1.mjs 基线脚本必须存在');
  const scriptText = readFileSync(PROVEN_M1_SCRIPT, 'utf8');
  assert.match(scriptText, /EW_PROBE_PORT:\s*'0'/, '基线脚本必须绑定隔离随机端口 0，严禁碰 29354');
  assert.match(scriptText, /selectCommandLane\(page,\s*'local'\)/, '本地文字路线必须显式切至 local 快道');

  const invocation = buildM1LocalInvocation({ stageDir: '/tmp/v16-stage-placeholder' });
  assert.equal(invocation.candidateSha, PINNED_V16_SHA);
  assert.equal(invocation.touches29354, false);
  assert.equal(invocation.usesRealModel, false);
  assert.ok(invocation.args.includes('--text-build'));

  const exitCode = readFileSync(join(PROVEN_M1_BASELINE_DIR, 'exit-code.txt'), 'utf8').trim();
  assert.equal(exitCode, '0', '已跑通 M1 基线退出码应为 0');

  const journey = JSON.parse(readFileSync(join(PROVEN_M1_BASELINE_DIR, 'journey.json'), 'utf8')) as JourneyArtifact;
  assert.equal(journey.audioRoute, null, '文字路线不应依赖音频设备');
  assert.equal(journey.failure, undefined, '基线旅程不应有未捕获失败');
  assert.deepEqual(journey.pageErrors, [], '页面零 console/pageerror');
  assert.equal(journey.requestedOrigins.length, 1, '不得向外部域名发起网络请求');

  const expectedRevisions = [0, 1, 1, 2, 2, 2, 3, 3, 4];
  assert.deepEqual(journey.steps.map(s => s.revision), expectedRevisions, 'M1 修订序列应严格按 0→1→1→2→2→2→3→3→4 推进');

  const built = journey.steps[1]!;
  const upstairs = journey.steps[4]!;
  const blockedUndo = journey.steps[5]!;
  const undone = journey.steps[6]!;
  const reopened = journey.steps[7]!;
  const painted = journey.steps[8]!;

  assert.equal(built.house?.id, 'house-1');
  assert.equal(built.house?.floors, 1);
  assert.equal(upstairs.floor, 2, 'J5 必须真正沿楼梯登上二层');
  assert.ok(upstairs.player.y > 2.6, 'J5 二层脚底高度应 > 2.6m');
  assert.equal(blockedUndo.revision, 2, 'J6 人在二层时撤销必须被拒且版本不变');
  assert.equal(undone.house?.id, built.house?.id);
  assert.equal(undone.house?.floors, 1, 'J7 回到安全地面后撤销应恢复为 1 层');
  assert.equal(reopened.house?.id, built.house?.id, 'J9 重开同一用户目录后应保留原小屋 ID');
  assert.equal(painted.house?.id, built.house?.id, 'J10 改色必须作用在同一原件 ID');
  assert.equal(painted.house?.doorColor, '#315ebf', 'J10 门框应变为蓝色 #315ebf');

  const requiredShots = [
    '01-open-prairie.jpg', '02-built-house.jpg', '03-entered-house.jpg', '04-added-floor.jpg',
    '05-upstairs.jpg', '06-undo-floor.jpg', '07-reopened.jpg', '08-painted-same-house.jpg',
  ];
  for (const shot of requiredShots) {
    assert.equal(existsSync(join(PROVEN_M1_BASELINE_DIR, shot)), true, `缺少基线截图 ${shot}`);
  }
});

test('M1-J10-LOCAL-GAP [EXPECTED_FAIL_ON_V16]: 计划原句「把门框改成蓝色」在 V16 本地快道当前被拒（仅认「把门刷成蓝色」）', () => {
  // 正向对照：旧提示语可通过
  const workaround = parsePrairiePhrase(normalizeLocalText('把门刷成蓝色'));
  assert.deepEqual(workaround, { type: 'paint-door', color: '#315ebf' });

  // 按 C1 J10 计划原句断言：当前 V16 parser.ts 仅匹配 `门`，不匹配 `门框`，此处必须真实失败暴露差异
  const specPhrase = parsePrairiePhrase(normalizeLocalText('把门框改成蓝色'));
  assert.deepEqual(
    specPhrase,
    { type: 'paint-door', color: '#315ebf' },
    'V16 差异：本地快道解析器拒绝 J10 计划原句「把门框改成蓝色」（返回 null）',
  );
});

test('M1-J8-LOCAL-GAP [EXPECTED_FAIL_ON_V16]: 计划原句「放个可推的箱子」在 V16 本地快道当前无法识别', () => {
  const crateCmd = parsePrairiePhrase(normalizeLocalText('放个可推的箱子'));
  assert.notEqual(
    crateCmd,
    null,
    'V16 差异：本地快道解析器不支持 J8 计划原句「放个可推的箱子」（返回 null，需真实模型分支或补本地支持）',
  );
});

test.skip(
  `M1-REAL-MODEL-BRANCH ${formatBlockedNote('BLOCKED_NO_REAL_MODEL', '保留 M1 真实模型分支（默认路线 J2/J8/J10 实模规划与未配置显式反馈；B3 禁止调用真实模型，待 K1/C2 实模预算另跑）')}`,
  () => {},
);

test.skip(
  `M1-UNFINISHED-J11-J12 ${formatBlockedNote('BLOCKED_NEEDS_BROWSER_E2E', '保留 M1 未完成项（J11 F6 全景朝向/40m/s 平移/24–108° FOV/全输入捕获边界；J12 整段世界编辑导出与跨机逐 tick 重放）')}`,
  () => {},
);
