/**
 * B4 续轮高风险与独立阻塞状态可执行用例（WB-08 / BL-07 / WB-07 / WB-09）
 *
 * - WB-08: B4 确认确定差异——原版 U 申请 20 fps / VP8 / 8,000,000 bps 真 Canvas 录屏；
 *          V16 game.mjs 申请 30 fps 且优先 VP9，web-sandbox.ts 含 30 fps 合成回退。
 *          因此原版 20 fps / VP8 优先规格断言在 V16 上必须真实 FAIL。
 * - BL-07 / WB-07: 独立状态 BLOCKED_MISSING_ASSET（固定资产库 gitlink 1ca9e3b0... 缺失本体）。
 * - WB-09: 独立状态 BLOCKED_DEPLOY_BOUNDARY（默认 MIMI inbox vs 注入 legacy handler 0.08x 边界）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { createWebSandboxService } from '../../../src/levels/web/internal/web-sandbox.ts';
import { formatBlockedNote, PINNED_ASSETS_GITLINK } from '../harness/status.ts';

const H_ROOT = resolve(import.meta.dirname, '../../..');

test('WB-08-SANDBOX-RECORDING-BASE: 录制隐藏 HUD、产出合法 WebM EBML 头与含 player/world 来源的 JSONL 行动日志', () => {
  const { service, tick } = createWebSandboxService();
  service.selectScenario('flood-lab', 'b3-wb08');
  service.startRecording();
  for (let i = 1; i <= 30; i++) tick(i);
  service.applyScenarioPreset('build-levee');
  for (let i = 31; i <= 60; i++) tick(i);
  const out = service.stopRecording();

  assert.equal(out.hudHidden, true);
  // EBML magic header: 0x1A 0x45 0xDF 0xA3
  assert.deepEqual([...out.webmHeaderBytes.slice(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], '必须产出合法 WebM/EBML 头');
  assert.ok(out.entries.some(e => e.actor === 'player'), '行动日志必须包含 player 来源事件');
  assert.ok(out.entries.some(e => e.actor === 'world'), '行动日志必须包含 world 来源事件');
  assert.equal(out.jsonlLines.length, out.entries.length);
});

test('WB-08-U-20FPS-VP8-PRIORITY [EXPECTED_FAIL_ON_V16]: 原版 U 申请 20 fps / VP8 优先 / 8 Mbps，V16 为 30 fps 且 VP9 优先', () => {
  const gameSrc = readFileSync(resolve(H_ROOT, 'game.mjs'), 'utf8');
  const recSectionIdx = gameSrc.indexOf('captureStream');
  assert.ok(recSectionIdx > 0, 'game.mjs 应包含 captureStream 录制逻辑');
  const snippet = gameSrc.slice(Math.max(0, recSectionIdx - 300), recSectionIdx + 1200);

  const requests20Fps = /captureStream\(\s*20\s*\)/.test(snippet);
  assert.equal(
    requests20Fps,
    true,
    'V16 差异：game.mjs 未使用原版 U 的 captureStream(20)（实际为 30 fps 且优先 VP9，含合成回退分支）',
  );
});

test.skip(
  `BL-07-FIXED-ASSET-FOUNTAIN ${formatBlockedNote('BLOCKED_MISSING_ASSET', `固定私有资产库 gitlink ${PINNED_ASSETS_GITLINK} 本体未检出，无法从真实库检索/放置喷泉并核对网格、贴图与稳定部件 key`)}`,
  () => {},
);

test.skip(
  `WB-07-LIBRARY-DISASSEMBLE-REMOUNT ${formatBlockedNote('BLOCKED_MISSING_ASSET', `固定私有资产库 gitlink ${PINNED_ASSETS_GITLINK} 本体缺失，拆件 token 与 SDK 独立实例校验无法在真实库资产上完成`)}`,
  () => {},
);

test.skip(
  `WB-09-LEGACY-INJECTION-BOUNDARY ${formatBlockedNote('BLOCKED_DEPLOY_BOUNDARY', '原版 /api/say 默认送 MIMI inbox；0.08x 慢动作与 flood-town 排除快道仅在显式注入 legacy handler 时存在，需按部署口径分别验默认断连/排队与注入时钟边界')}`,
  () => {},
);
