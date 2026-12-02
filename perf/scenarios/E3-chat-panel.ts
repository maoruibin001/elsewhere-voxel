import assert from 'node:assert/strict';
import type { PerfScenario } from '../runner/scenario.ts';

export const scenario: PerfScenario = {
  id: 'E3-chat-panel',
  timeoutMs: 20_000,
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    await page.evaluate(async () => {
      const kernelPath = '/src/kernel/index.js';
      const chatPath = '/src/ui/chat/index.js';
      const [{ bootstrap }, { module }] = await Promise.all([
        import(kernelPath) as Promise<typeof import('../../src/kernel/index.ts')>,
        import(chatPath) as Promise<typeof import('../../src/ui/chat/index.ts')>,
      ]);
      document.documentElement.style.colorScheme = 'dark';
      document.body.insertAdjacentHTML('beforeend', `
        <canvas id="world" tabindex="0" width="200" height="60" aria-label="游戏画面"></canvas>
        <aside aria-label="对话工具">
          <output id="model-status" aria-live="polite">正在处理</output>
          <details data-chat-panel open>
            <summary>对话</summary>
            <div role="log" aria-label="对话记录" style="max-height: 60px; overflow-y: auto">
              <p>第一条指令</p><p>第一条回执</p><p>第二条指令</p>
            </div>
            <label>输入指令 <input id="command"></label>
          </details>
        </aside>
      `);
      const world = document.getElementById('world')!;
      world.addEventListener('keydown', (event) => {
        if (event.code === 'KeyW') world.dataset.receivedKey = event.code;
      });
      await bootstrap([module]);
    });

    const field = page.getByRole('textbox', { name: '输入指令' });
    const summary = page.locator('summary').filter({ hasText: '对话' });
    const status = page.locator('#model-status');
    const panel = page.locator('[data-chat-panel]');
    const timeline = [];
    await field.fill('再添一盏灯');
    await field.press('End');
    await field.press('Shift+ArrowLeft');
    const draft = await field.evaluate((node: HTMLInputElement) => ({
      value: node.value, start: node.selectionStart, end: node.selectionEnd,
    }));
    assert.deepEqual(draft, { value: '再添一盏灯', start: 4, end: 5 });
    await field.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
    assert.equal(await panel.getAttribute('open'), '');
    timeline.push({ phase: 'open-pending', status: await status.innerText(), draft });

    await field.press('Escape');
    assert.equal(await field.isVisible(), false);
    assert.equal(await status.isVisible(), true);
    assert.equal(await page.locator(':focus').getAttribute('id'), 'world');
    await page.keyboard.press('w');
    assert.equal(await page.locator('#world').getAttribute('data-received-key'), 'KeyW');
    assert.equal(await status.innerText(), '正在处理');
    timeline.push({ phase: 'closed-pending', status: await status.innerText(), focus: 'world', receivedKey: 'KeyW' });

    // The isolated host delivers its normal progress and receipt updates while the view is closed.
    await page.evaluate(() => {
      const receipt = document.createElement('p');
      receipt.textContent = '这次改动已提交';
      document.querySelector('[role="log"]')?.append(receipt);
      document.getElementById('model-status')!.textContent = '已收到回执';
    });
    assert.equal(await status.innerText(), '已收到回执');
    await summary.focus();
    await page.keyboard.press('Space');
    await page.getByText('这次改动已提交', { exact: true }).waitFor();
    await page.waitForFunction(() => {
      const log = document.querySelector('[role="log"]');
      return !!log && log.scrollHeight - log.clientHeight - log.scrollTop <= 1;
    });
    const restored = await field.evaluate((node: HTMLInputElement) => ({
      value: node.value, start: node.selectionStart, end: node.selectionEnd,
    }));
    assert.deepEqual(restored, draft);
    timeline.push({ phase: 'reopened-with-receipt', status: await status.innerText(), draft: restored });

    await summary.click();
    assert.equal(await field.isVisible(), false);
    assert.equal(await summary.evaluate((node) => node === document.activeElement), true);

    const feedbackMs = await page.evaluate(async () => {
      const panel = document.querySelector<HTMLDetailsElement>('[data-chat-panel]')!;
      const summary = panel.querySelector('summary')!;
      const field = document.querySelector('#command')!;
      const samples: number[] = [];
      const waitForFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      for (let index = 0; index < 26; index++) {
        const expected = !panel.open;
        const start = performance.now();
        summary.click();
        await waitForFrame();
        await waitForFrame();
        if (panel.open !== expected || field.checkVisibility({ contentVisibilityAuto: true }) !== expected) {
          throw new Error('Native disclosure does not match the field visibility');
        }
        if (index >= 2) samples.push(performance.now() - start);
      }
      return samples;
    });
    return { samples: { feedbackMs }, details: { timeline, scope: 'isolated DOM host, no world writes or model calls' } };
  },
};
