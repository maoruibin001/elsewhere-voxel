import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

interface ObservedWorld {
  readonly revision: number;
  readonly count: number;
  readonly house?: { readonly id: string };
  readonly receipt?: { readonly requestId: string; readonly modelRoute?: unknown };
}

const { values } = parseArgs({
  options: { stage: { type: 'string' }, out: { type: 'string' }, 'expect-model': { type: 'string' } },
});
assert.ok(values.stage && values.out, 'Use --stage STAGE --out OUTPUT [--expect-model MODEL]');
const stage = resolve(values.stage);
const out = resolve(values.out);
const expectedModel = values['expect-model'];
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(identity.trackedClean, true);
await mkdir(out, { recursive: true });

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 858 } });
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await page.waitForFunction(() => {
    return (window as unknown as { elsewhereObservation?: ObservedWorld }).elsewhereObservation?.revision === 0;
  }, undefined, { timeout: 25_000 });

  const preflight = await page.request.get(origin + '/api/model-plan/status');
  assert.ok(preflight.headers()['content-type']?.includes('application/json'), 'Planner status must be JSON');
  const status = await preflight.json();
  if (expectedModel) {
    assert.equal(status.configured, true, 'MIMI Codex configuration is unavailable; no model turn started');
    assert.equal(status.model, expectedModel, 'MIMI Codex configured model does not match the approved model');
  } else {
    assert.equal(status.configured, false, 'Unconfigured-path test requires a disabled planner');
    assert.equal(status.code, 'MODEL_PLAN_NOT_CONFIGURED', 'The E2 handler must be active');
  }

  const input = '造一间小屋';
  const lane = page.locator('#command-route');
  const field = page.getByRole('textbox', { name: '世界指令' });
  const send = page.getByRole('button', { name: '发送', exact: true });
  assert.equal(await lane.inputValue(), 'codex', 'The ordinary text entry must start on the real model route');
  await field.fill(input);
  const [posted] = await Promise.all([
    page.waitForResponse((response) => {
      return response.url() === origin + '/api/model-plan' && response.request().method() === 'POST';
    }, { timeout: 70_000 }),
    send.click(),
  ]);
  const body = await posted.json();
  const submitted = posted.request().postDataJSON();
  await writeFile(join(out, 'planner-receipt.json'), JSON.stringify({
    candidate: identity.gameSha, status, httpStatus: posted.status(), submitted, response: body,
  }, null, 2) + '\n');
  assert.equal(submitted.input, input);
  assert.ok(submitted.requestId);
  if (expectedModel) {
    assert.equal(posted.ok(), true, JSON.stringify(body));
    assert.equal(body.ok, true);
    assert.equal(body.requestId, submitted.requestId);
    assert.equal(body.route.kind, 'codex');
    assert.equal(body.route.provider, 'openai');
    assert.equal(body.route.model, expectedModel);
    assert.ok(body.route.threadId && body.route.turnId, 'Real turn identity missing');
    assert.equal(body.result.kind, 'command');
    assert.equal(body.result.command.type, 'build');
    await page.waitForFunction(() => {
      return (window as unknown as { elsewhereObservation?: ObservedWorld }).elsewhereObservation?.revision === 1;
    }, undefined, { timeout: 12_000 });
    await page.waitForFunction(
      (model) => document.getElementById('receipt-banner')?.textContent?.includes(model),
      expectedModel,
      { timeout: 5_000 },
    );
  } else {
    assert.equal(posted.status(), 503);
    assert.equal(body.ok, false);
    assert.equal(body.code, 'MODEL_PLAN_NOT_CONFIGURED');
    assert.equal(body.requestId, submitted.requestId);
    await page.getByRole('log').locator('[data-kind="error"]').waitFor({ timeout: 8_000 });
  }
  const world = await page.evaluate(() => {
    return (window as unknown as { elsewhereObservation: ObservedWorld }).elsewhereObservation;
  });
  assert.equal(world.revision, expectedModel ? 1 : 0);
  assert.equal(world.count, expectedModel ? 1 : 0);
  if (expectedModel) {
    assert.ok(world.house?.id);
    assert.equal(world.receipt?.requestId, submitted.requestId);
    assert.deepEqual(world.receipt?.modelRoute, body.route);
  }
  assert.deepEqual(pageErrors, []);
  const evidence = {
    scope: expectedModel ? 'one approved real Codex turn from the normal text UI' : 'normal text UI with unconfigured model',
    candidate: identity.gameSha, sdkSha256: identity.sdkDigest, chrome: browser.version(),
    checkedModel: expectedModel ?? null, input, httpStatus: posted.status(), requestId: submitted.requestId,
    response: body, world, pageErrors,
  };
  await writeFile(join(out, 'readback.json'), JSON.stringify(evidence, null, 2) + '\n');
  await page.screenshot({ path: join(out, 'result.png') });
  console.log(JSON.stringify({ out, scope: evidence.scope, code: body.code, revision: world.revision }));
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
