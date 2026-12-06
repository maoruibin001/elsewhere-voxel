import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';

interface Observation {
  revision: number;
  house: { id: string; doorColor: string };
  receipt: { requestId: string; type: string; status: string };
  frame: { frameId: number };
}
interface Sample {
  input: string;
  revisionBefore: number;
  feedbackUpperBoundMs?: number;
  readyMs?: number;
  observation?: Observation;
  reply?: string;
}
declare global {
  interface Window {
    elsewhereObservation?: Observation;
    latencySamples: Sample[];
  }
}

export async function measureTextEdits(page: Page, origin: string) {
  const pageErrors: string[] = [];
  const requestedOrigins = new Set<string>();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) requestedOrigins.add(new URL(request.url()).origin);
  });

  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await page.waitForFunction(() => (window.elsewhereObservation?.frame?.frameId ?? 0) > 0, undefined, { timeout: 30_000 });
  const routeSelect = page.getByLabel('指令处理');
  if (!(await routeSelect.isVisible())) {
    await page.locator('#scene-settings-toggle').click();
    const modelSettings = page.locator('#model-settings');
    if (!(await routeSelect.isVisible())) {
      await modelSettings.locator('summary').click();
    }
    await routeSelect.selectOption('local');
    await page.keyboard.press('Escape');
  } else {
    await routeSelect.selectOption('local');
  }
  const field = page.getByRole('textbox', { name: '世界指令' });
  const send = page.getByRole('button', { name: '发送', exact: true });
  await field.fill('造一间小屋', { timeout: 20_000 });
  await send.click({ timeout: 5_000 });
  await page.waitForFunction(() => window.elsewhereObservation?.revision === 1, undefined, { timeout: 10_000 });
  const entityId = await page.evaluate(() => window.elsewhereObservation!.house.id);

  await page.evaluate(() => {
    window.latencySamples = [];
    const form = document.querySelector<HTMLFormElement>('#command-form')!;
    const input = document.querySelector<HTMLInputElement>('#command')!;
    const messages = document.querySelector('#messages')!;
    let started = 0;
    let active: Sample | undefined;

    form.addEventListener('submit', () => {
      started = performance.now();
      active = { input: input.value, revisionBefore: window.elsewhereObservation!.revision };
      window.latencySamples.push(active);
    }, { capture: true });

    new MutationObserver((records) => {
      if (!active) return;
      const row = active;
      const submittedAt = started;
      const recordFinalReply = (node: HTMLElement) => {
        if ((node.dataset.kind === 'mimi' || node.dataset.kind === 'error') &&
            node.dataset.replyState !== 'pending' && row.readyMs === undefined) {
          row.readyMs = performance.now() - submittedAt;
          row.observation = window.elsewhereObservation;
          row.reply = node.textContent ?? '';
        }
      };
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof HTMLElement) {
          recordFinalReply(record.target);
          continue;
        }
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          if (node.dataset.kind === 'player' && node.textContent === row.input) {
            // Two animation callbacks bound the feedback time after a paint opportunity.
            requestAnimationFrame(() => requestAnimationFrame((now) => {
              const box = node.getBoundingClientRect();
              const pane = messages.getBoundingClientRect();
              if (document.visibilityState === 'visible' && box.bottom > pane.top && box.top < pane.bottom) {
                row.feedbackUpperBoundMs = now - submittedAt;
              }
            }));
          }
          recordFinalReply(node);
        }
      }
    }).observe(messages, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-reply-state'] });
  });

  const planned = 200;
  const warmup = 6;
  const deadline = performance.now() + 75_000;
  const problems: string[] = [];
  let lastFrameId = -1;
  for (let index = 0; index < warmup + planned; index += 1) {
    const blue = index % 2 === 0;
    const instruction = blue ? '把门刷成蓝色' : '把门刷成红色';
    try {
      if (performance.now() >= deadline) throw new Error('75 second sample budget elapsed');
      await field.fill(instruction, { timeout: 3_000 });
      await send.click({ timeout: 3_000 });
      await page.waitForFunction((offset) => {
        const sample = window.latencySamples[offset];
        return sample?.feedbackUpperBoundMs !== undefined && sample.readyMs !== undefined;
      }, index, { timeout: 3_000 });
      const sample = await page.evaluate((offset) => window.latencySamples[offset], index);
      assert.equal(sample.observation?.revision, sample.revisionBefore + 1);
      assert.equal(sample.observation?.house.id, entityId);
      assert.equal(sample.observation?.house.doorColor, blue ? '#315ebf' : '#aa3a2b');
      assert.equal(sample.observation?.receipt.type, 'paint-door');
      assert.equal(sample.observation?.receipt.status, 'committed');
      assert.ok(sample.observation.frame.frameId > lastFrameId);
      lastFrameId = sample.observation.frame.frameId;
    } catch (error) {
      problems.push('Attempt ' + (index + 1) + ': ' + String(error));
      break;
    }
  }

  const allRows = await page.evaluate(() => window.latencySamples);
  const rows = allRows.slice(warmup);
  function summarize(values: number[]) {
    if (!values.length) return null;
    const sorted = [...values].sort((left, right) => left - right);
    return {
      n: sorted.length,
      p50Ms: sorted[Math.ceil(sorted.length * .5) - 1],
      p95Ms: sorted[Math.ceil(sorted.length * .95) - 1],
    };
  }
  const summaries = problems.length ? null : {
    feedbackUpperBound: summarize(rows.map((row) => row.feedbackUpperBoundMs!)),
    committedFrameObserved: summarize(rows.map((row) => row.readyMs!)),
  };
  return {
    route: 'Root / text field and Send button; isolated new Chrome context',
    feedbackEndpoint: 'On-screen player echo and two animation callbacks; upper-bound proxy',
    readyEndpoint: 'DOM reply after saved revision and completed WebGPU frame receipt',
    planned, warmup, attempted: rows.length, verified: summaries ? rows.length : null,
    summaries, rows, problems, pageErrors, requestedOrigins: [...requestedOrigins],
  };
}

export function assertTextEditRun(info: Awaited<ReturnType<typeof measureTextEdits>>, origin: string) {
  assert.deepEqual(info.problems, []);
  assert.deepEqual(info.pageErrors, []);
  assert.deepEqual(info.requestedOrigins, [origin]);
  assert.equal(info.rows.length, info.planned);
}

async function main() {
  const [stageArg, outArg] = process.argv.slice(2);
  assert.ok(stageArg && outArg, 'Usage: node browser-acceptance.latency.ts STAGE OUTPUT');
  const stage = resolve(stageArg);
  const out = resolve(outArg);
  const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
  assert.equal(identity.trackedClean, true);
  await mkdir(out, { recursive: true });

  const server = spawn(process.execPath, ['serve.mjs'], {
    cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: server.stdout });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
    const origin = 'http://127.0.0.1:' + Number(port);
    browser = await chromium.launch({ channel: 'chrome', headless: false });
    const page = await browser.newPage({ viewport: { width: 1320, height: 858 } });
    const measurement = await measureTextEdits(page, origin);
    const info = {
      candidate: identity.gameSha, sdkSha256: identity.sdkDigest, shaderSha256: identity.shaderDigest,
      chrome: browser.version(), viewport: page.viewportSize(),
      ...measurement,
    };
    await writeFile(join(out, 'readback.json'), JSON.stringify(info, null, 2) + '\n');
    await page.screenshot({ path: join(out, 'final.png') });
    console.log(JSON.stringify({ ...info, rows: undefined }, null, 2));
    assertTextEditRun(measurement, origin);
  } finally {
    await browser?.close();
    lines.close();
    server.kill('SIGTERM');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
