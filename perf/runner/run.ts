import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { globSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { arch, platform, release } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { stageGame } from '../../tools/build/stage.ts';
import { project, verifySdk } from '../../tools/build/verify-sdk.ts';
import { evaluateScenario, readBudgets } from './budgets.ts';
import type { PerfSamples, PerfScenario } from './scenario.ts';

const { values } = parseArgs({ options: {
  out: { type: 'string' },
  stage: { type: 'string' },
  only: { type: 'string' },
  headed: { type: 'boolean' },
} });
const headless = !values.headed;
const output = resolve(values.out ?? 'test-results/perf/perf-report.json');
const report: {
  schemaVersion: number;
  scope: 'all' | 'diagnostic';
  selected?: string;
  candidate?: object;
  browser?: object;
  results: ({
    id: string;
    elapsedMs?: number;
    observation?: PerfSamples;
  } & ReturnType<typeof evaluateScenario>)[];
  failures: string[];
} = {
  schemaVersion: 1,
  scope: values.only ? 'diagnostic' : 'all',
  selected: values.only,
  results: [],
  failures: [],
};

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function run() {
  const budgets = readBudgets(JSON.parse(await readFile(join(project, 'perf/budgets.json'), 'utf8')));
  const files = new Map(globSync('perf/scenarios/*.ts', { cwd: project }).sort()
    .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.d.ts'))
    .map((file) => [basename(file, '.ts'), file]));
  const missing = Object.keys(budgets).filter((id) => !files.has(id));
  const unbudgeted = [...files.keys()].filter((id) => !Object.hasOwn(budgets, id));
  if (!values.only && (missing.length > 0 || unbudgeted.length > 0)) {
    throw new Error(`Missing scene files: ${missing.join(', ') || 'none'}; missing budgets: ${unbudgeted.join(', ') || 'none'}`);
  }
  const selected = values.only ? [values.only] : [...files.keys()];
  const scenarios: PerfScenario[] = [];
  for (const id of selected) {
    const file = files.get(id);
    if (!file || !Object.hasOwn(budgets, id)) throw new Error(`Unknown scenario or missing budget: ${id}`);
    const { scenario } = await import(pathToFileURL(join(project, file)).href);
    if (!scenario || scenario.id !== id || typeof scenario.run !== 'function' ||
        (scenario.timeoutMs !== undefined && (!Number.isSafeInteger(scenario.timeoutMs) || scenario.timeoutMs <= 0))) {
      throw new Error(`${file} must export a PerfScenario with matching id and a positive timeout`);
    }
    scenarios.push(scenario);
  }
  if (scenarios.length === 0) throw new Error('No performance scenarios registered');

  const identity = verifySdk();
  const stage = values.stage ? resolve(values.stage) : await stageGame();
  const candidate = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
  const candidateHead = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: project, encoding: 'utf8' });
  if (candidateHead.status !== 0 || candidate.gameSha !== candidateHead.stdout.trim() ||
      candidate.sdkDigest !== identity.sdkDigest || candidate.engineSha !== identity.engineSha ||
      candidate.lockDigest !== identity.lockDigest) {
    throw new Error('Performance stage identity differs from the source HEAD, npm lock, or fixed SDK');
  }
  report.candidate = candidate;
  const server = spawn(process.execPath, ['serve.mjs'], {
    cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const listener = createInterface({ input: server.stdout! });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    const [port] = await once(listener, 'line', { signal: AbortSignal.timeout(10_000) }) as [string];
    const origin = `http://127.0.0.1:${Number(port)}`;
    const served = await fetch(origin + '/candidate-manifest.json');
    if (!served.ok || JSON.stringify(await served.json()) !== JSON.stringify(candidate)) {
      throw new Error('Performance server does not identify the staged candidate');
    }
    browser = await chromium.launch({ channel: 'chrome', headless });
    const cdp = await browser.newBrowserCDPSession();
    const { gpu } = await cdp.send('SystemInfo.getInfo');
    report.browser = { version: browser.version(), os: platform(), release: release(), arch: arch(), headless, gpu };

    for (const scenario of scenarios) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const started = performance.now();
      const context = await browser.newContext({
        viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, serviceWorkers: 'block',
      });
      try {
        await context.route('**/*', (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const timeout = scenario.timeoutMs ?? 60_000;
        const observation = await Promise.race([
          scenario.run({ page, origin }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`timed out after ${timeout} ms`)), timeout);
          }),
        ]);
        const validated = evaluateScenario(budgets[scenario.id], observation);
        validated.issues.push(...errors);
        report.results.push({
          id: scenario.id, elapsedMs: performance.now() - started, observation, ...validated,
        });
        console.log(`${scenario.id}: ${validated.issues.length ? validated.issues.join('; ') : 'passed'}`);
      } catch (error) {
        report.results.push({ id: scenario.id, metrics: {}, issues: [describe(error)] });
        console.error(`${scenario.id}: ${describe(error)}`);
      } finally {
        clearTimeout(timer);
        await context.close();
      }
    }
  } finally {
    await browser?.close();
    listener.close();
    server.kill('SIGTERM');
  }
}

try {
  await run();
} catch (error) {
  report.failures.push(describe(error));
  console.error(describe(error));
}

await mkdir(resolve(output, '..'), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(output);
if (report.failures.length > 0 || report.results.some((result) => result.issues.length > 0)) process.exitCode = 1;
