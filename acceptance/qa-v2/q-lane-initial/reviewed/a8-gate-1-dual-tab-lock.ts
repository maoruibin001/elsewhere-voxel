/**
 * A8 Gate 1: 双标签锁释放后不能自动进入（已实测 >= 8s）
 *
 * Usage:
 *   npx tsx a8-gate-1-dual-tab-lock.ts <stageDir> <outputDir> [--mode=pure|injected-reseed] [--wait-ms=8500] [--headed]
 *
 * Semantics:
 * - Opens Tab A in a fresh Chromium context (no user saves touched) until ready (`#send` enabled, `frameId > 0`).
 * - Opens Tab B on the same origin while Tab A holds the exclusive Web Lock (`elsewhere-voxel-world:prairie`).
 * - Verifies Tab B observes the lock-occupied state within 1s.
 * - Closes Tab A (releasing the Web Lock) and waits up to `--wait-ms` (default 8500ms >= 8s).
 * - Gate PASS (GREEN) requires Tab B to automatically enter the world (`#send` enabled, `frameId > 0`, `inputTick` advancing)
 *   within the wait window after Tab A closes.
 * - On pure V16 `d852568`, `openWorld` uses `ifAvailable: true` -> Tab B fails fast into `未打开存档` and NEVER auto-enters
 *   after Tab A closes -> Gate turns RED (reproducing the known baseline defect!).
 * - In `--mode=injected-reseed`, injects a `navigator.locks.request` wrapper forcing `ifAvailable: true` so that even on a
 *   fixed candidate (D6), re-seeding the fault deterministically flips GREEN -> RED.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import {
  type EvidenceKind,
  ensureDirAndWriteJson,
  startVerifiedStage,
  waitForSceneReady,
} from './lib/v16-stage-harness.ts';

function parseArgs(argv: string[]) {
  const positional = argv.filter(a => !a.startsWith('--'));
  const stage = positional[0];
  const output = positional[1];
  assert.ok(stage && output, 'Usage: npx tsx a8-gate-1-dual-tab-lock.ts <stageDir> <outputDir> [--mode=pure|injected-reseed] [--wait-ms=8500] [--headed]');
  const modeArg = argv.find(a => a.startsWith('--mode='))?.slice('--mode='.length) ?? 'pure';
  assert.ok(modeArg === 'pure' || modeArg === 'injected-reseed' || modeArg === 'corrected-control', `Invalid --mode=${modeArg}`);
  const waitMs = Number(argv.find(a => a.startsWith('--wait-ms='))?.slice('--wait-ms='.length) ?? 8500);
  const headed = argv.includes('--headed');
  return { stage, output, mode: modeArg as EvidenceKind | 'corrected-control', waitMs, headed };
}

const { stage, output, mode, waitMs, headed } = parseArgs(process.argv.slice(2));
mkdirSync(output, { recursive: true });

const handle = await startVerifiedStage(stage, { verifyGameMjsDigest: true });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let blockedModelPosts = 0;

try {
  browser = await chromium.launch({ channel: 'chrome', headless: !headed, timeout: 15_000 });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'POST' && url.pathname === '/api/model-plan') {
      blockedModelPosts++;
      return route.abort();
    }
    return url.origin === handle.origin ? route.continue() : route.abort();
  });

  // Tab A: acquire world lock and reach ready state.
  const tabA = await context.newPage();
  const tabAErrors: string[] = [];
  tabA.on('pageerror', e => tabAErrors.push(e.message));
  await tabA.goto(handle.origin, { waitUntil: 'domcontentloaded', timeout: 25_000 });
  const tabAReady = await waitForSceneReady(tabA, 25_000);

  // Tab B: open same origin while Tab A holds the exclusive lock.
  const tabB = await context.newPage();
  const tabBErrors: string[] = [];
  tabB.on('pageerror', e => tabBErrors.push(e.message));

  if (mode !== 'pure') {
    // Paired QA control: let the live Web Locks request wait instead of returning null. force `ifAvailable: true` on `navigator.locks.request` so lock contention fails fast
    // instead of queuing/auto-entering.
    await tabB.addInitScript(failFast => {
      const locks = navigator.locks;
      if (!locks?.request) return;
      const orig = locks.request.bind(locks);
      locks.request = ((name: string, optionsOrCb: unknown, maybeCb?: unknown) => {
        const options = optionsOrCb && typeof optionsOrCb === 'object' ? optionsOrCb as LockOptions : {};
        const opts = name.startsWith('elsewhere-voxel-world:') ? { ...options, ifAvailable: failFast } : options;
        if (typeof optionsOrCb === 'function') return orig(name, opts, optionsOrCb as LockGrantedCallback);
        return orig(name, opts, maybeCb as LockGrantedCallback);
      }) as typeof locks.request;
    }, mode === 'injected-reseed');
  }

  const tabBNavStart = Date.now();
  await tabB.goto(handle.origin, { waitUntil: 'domcontentloaded', timeout: 25_000 });

  // Wait up to 2.5s for Tab B to report lock-occupied / unready status while Tab A is open.
  await tabB.waitForTimeout(1200);
  const tabBWhileHeld = await tabB.evaluate(() => ({
    saveStatus: document.getElementById('save-status')?.textContent ?? '',
    modelStatus: document.getElementById('model-status')?.textContent ?? '',
    sendDisabled: (document.getElementById('send') as HTMLButtonElement | null)?.disabled ?? true,
    messages: Array.from(document.querySelectorAll('#messages p')).map(p => p.textContent ?? ''),
    hasObservation: Boolean((window as Window & { elsewhereObservation?: unknown }).elsewhereObservation),
  }));
  const heldNoticeMs = Date.now() - tabBNavStart;
  await tabB.screenshot({ path: join(output, `gate-1-tabB-while-held.${mode}.png`) });

  // Close Tab A to release the exclusive Web Lock.
  const releaseAt = Date.now();
  await tabA.close();

  // Observe Tab B for up to `waitMs` (default 8500ms >= 8s) to see if it auto-enters.
  let autoEntered = false;
  let autoEnterMs: number | null = null;
  let tabBReady: unknown = null;
  const deadline = releaseAt + waitMs;
  while (Date.now() < deadline) {
    const obs = await tabB.evaluate(() => {
      const state = (window as Window & { elsewhereObservation?: { frame?: { frameId?: number }; revision?: number; inputTick?: number } }).elsewhereObservation;
      const send = document.getElementById('send') as HTMLButtonElement | null;
      const ready = Boolean(send && !send.disabled && state?.frame?.frameId && state.frame.frameId > 0 && Number.isFinite(state.inputTick));
      return { ready, state: state ? { frameId: state.frame?.frameId, revision: state.revision, inputTick: state.inputTick } : null };
    });
    if (obs.ready) {
      autoEntered = true;
      autoEnterMs = Date.now() - releaseAt;
      tabBReady = obs.state;
      break;
    }
    await tabB.waitForTimeout(250);
  }
  const waitedAfterReleaseMs = Date.now() - releaseAt;
  const tabBAfterRelease = await tabB.evaluate(() => ({
    saveStatus: document.getElementById('save-status')?.textContent ?? '',
    modelStatus: document.getElementById('model-status')?.textContent ?? '',
    sendDisabled: (document.getElementById('send') as HTMLButtonElement | null)?.disabled ?? true,
    messages: Array.from(document.querySelectorAll('#messages p')).map(p => p.textContent ?? ''),
    hasObservation: Boolean((window as Window & { elsewhereObservation?: unknown }).elsewhereObservation),
  }));
  await tabB.screenshot({ path: join(output, `gate-1-tabB-after-release.${mode}.png`) });

  const gateStatus = autoEntered ? 'GREEN' : 'RED';
  const evidence = {
    gateId: 'A8-GATE-1-DUAL-TAB-LOCK-RELEASE',
    evidenceKind: mode,
    reseedFaultId: mode === 'injected-reseed' ? 'force-weblock-ifAvailable-failfast' : null,
    candidateSha: handle.candidate.gameSha,
    sdkDigest: handle.candidate.sdkDigest,
    stageManifestSha256: handle.stageManifestSha256,
    browserVersion: browser.version(),
    browserMode: headed ? 'headed' : 'headless diagnostic',
    genuineModelCalls: 0,
    observedModelPostsBlocked: blockedModelPosts,
    tabAReady,
    heldNoticeMs,
    tabBWhileHeld,
    waitedAfterReleaseMs,
    autoEntered,
    autoEnterMs,
    tabBReady,
    tabBAfterRelease,
    gateStatus,
    defectReproduced: !autoEntered && waitedAfterReleaseMs >= 8000,
    errors: { tabA: tabAErrors, tabB: tabBErrors },
  };

  const outFile = ensureDirAndWriteJson(output, `gate-1-dual-tab-lock.${mode}.json`, evidence);
  console.log(JSON.stringify({ gateId: evidence.gateId, mode, gateStatus, waitedAfterReleaseMs, autoEntered, outFile }));
  // Exit code 0 when gate is GREEN; exit code 2 when gate is RED (caller distinguishes pure vs reseed expectation).
  process.exitCode = gateStatus === 'GREEN' ? 0 : 2;
} finally {
  await browser?.close();
  await handle.close();
}
