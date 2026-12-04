import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { ModelTeleportContext } from './src/contracts/services/planner.ts';

interface ModelRequest {
  requestId: string;
  input: string;
  accepts?: string;
  query?: string;
  water?: unknown;
  teleport?: ModelTeleportContext;
}

interface Observation {
  readonly revision: number;
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly house?: { readonly id: string; readonly x: number; readonly z: number };
  readonly frame?: { readonly frameId: number };
}

type GameWindow = Window & { elsewhereObservation?: Observation };
const [stageArg, outArg] = process.argv.slice(2);
assert.ok(stageArg && outArg, 'Use: node browser-acceptance.teleport-command.ts STAGE OUTPUT');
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
  browser = await chromium.launch({ channel: 'chrome', headless: process.env.EW_ACCEPTANCE_HEADED !== '1' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: out } });
  const page = await context.newPage();
  const errors: string[] = [];
  const requests: ModelRequest[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(origin + '/api/model-plan', route => {
    const request = route.request().postDataJSON() as ModelRequest;
    requests.push(request);
    const optional = { color: null, message: null, ...(request.accepts && { structure: null }),
      ...(request.accepts === 'structure-edit-v1' && { edit: null }), ...(request.query === 'allow' && { query: null }),
      ...(request.water !== undefined && { water: null }) };
    let result, rawOutput;
    if (request.input === '造一间小屋') {
      result = { kind: 'command', command: { type: 'build' } };
      rawOutput = { ...optional, action: 'build' };
    } else if (!request.teleport?.targets.length) {
      const message = '我找不到这个地点。你想去哪里？';
      result = { kind: 'clarification', message };
      rawOutput = { ...optional, action: 'clarify', message, ...(request.teleport && { teleport: null }) };
    } else {
      const targetRef = request.input.endsWith('门口') ? 't32' : 't1';
      const teleport = { targetRef };
      result = { kind: 'teleport', teleport };
      rawOutput = { ...optional, action: 'teleport', teleport };
    }
    return route.fulfill({ json: { ok: true, requestId: request.requestId, route: {
      kind: 'codex', provider: 'openai', model: 'fixture-teleport', threadId: 'fixture-teleport-thread',
      turnId: `fixture-teleport-turn-${requests.length}`,
    }, result, rawOutput: JSON.stringify(rawOutput) } });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const field = page.getByLabel('世界指令');
  const send = page.getByRole('button', { name: '发送', exact: true });
  const log = page.getByRole('log');
  const canvas = page.locator('#world');
  const observation = () => page.evaluate(() => (window as GameWindow).elsewhereObservation!);
  async function submit(words: string, feedback: string) {
    const received = page.waitForResponse(response => response.url() === origin + '/api/model-plan' &&
      (response.request().postDataJSON() as ModelRequest).input === words);
    await field.fill(words);
    await send.click();
    await received;
    await log.getByText(feedback, { exact: true }).last().waitFor();
    await field.waitFor({ state: 'visible' });
    await page.waitForFunction(() => !(document.querySelector('#command') as HTMLInputElement).disabled);
  }
  await page.waitForFunction(() => (window as GameWindow).elsewhereObservation?.revision === 0);
  assert.equal(await page.locator('#command-route').inputValue(), 'codex');
  await field.fill('造一间小屋');
  await send.click();
  await page.waitForFunction(() => (window as GameWindow).elsewhereObservation?.revision === 1);
  await page.waitForFunction(() => !document.querySelector('#entity-query')?.hasAttribute('inert'));
  const built = await observation();
  assert.equal(built.house?.id, 'house-1');
  assert.ok(built.frame);
  await canvas.screenshot({ path: join(out, '01-before.png') });

  await submit('现在把我送到喷泉边', '我找不到这个地点。你想去哪里？');
  const unknown = await observation();
  assert.deepEqual(unknown.player, built.player);
  assert.deepEqual(requests[1]?.teleport, { targets: [] });

  await submit('现在把我送到小屋 1 门口', '未能取得真实模型规划。');
  const invalid = await observation();
  assert.deepEqual(invalid.player, built.player);
  assert.deepEqual(requests[2]?.teleport, { targets: [{ ref: 't1', label: '小屋 1' }] });

  await submit('现在把我送到小屋 1 边', '已传送，角色落在可站立的位置。');
  const landed = await observation();
  assert.equal(landed.revision, 1);
  assert.ok(landed.frame!.frameId > built.frame.frameId);
  assert.ok(Math.hypot(landed.player.x - built.player.x, landed.player.z - built.player.z) > 1);
  assert.ok(Math.abs(landed.player.y - 0.5) < 0.011);
  assert.deepEqual(requests[3]?.teleport, { targets: [{ ref: 't1', label: '小屋 1' }] });
  await canvas.screenshot({ path: join(out, '02-landed.png') });

  await submit('如果安全，现在把我送到小屋 1 边', '我找不到这个地点。你想去哪里？');
  assert.equal(requests[4]?.teleport, undefined);
  assert.deepEqual((await observation()).player, landed.player);
  await context.close();
  await page.video()?.saveAs(join(out, 'journey.webm'));
  await page.video()?.delete();
  await writeFile(join(out, 'readback.json'), JSON.stringify({ candidate: candidate.gameSha, sdkSha256: candidate.sdkDigest,
    chrome: browser.version(), scope: 'ordinary game text entry with browser-intercepted Codex response fixture', realModelCalls: 0,
    requests, built, unknown, invalid, landed, errors,
  }, null, 2) + '\n');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
