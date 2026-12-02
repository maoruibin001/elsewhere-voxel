import assert from 'node:assert/strict';
import type { PerfScenario } from '../runner/scenario.ts';

export const scenario: PerfScenario = {
  id: 'B-empty',
  timeoutMs: 50_000,
  async run({ page, origin }) {
    await page.goto(origin + '/runtime/empty.html');
    const status = page.locator('#probe-status[data-state]');
    await status.waitFor({ timeout: 45_000 });
    assert.equal(await status.getAttribute('data-state'), 'ready', (await status.textContent()) ?? '');
    const readback = JSON.parse((await page.locator('#probe-readback').textContent()) ?? '');
    assert.equal(readback.backend, 'webgpu');
    assert.deepEqual(readback.resolution, [1280, 720]);
    assert.equal(readback.measuredFrameCount, readback.samplesMs.length);
    assert.deepEqual(readback.kernelModuleIds, ['empty-probe', 'forgeax-runtime']);
    assert.equal(readback.lastFrameId - readback.firstFrameId, readback.warmupFrames + readback.measuredFrameCount);
    assert.deepEqual(readback.fixedTicks, Array.from(
      { length: readback.warmupFrames + readback.measuredFrameCount }, (_, index) => index + 1,
    ));
    return {
      samples: { frameMs: readback.samplesMs },
      details: {
        backend: readback.backend,
        resolution: readback.resolution,
        firstFrameId: readback.firstFrameId,
        lastFrameId: readback.lastFrameId,
        warmupFrames: readback.warmupFrames,
        startupMs: readback.startupMs,
        kernelModuleIds: readback.kernelModuleIds,
      },
    };
  },
};
