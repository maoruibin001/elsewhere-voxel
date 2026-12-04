/**
 * FX-05 高风险规格差异可执行用例
 *
 * 原版固定源码 U:
 *   LC/LCEnvironment.cpp:17–27,50–104,147–170
 *   LC/LCEnvironmentTx.cpp:48–80,95–142
 *   - 六档内置预设：morning, noon, golden-hour, dusk, night, overcast
 *   - 预览与提交分离：预览不改 committed；取消零写恢复；提交须匹配活动 previewRevision
 *   - 非法预设 / 曝光越界（[-10, 10]）/ 雾密越界（[0, 0.1]）均拒
 *
 * 当前 V16 实现差异（B4 续轮已核）:
 *   - src/render/internal/environment-render.ts:17–39 仅有 5 档：
 *     daylight, golden-hour, night, dense-fog, capture-neutral
 *   - 缺少 morning, noon, dusk, overcast 四档
 *   因此六档预设完整性与逐档预览用例在 V16 上必须真实 FAIL！
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { Camera, DirectionalLight, TONEMAP_NONE } from '@forgeax/engine/render';
import { scenePlugin, Transform } from '@forgeax/engine/scene';
import { EnvironmentRenderService } from '../../../src/contracts/services/environment.ts';
import type { EnvironmentState } from '../../../src/contracts/world.ts';
import { bootstrap } from '../../../src/kernel/index.ts';
import { module as renderModule } from '../../../src/render/index.ts';

const U_REQUIRED_SIX_PRESETS = ['morning', 'noon', 'golden-hour', 'dusk', 'night', 'overcast'] as const;

const baseline: EnvironmentState = {
  preset: 'custom',
  sunAzimuth: 0,
  sunElevation: Math.PI / 2,
  fog: { density: 0, height: 0 },
  exposure: 0,
  sky: 'clear',
};

async function createEnvFixture() {
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const sun = world.spawn({
    component: DirectionalLight,
    data: { direction: [-1, 0, 0], intensity: 3, castShadow: true },
  }).unwrap();
  const camera = world.spawn(
    { component: Transform, data: { pos: [0, 1, 4] } },
    { component: Camera, data: { fov: 1.25, near: 0.1, far: 100, exposure: 1, tonemap: TONEMAP_NONE } },
  ).unwrap();
  const runtime = await bootstrap([renderModule]);
  const service = runtime.read(EnvironmentRenderService);
  const session = service.bind({ world, sun, camera }, baseline);
  return {
    service,
    session,
    close() {
      session.dispose();
      runtime.dispose();
    },
  };
}

test('FX-05-TX-CONTRACT: 预览不改 committed、取消零写、提交匹配 previewRevision、非法预设与参数拒绝', async () => {
  const app = await createEnvFixture();
  try {
    const initial = app.session.read();
    const previewed = app.session.preview({ preset: 'golden-hour' });
    assert.equal(previewed.ok, true);
    if (previewed.ok) {
      assert.deepEqual(previewed.snapshot.committed, initial.committed, '预览不得写入 committed');
      assert.notEqual(previewed.snapshot.previewRevision, null);
    }

    const cancelled = app.session.cancel();
    assert.equal(cancelled.ok, true);
    assert.deepEqual(app.session.read().visible, initial.committed, '取消预览必须精确恢复原环境');

    const badPreset = app.session.preview({ preset: 'unknown-preset-xyz' });
    assert.equal(badPreset.ok, false);
    if (!badPreset.ok) assert.equal(badPreset.reason, 'PRESET_NOT_FOUND');

    const badExposure = app.session.preview({ exposure: 10.5 });
    assert.equal(badExposure.ok, false);
    if (!badExposure.ok) assert.equal(badExposure.reason, 'INVALID_INPUT');

    const badFog = app.session.preview({ fog: { density: 0.25, height: 0 } });
    assert.equal(badFog.ok, false);
    if (!badFog.ok) assert.equal(badFog.reason, 'INVALID_INPUT');

    const nightPreview = app.session.preview({ preset: 'night' });
    assert.equal(nightPreview.ok, true);
    if (nightPreview.ok) {
      const staleCommit = app.session.prepareCommit((nightPreview.snapshot.previewRevision ?? 0) - 1);
      assert.equal(staleCommit.ok, false, '陈旧 previewRevision 不得提交');
      const okCommit = app.session.prepareCommit(nightPreview.snapshot.previewRevision!);
      assert.equal(okCommit.ok, true);
    }
  } finally {
    app.close();
  }
});

test('FX-05-SIX-PRESETS [EXPECTED_FAIL_ON_V16]: 原版 U 六档预设（morning/noon/golden-hour/dusk/night/overcast）须全部存在且可预览', async () => {
  const app = await createEnvFixture();
  try {
    const actualIds = app.service.presets().map(p => p.id);
    const missing = U_REQUIRED_SIX_PRESETS.filter(id => !actualIds.includes(id));

    assert.deepEqual(
      missing,
      [],
      `V16 差异：缺少原版 U 环境预设 [${missing.join(', ')}]，当前实际列表为 [${actualIds.join(', ')}]`,
    );

    for (const presetId of U_REQUIRED_SIX_PRESETS) {
      const res = app.session.preview({ preset: presetId });
      assert.equal(res.ok, true, `原版 U 预设 ${presetId} 必须可直接预览`);
    }
  } finally {
    app.close();
  }
});
