/**
 * K0-Q Sequential Orchestrator (A8 three re-seedable gates + A7 wireframe calibration)
 *
 * Usage:
 *   npx tsx run-k0-q-suite.ts <stageDir> <outputDir> [--a7-samples=5] [--headed]
 *
 * Runs strictly sequentially (never concurrently with GPU perf suite), 0 real model calls,
 * and produces `k0-q-summary.json` clearly separating `pure` vs `injected-reseed` evidence.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const positional = argv.filter(a => !a.startsWith('--'));
const stage = positional[0];
const output = positional[1];
assert.ok(stage && output, 'Usage: npx tsx run-k0-q-suite.ts <stageDir> <outputDir> [--a7-samples=5] [--headed]');
const a7Samples = argv.find(a => a.startsWith('--a7-samples=')) ?? '--a7-samples=5';
const headedFlag = argv.includes('--headed') ? ['--headed'] : [];

mkdirSync(output, { recursive: true });

interface StepSpec {
  id: string;
  script: string;
  evidenceKind: 'pure' | 'injected-reseed';
  args: string[];
  evidenceJson: string;
}

const steps: StepSpec[] = [
  { id: 'a8-gate1-pure', script: 'a8-gate-1-dual-tab-lock.ts', evidenceKind: 'pure', args: ['--mode=pure', ...headedFlag], evidenceJson: 'gate-1-dual-tab-lock.pure.json' },
  { id: 'a8-gate1-reseed', script: 'a8-gate-1-dual-tab-lock.ts', evidenceKind: 'injected-reseed', args: ['--mode=injected-reseed', ...headedFlag], evidenceJson: 'gate-1-dual-tab-lock.injected-reseed.json' },
  { id: 'a8-gate2-pure', script: 'a8-gate-2-cancel-ghost.ts', evidenceKind: 'pure', args: ['--mode=pure', ...headedFlag], evidenceJson: 'gate-2-cancel-ghost.pure.json' },
  { id: 'a8-gate2-reseed', script: 'a8-gate-2-cancel-ghost.ts', evidenceKind: 'injected-reseed', args: ['--mode=injected-reseed', ...headedFlag], evidenceJson: 'gate-2-cancel-ghost.injected-reseed.json' },
  { id: 'a8-gate3-pure', script: 'a8-gate-3-late-second-commit.ts', evidenceKind: 'pure', args: ['--mode=pure', ...headedFlag], evidenceJson: 'gate-3-late-second-commit.pure.json' },
  { id: 'a8-gate3-reseed', script: 'a8-gate-3-late-second-commit.ts', evidenceKind: 'injected-reseed', args: ['--mode=injected-reseed', ...headedFlag], evidenceJson: 'gate-3-late-second-commit.injected-reseed.json' },
  { id: 'a7-calibration', script: 'a7-wireframe-calibration.ts', evidenceKind: 'pure', args: [a7Samples, ...headedFlag], evidenceJson: 'a7-calibration-summary.json' },
];

const results = [];
for (const step of steps) {
  const scriptPath = join(__dirname, step.script);
  console.log(`\n=== Running ${step.id} (${step.evidenceKind}) ===`);
  const proc = spawnSync('npx', ['tsx', scriptPath, stage, output, ...step.args], {
    stdio: 'inherit',
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('EW_MIMI_'))),
  });
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(readFileSync(join(output, step.evidenceJson), 'utf8')) as Record<string, unknown>;
  } catch {}
  results.push({
    id: step.id,
    evidenceKind: step.evidenceKind,
    exitCode: proc.status,
    gateStatus: parsed?.gateStatus ?? (parsed?.calibrationPassed === true ? 'GREEN' : 'RED'),
    evidenceFile: join(output, step.evidenceJson),
  });
}

const summary = {
  suite: 'K0-Q-A7-A8',
  stage,
  output,
  genuineModelCalls: 0,
  pureResults: results.filter(r => r.evidenceKind === 'pure'),
  injectedReseedResults: results.filter(r => r.evidenceKind === 'injected-reseed'),
  allInjectedReseedsRed: results.filter(r => r.evidenceKind === 'injected-reseed').every(r => r.gateStatus === 'RED'),
};

writeFileSync(join(output, 'k0-q-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log('\n=== K0-Q Summary ===');
console.log(JSON.stringify(summary, null, 2));
