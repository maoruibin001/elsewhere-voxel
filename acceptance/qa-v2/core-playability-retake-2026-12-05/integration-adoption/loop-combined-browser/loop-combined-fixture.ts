import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/.pnpm/playwright%401.63.0/node_modules/playwright/index.mjs';

interface Observation {
  readonly revision: number;
  readonly tick: number;
  readonly inputTick: number;
  readonly player: { x: number; y: number; z: number };
  readonly house?: { readonly id: string; readonly z: number; readonly floors: number; readonly doorColor: string };
  readonly receipt?: {
    readonly modelRoute?: {
      readonly model: string;
      readonly turnId: string;
      readonly serviceTier?: 'priority';
      readonly requestedReasoningEffort?: string;
    };
    readonly requestId: string;
  };
}
type GameWindow = Window & { elsewhereObservation?: Observation };
type ModelRequest = {
  requestId: string;
  input: string;
  model?: string;
  serviceTier?: 'default' | 'priority';
  reasoningEffort?: string;
  query?: string;
  water?: unknown;
};

const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.loop-route.ts STAGE OUTPUT');
const stage = resolve(stageArg), out = resolve(outArg);
const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(candidate.trackedClean, true);
await mkdir(out, { recursive: true });
const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = `http://127.0.0.1:${Number(port)}`;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const errors: string[] = [];
  const requests: ModelRequest[] = [];
  const solModel = 'gpt-6.2-sol';
  const altModel = 'gpt-5.4-mini';
  let replyMode: 'ok' | 'fast-unconfirmed' | 'effort-mismatch' = 'ok';
  page.on('pageerror', error => errors.push(error.message));

  await page.route(url => url.origin === origin && url.pathname === '/api/model-plan/status' && url.searchParams.has('models'), route =>
    route.fulfill({
      json: {
        ok: true,
        defaultModel: solModel,
        defaultReasoningEffort: 'medium',
        defaultServiceTier: 'priority',
        models: [
          {
            model: solModel,
            label: 'GPT-6.2 Sol',
            supportsImages: true,
            supportsFast: true,
            supportedReasoningEfforts: ['low', 'medium', 'high'],
            defaultReasoningEffort: 'medium',
          },
          {
            model: altModel,
            label: 'GPT-5.4 Mini',
            supportsImages: true,
            supportedReasoningEfforts: ['low', 'medium'],
            defaultReasoningEffort: 'low',
          },
        ],
      },
    }),
  );

  const firstPlan = Promise.withResolvers<void>();
  const releaseFirstPlan = Promise.withResolvers<void>();
  await page.route(origin + '/api/model-plan', async route => {
    const request = route.request().postDataJSON() as ModelRequest;
    requests.push(request);
    if (requests.length === 1) {
      firstPlan.resolve();
      await releaseFirstPlan.promise;
    }
    const action = request.input.includes('造') ? 'build' : request.input.includes('加一层') ? 'add-floor' : 'paint-door';
    const color = action === 'paint-door' ? '#315ebf' : null;
    const command = color ? { type: action, color } : { type: action };
    const routeObj: Record<string, unknown> = {
      kind: 'codex',
      provider: 'openai',
      model: request.model ?? solModel,
      threadId: 'fixture-loop-route-thread',
      turnId: `fixture-loop-route-turn-${requests.length}`,
      ...(request.serviceTier === 'priority' && replyMode !== 'fast-unconfirmed' ? { serviceTier: 'priority' } : {}),
      ...(request.reasoningEffort ? { requestedReasoningEffort: replyMode === 'effort-mismatch' ? 'low' : request.reasoningEffort } : {}),
    };
    return route.fulfill({
      json: {
        ok: true,
        requestId: request.requestId,
        route: routeObj,
        result: { kind: 'command', command },
        rawOutput: JSON.stringify({
          action, color, message: null, structure: null,
          ...(request.query === 'allow' && { query: null }),
          ...(request.water ? { water: null } : {}),
        }),
      },
    });
  });

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const settings = page.locator('#model-settings');
  const choice = settings.getByLabel('可用模型');
  const effort = settings.getByLabel('思考强度');
  const fast = page.locator('#model-speed');
  const field = page.getByLabel('世界指令');
  const send = page.getByRole('button', { name: '发送', exact: true });

  async function revision(expected: number) {
    await page.waitForFunction(value => (window as GameWindow).elsewhereObservation?.revision === value, expected);
    return page.evaluate(() => (window as GameWindow).elsewhereObservation!);
  }
  async function submit(input: string) { await field.fill(input); await send.click(); }

  await revision(0);
  await settings.getByText('模型设置', { exact: true }).click();
  await settings.getByText('已选择 GPT-6.2 Sol。', { exact: true }).waitFor();

  // 1. First-entry default selection: gpt-6.2-sol / medium / Fast checked
  assert.equal(await choice.inputValue(), solModel);
  assert.equal(await effort.inputValue(), 'medium');
  assert.equal(await fast.isChecked(), true);

  // Positive turn from ordinary player entry: outbound wire matches UI & verified receipt
  await submit('造一间小屋');
  await firstPlan.promise;
  assert.equal(await field.inputValue(), '');
  assert.ok(await page.locator('#messages p[data-reply-state="pending"]').last().isVisible());
  const world = page.locator('#world');
  assert.ok(await world.evaluate(node => node === document.activeElement));
  const beforeWait = await revision(0);
  await page.keyboard.down('KeyW');
  try { await new Promise(resolve => setTimeout(resolve, 650)); }
  finally { await page.keyboard.up('KeyW'); }
  const afterWait = await revision(0);
  const movedMeters = Math.hypot(afterWait.player.x - beforeWait.player.x, afterWait.player.z - beforeWait.player.z);
  assert.ok(movedMeters >= 0.15);
  assert.ok(afterWait.tick > beforeWait.tick);
  assert.ok(afterWait.inputTick > beforeWait.inputTick);
  await page.screenshot({path: join(out, '01-wait.png')});
  releaseFirstPlan.resolve();
  const first = await revision(1);
  assert.ok(first.house?.id);
  await page.screenshot({path: join(out, '02-built.png')});
  assert.equal(requests[0]?.model, solModel);
  assert.equal(requests[0]?.reasoningEffort, 'medium');
  assert.equal(requests[0]?.serviceTier, 'priority');
  assert.equal(first.receipt?.modelRoute?.model, solModel);
  assert.equal(first.receipt?.modelRoute?.serviceTier, 'priority');
  assert.equal(first.receipt?.modelRoute?.requestedReasoningEffort, 'medium');

  // 2. Negative: Fast requested but receipt omits serviceTier -> rejected with no world write
  replyMode = 'fast-unconfirmed';
  await submit('给刚才那间加一层');
  await page.getByRole('log').getByText('回执中的 Fast 档位与本次请求不一致。', { exact: true }).waitFor();
  assert.equal((await revision(1)).revision, 1);

  // 3. Negative: Effort requested but receipt mismatches -> rejected with no world write
  replyMode = 'effort-mismatch';
  await submit('给刚才那间加一层');
  await page.getByRole('log').getByText('回执中的思考强度与本次请求不一致。', { exact: true }).waitFor();
  assert.equal((await revision(1)).revision, 1);

  // 4. Switch to model without Fast -> Fast unchecked & disabled, outbound sends serviceTier: 'default'
  replyMode = 'ok';
  await choice.selectOption(altModel);
  assert.equal(await fast.isChecked(), false);
  assert.equal(await fast.isDisabled(), true);
  assert.equal(await effort.inputValue(), 'low');
  await submit('给刚才那间加一层');
  const second = await revision(2);
  assert.equal(requests[3]?.model, altModel);
  assert.equal(requests[3]?.serviceTier, 'default');
  assert.equal(requests[3]?.reasoningEffort, 'low');
  assert.equal(second.receipt?.modelRoute?.model, altModel);
  assert.equal(second.receipt?.modelRoute?.serviceTier, undefined);
  assert.equal(second.receipt?.modelRoute?.requestedReasoningEffort, 'low');

  await world.focus();
  async function hold(key: string, durationMs: number) {
    await page.keyboard.down(key);
    try { await new Promise(resolve => setTimeout(resolve, durationMs)); }
    finally { await page.keyboard.up(key); }
    return revision(2);
  }
  const strafe = await hold('KeyD', 450);
  const wall = await hold('KeyW', 1550);
  const pressure = await hold('KeyW', 360);
  const retreat = await hold('KeyS', 260);
  const front = first.house!.z + 2.75;
  const stillAtWallMeters = Math.abs(wall.player.z - pressure.player.z);
  const retreatMeters = retreat.player.z - pressure.player.z;
  const interaction = { front, strafe: strafe.player, wall: wall.player, pressure: pressure.player, retreat: retreat.player, stillAtWallMeters, retreatMeters };
  console.log(JSON.stringify({ movedMeters, worldTicks: [beforeWait.tick, afterWait.tick], interaction }));
  assert.ok(wall.player.z > front && wall.player.z < front + 0.4);
  assert.ok(stillAtWallMeters < 0.03);
  assert.ok(retreatMeters > 0.45);
  await page.screenshot({path: join(out, '03-rapier-wall.png')});
  assert.deepEqual(errors, []);
  await writeFile(join(out, 'readback.json'), JSON.stringify({
    candidate: candidate.gameSha,
    sdkSha256: candidate.sdkDigest,
    chrome: browser.version(),
    realModelCalls: 0,
    scope: 'EW-1206-LOOP-ROUTE ordinary player entry synthetic catalog (gpt-6.2-sol/medium/Fast) + mismatch negatives',
    requests,
    pending: { movedMeters, before: beforeWait.player, after: afterWait.player, worldTicks: [beforeWait.tick, afterWait.tick] },
    interaction,
    first,
    second,
    errors,
  }, null, 2) + '\n');
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
