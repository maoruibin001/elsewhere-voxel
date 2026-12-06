/**
 * Unified zero-paid-call Thin-Chain Gate Runner for WO-1..WO-5 dev agents & QA.
 * Usage:
 *   node tools/build/verify-thin-chain-gate.ts [--allow-dirty] [--headed]
 *
 * Enforces the mandatory bar before any ticket may claim done or request merge:
 *   1. Pinned ForgeaX SDK SHA-256 + tsc --noEmit + clean stage build
 *   2. Full Node test suite + Vitest + TypeScript architecture/determinism boundary scan
 *   3. Real Chrome WebGPU ordinary player-entry thin-chain E2E gate (0 paid calls)
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const allowDirty = process.argv.includes('--allow-dirty');
const headed = process.argv.includes('--headed');

function runInherit(label: string, command: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): void {
  console.log(`\n=== [GATE] ${label} ===`);
  const res = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`Gate failed at [${label}] with exit code ${res.status}`);
  }
}

function runCapture(label: string, command: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): string {
  console.log(`\n=== [GATE] ${label} ===`);
  const res = spawnSync(command, args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  if (res.error) throw res.error;
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.status !== 0) {
    throw new Error(`Gate failed at [${label}] with exit code ${res.status}`);
  }
  return res.stdout ?? '';
}

runInherit('1/5 SDK verification', process.execPath, ['tools/build/verify-sdk.ts']);
runInherit('2/5 TypeScript typecheck', process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '--noEmit']);
const stageOut = runCapture('3/5 Stage production bundle', process.execPath, ['tools/build/stage.ts']);
const stageDir = stageOut.trim().split('\n').at(-1)?.trim();
if (!stageDir || !existsSync(join(stageDir, 'candidate-manifest.json'))) {
  throw new Error(`Stage did not report a valid directory: ${stageDir ?? '(empty)'}`);
}
const manifest = JSON.parse(readFileSync(join(stageDir, 'candidate-manifest.json'), 'utf8'));
console.log(`[GATE] Stage: ${stageDir} (gameSha=${manifest.gameSha}, trackedClean=${manifest.trackedClean})`);
if (!allowDirty && manifest.trackedClean !== true) {
  throw new Error('Formal merge gate requires trackedClean=true. Commit clean changes or pass --allow-dirty for local pre-commit dev.');
}

runInherit('4/5 Full test suite (Node + Vitest + Module Boundaries)', 'npm', ['test']);

const evidenceDir = resolve(root, '.runtime-cache/thin-chain-gate-out');
rmSync(evidenceDir, { recursive: true, force: true });
mkdirSync(evidenceDir, { recursive: true });
runInherit(
  '5/5 Real Chrome WebGPU Ordinary Player-Entry Thin-Chain Gate (0 paid calls)',
  process.execPath,
  ['browser-acceptance.thin-chain.ts', stageDir, evidenceDir, ...(allowDirty ? ['--allow-dirty'] : [])],
  { ...process.env, ...(headed ? { EW_ACCEPTANCE_HEADED: '1' } : {}) },
);

console.log(`\n[GATE] ALL 5 THIN-CHAIN GATES PASSED. Evidence: ${join(evidenceDir, 'readback.json')}`);
