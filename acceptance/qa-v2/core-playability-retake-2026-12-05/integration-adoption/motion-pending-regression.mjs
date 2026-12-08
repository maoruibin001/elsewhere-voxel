import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/.pnpm/playwright%401.63.0/node_modules/playwright/index.mjs';

const [stageArg, evidencePath] = process.argv.slice(2);
assert.ok(stageArg && evidencePath,
  'Use: node browser-acceptance.composer.mjs STAGE EVIDENCE_JSON');
const stage = resolve(stageArg);
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
const defaultModel = 'fixture-codex-a';
const alternateModel = 'fixture-codex-b';

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage,
  env: { ...process.env, EW_PROBE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout });
let browser;
const fixtureTurns = [];

try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = `http://127.0.0.1:${Number(port)}`;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.route(url => url.origin === origin && url.pathname === '/api/model-plan/status', route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has('models')) {
      return route.fulfill({
        json: {
          ok: true,
          defaultModel,
          models: [
            { model: defaultModel, label: defaultModel, supportsImages: true },
            { model: alternateModel, label: alternateModel, supportsImages: true },
          ],
        },
      });
    }
    return route.fulfill({ json: { configured: true, provider: 'openai', model: defaultModel } });
  });

  await page.route(origin + '/api/model-plan', async route => {
    const request = route.request();
    const contentType = request.headers()['content-type'] ?? '';
    let plan;
    let media = [];
    if (contentType.startsWith('multipart/form-data')) {
      const submitted = new Request(request.url(), {
        method: 'POST',
        headers: { 'content-type': contentType },
        body: new Uint8Array(request.postDataBuffer()),
      });
      const form = await submitted.formData();
      plan = JSON.parse(String(form.get('plan')));
      media = form.getAll('reference').filter(item => item instanceof Blob);
    } else {
      plan = request.postDataJSON();
    }
    let release;
    const gate = new Promise(resolveGate => { release = resolveGate; });
    const turn = { plan, media, release, settled: false };
    fixtureTurns.push(turn);
    const reply = await gate;
    turn.settled = true;
    if (reply.abort) return route.abort('failed').catch(() => {});
    return route.fulfill({ status: reply.status ?? 200, json: reply.body }).catch(() => {});
  });

  async function waitTurns(count) {
    for (let attempt = 0; fixtureTurns.length < count && attempt < 160; attempt++) {
      await new Promise(resolveWait => setTimeout(resolveWait, 25));
    }
    assert.equal(fixtureTurns.length, count);
    return fixtureTurns[count - 1];
  }

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const view = page.locator('#world');
  const field = page.locator('#command');
  const send = page.locator('#send');
  const status = page.locator('#model-status');
  const retry = page.locator('#model-retry');
  const cancel = page.locator('#model-cancel');
  const observe = () => page.evaluate(() => window.elsewhereObservation);

  await page.waitForFunction(() => window.elsewhereObservation?.revision === 0);
  await page.waitForFunction(() => !document.getElementById('command')?.disabled && !document.getElementById('send')?.disabled);
  assert.notEqual(await page.locator('#save-status').innerText(), '未打开存档');
  assert.equal(await field.evaluate(element => element.tagName), 'TEXTAREA');
  assert.equal(await page.locator('#command-route').inputValue(), 'codex');

  // R1: 正常草原进场后验证角色可移动（覆盖 syncGameplayActors 首次 spawn 与逐帧更新）
  await view.click();
  const beforeMove = (await observe()).player;
  await page.keyboard.down('KeyW');
  await page.waitForFunction(start => {
    const p = window.elsewhereObservation?.player;
    return Boolean(p) && Math.hypot(p.x - start.x, p.z - start.z) > 0.05;
  }, beforeMove);
  await page.keyboard.up('KeyW');
  const afterMove = (await observe()).player;
  const playerMovedMeters = Math.hypot(afterMove.x - beforeMove.x, afterMove.z - beforeMove.z);
  assert.ok(playerMovedMeters > 0.05, JSON.stringify({ beforeMove, afterMove }));
  assert.deepEqual(errors, []);

  // 保留 integration 原生模型设置入口
  await page.locator('#model-settings > summary').click();
  await page.waitForFunction(value => document.getElementById('model-choice')?.value === value, defaultModel);
  await page.locator('#model-choice').selectOption(alternateModel);
  await page.locator('#model-settings > summary').click();

  // CP-02 附件：附 1 张参考图，验证提交同拍清空附件且本轮请求仍携带附件
  await page.locator('[data-chat-images]').evaluate(async root => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#4a6b48';
    ctx.fillRect(0, 0, 64, 64);
    const blob = await new Promise(resolveBlob => canvas.toBlob(resolveBlob, 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'ref.png', { type: 'image/png' }));
    root.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }));
  });
  await page.getByText('已添加 1 张参考图。', { exact: true }).waitFor();

  // R1: 对齐后端 140 UTF-16 code units 上限 —— 141 超限必须在清空前明确提示并保留文字与附件，且不发请求
  const prompt = '造一间小屋';
  const overLimit141 = prompt + '\n' + '木'.repeat(135);
  const exact140 = prompt + '\n' + '木'.repeat(134);
  assert.equal(overLimit141.length, 141);
  assert.equal(exact140.length, 140);
  await field.click();
  await field.fill(overLimit141);
  await field.press('Enter');
  assert.equal(fixtureTurns.length, 0);
  assert.equal(await field.inputValue(), overLimit141);
  assert.equal(await page.locator('.reference-image-list').evaluate(el => el.children.length), 1);
  assert.equal(await status.getAttribute('data-stage'), 'rejected');
  assert.match(await status.innerText(), /140.*141/);
  const overLimitError = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#messages > p[data-kind="error"]')).at(-1)?.textContent ?? '',
  );
  assert.match(overLimitError, /140.*141/);

  // CP-01 多行输入 + Shift+Enter 换行 + 140 合法边界 + 中文 IME 组合态 Enter 不误提交
  const multilinePrompt = exact140;
  await field.fill(prompt);
  await field.press('Shift+Enter');
  await field.type('带木门与坡屋顶');
  assert.equal(await field.inputValue(), prompt + '\n带木门与坡屋顶');
  await field.fill(multilinePrompt);
  assert.equal(await field.inputValue(), multilinePrompt);
  assert.equal(fixtureTurns.length, 0);
  await field.dispatchEvent('compositionstart');
  await field.press('Enter');
  assert.equal(fixtureTurns.length, 0);
  await field.dispatchEvent('compositionend');
  await field.press('Enter');

  const first = await waitTurns(1);
  assert.equal(first.plan.input, multilinePrompt);
  assert.equal(first.plan.input.length, 140);
  assert.equal(first.media.length, 1);
  assert.equal(first.plan.model, alternateModel);
  assert.equal(await send.innerText(), '已发送');
  assert.equal(await send.isDisabled(), true);
  assert.equal(await view.evaluate(element => document.activeElement === element), true);

  // CP-02 同拍验证：原消息入历史、编辑器与附件清空、同一个 MIMI 气泡回执立即可见
  assert.equal(await field.inputValue(), '');
  assert.equal(await field.isDisabled(), false);
  assert.equal(await page.locator('.reference-image-list').evaluate(el => el.children.length), 0);
  const firstSnapshot = await page.evaluate(requestId => {
    const rows = Array.from(document.querySelectorAll('#messages > p'));
    const replyNodes = rows.filter(el => el.dataset.turnId === requestId);
    window.__firstReplyNode = replyNodes[0] ?? null;
    return {
      lastPlayer: rows.filter(el => el.dataset.kind === 'player').at(-1)?.textContent ?? null,
      replyCount: replyNodes.length,
      replyKind: replyNodes[0]?.dataset.kind ?? null,
      replyState: replyNodes[0]?.dataset.replyState ?? null,
      replyText: replyNodes[0]?.textContent ?? null,
    };
  }, first.plan.requestId);
  assert.equal(firstSnapshot.lastPlayer, multilinePrompt);
  assert.equal(firstSnapshot.replyCount, 1);
  assert.equal(firstSnapshot.replyKind, 'mimi');
  assert.equal(firstSnapshot.replyState, 'pending');
  assert.ok(firstSnapshot.replyText && firstSnapshot.replyText.length > 0);


  const beforeWaitMove = await observe();
  assert.ok(beforeWaitMove.runtime === 'fixed-60hz');
  await page.keyboard.down('KeyW');
  try {
    await new Promise(resolve => setTimeout(resolve, 650));
  } finally {
    await page.keyboard.up('KeyW');
  }
  const afterWaitMove = await observe();
  const waitMoveMeters = Math.hypot(afterWaitMove.player.x - beforeWaitMove.player.x,
    afterWaitMove.player.z - beforeWaitMove.player.z);
  const pendingMovement = {
    meters: waitMoveMeters,
    before: { player: beforeWaitMove.player, tick: beforeWaitMove.tick, inputTick: beforeWaitMove.inputTick, revision: beforeWaitMove.revision },
    after: { player: afterWaitMove.player, tick: afterWaitMove.tick, inputTick: afterWaitMove.inputTick, revision: afterWaitMove.revision },
    requestStillPending: !first.settled,
    canvasFocused: await view.evaluate(element => document.activeElement === element),
  };
  console.log(JSON.stringify({ pendingMovement }));
  assert.ok(pendingMovement.requestStillPending && pendingMovement.canvasFocused);
  assert.ok(waitMoveMeters >= 0.15);
  assert.ok(afterWaitMove.tick > beforeWaitMove.tick);
  assert.ok(afterWaitMove.inputTick > beforeWaitMove.inputTick);
  assert.equal(afterWaitMove.revision, beforeWaitMove.revision);

  // CP-03 等待期间可独立编辑新草稿，失败/超时不得覆盖新草稿
  const nextDraft = '下一条独立草稿\n保持不被覆盖';
  await field.fill(nextDraft);
  assert.equal(await field.inputValue(), nextDraft);
  first.release({
    status: 504,
    body: {
      ok: false,
      requestId: first.plan.requestId,
      code: 'MODEL_PLAN_TIMEOUT',
      message: '真实模型规划超时。',
    },
  });
  await retry.waitFor();
  await page.waitForFunction(() => document.getElementById('model-status')?.dataset.stage === 'timeout');
  assert.equal(await field.inputValue(), nextDraft);
  const firstAfterTimeout = await page.evaluate(requestId => {
    const replyNodes = Array.from(document.querySelectorAll('#messages > p')).filter(el => el.dataset.turnId === requestId);
    return {
      replyCount: replyNodes.length,
      sameNode: replyNodes[0] === window.__firstReplyNode,
      kind: replyNodes[0]?.dataset.kind ?? null,
      state: replyNodes[0]?.dataset.replyState ?? null,
      text: replyNodes[0]?.textContent ?? null,
    };
  }, first.plan.requestId);
  assert.equal(firstAfterTimeout.replyCount, 1);
  assert.equal(firstAfterTimeout.sameNode, true);
  assert.equal(firstAfterTimeout.kind, 'error');
  assert.equal(firstAfterTimeout.state, 'error');
  assert.match(firstAfterTimeout.text ?? '', /超时/);

  // 重试 + 取消负例：均不得覆盖新草稿，且重试保留原提交文本与附件
  await retry.click();
  const second = await waitTurns(2);
  assert.equal(second.plan.input, multilinePrompt);
  assert.equal(second.media.length, 1);
  assert.notEqual(second.plan.requestId, first.plan.requestId);
  assert.equal(await field.inputValue(), nextDraft);
  await cancel.click();
  second.release({ abort: true });
  await page.waitForFunction(() => document.getElementById('model-status')?.dataset.stage === 'cancelled');
  assert.equal(await retry.isVisible(), false);
  assert.equal(await field.inputValue(), nextDraft);
  assert.equal((await observe()).revision, 0);

  // 成功路径：同一 MIMI 气泡原地完成，且不得覆盖等待期间写好的新草稿
  await field.fill(prompt);
  await send.click();
  const third = await waitTurns(3);
  assert.equal(await field.inputValue(), '');
  assert.equal(third.media.length, 0);
  await page.evaluate(requestId => {
    window.__thirdReplyNode = document.querySelector(`#messages > p[data-turn-id="${requestId}"]`);
  }, third.plan.requestId);
  const followUpDraft = '完成后仍需保留的下一草稿';
  await field.fill(followUpDraft);
  const rawOutput = JSON.stringify({
    action: 'build',
    color: null,
    message: null,
    structure: null,
    ...(third.plan.accepts === 'structure-edit-v1' && { edit: null }),
    ...(third.plan.query === 'allow' && { query: null }),
    ...(third.plan.water && { water: null }),
  });
  third.release({
    status: 200,
    body: {
      ok: true,
      requestId: third.plan.requestId,
      route: {
        kind: 'codex',
        provider: 'openai',
        model: alternateModel,
        threadId: 'fixture-thread',
        turnId: 'fixture-turn-3',
      },
      result: { kind: 'command', command: { type: 'build' } },
      rawOutput,
    },
  });
  await page.waitForFunction(() => window.elsewhereObservation?.revision === 1);
  await page.waitForFunction(() => document.getElementById('model-status')?.dataset.stage === 'complete');
  assert.ok((await status.innerText()).includes(alternateModel));
  assert.equal(await field.inputValue(), followUpDraft);
  const thirdFinal = await page.evaluate(requestId => {
    const nodes = Array.from(document.querySelectorAll(`#messages > p[data-turn-id="${requestId}"]`));
    return {
      count: nodes.length,
      sameNode: nodes[0] === window.__thirdReplyNode,
      kind: nodes[0]?.dataset.kind ?? null,
      state: nodes[0]?.dataset.replyState ?? null,
    };
  }, third.plan.requestId);
  assert.equal(thirdFinal.count, 1);
  assert.equal(thirdFinal.sameNode, true);
  assert.equal(thirdFinal.kind, 'mimi');
  assert.equal(thirdFinal.state, 'done');

  // 视口对齐检查
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
      return {
        width: innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        field: box('#command'),
        send: box('#send'),
      };
    });
    assert.ok(layout.scrollWidth <= width, JSON.stringify(layout));
    assert.equal(layout.field.top, layout.send.top);
  }

  assert.deepEqual(errors, []);
  await writeFile(resolve(evidencePath), JSON.stringify({
    test: 'integration composer CP-01/02/03 + R1 prairie/140-limit regression (0 real models)',
    chrome: browser.version(),
    candidate: identity.gameSha,
    sdkDigest: identity.sdkDigest,
    stage,
    playerMovedMeters,
    pendingMovement,
    checkedLengths: [141, 140],
    fixtureTurns: fixtureTurns.length,
    errors,
  }, null, 2) + '\n');
  console.log('Integration composer browser regression passed');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
