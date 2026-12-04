/**
 * M1 本地键鼠路线可执行包装器（TypeScript）
 * 复用已跑通的基线脚本：
 *   H/acceptance/baseline/2026-12-05-d852568-continuation/m1-browser-visible-chat-locator/normal-m1.mjs
 *
 * 严格约束：
 * - 强制使用 --text-build（不触发语音，不调用真实模型）
 * - 底层 normal-m1.mjs 启动独立 ephemeral 端口 EW_PROBE_PORT=0 + 临时 Chrome profile，
 *   绝不触碰 29354 或任何用户存档目录。
 * - 默认将输出落盘到 H/.runtime-cache/expert-v2-gemini-b3/reports/m1-local-run/
 *
 * 用法：
 *   bun runners/run-m1-local.ts --stage <v16-stage-dir> [--runner <playwright-runner-dir>] [--out <out-dir>] [--dry-run]
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { PINNED_V16_SHA } from '../harness/status.ts';

export const H_ROOT = resolve(import.meta.dirname, '../../..');
export const PROVEN_M1_SCRIPT = resolve(
  H_ROOT,
  'acceptance/baseline/2026-12-05-d852568-continuation/m1-browser-visible-chat-locator/normal-m1.mjs',
);
export const PROVEN_M1_BASELINE_DIR = resolve(
  H_ROOT,
  'acceptance/baseline/2026-12-05-d852568-continuation/m1-browser-visible-chat-locator',
);
export const DEFAULT_M1_OUT = resolve(import.meta.dirname, '../reports/m1-local-run');

export interface M1LocalInvocation {
  readonly candidateSha: string;
  readonly scriptPath: string;
  readonly args: readonly string[];
  readonly isolatedPortEnv: string;
  readonly touches29354: false;
  readonly usesRealModel: false;
}

export function buildM1LocalInvocation(options: {
  readonly stageDir: string;
  readonly runnerDir?: string;
  readonly outDir?: string;
}): M1LocalInvocation {
  const runnerDir = options.runnerDir ?? H_ROOT;
  const outDir = options.outDir ?? DEFAULT_M1_OUT;
  return {
    candidateSha: PINNED_V16_SHA,
    scriptPath: PROVEN_M1_SCRIPT,
    args: [
      PROVEN_M1_SCRIPT,
      '--stage', resolve(options.stageDir),
      '--runner', resolve(runnerDir),
      '--out', resolve(outDir),
      '--text-build',
    ],
    isolatedPortEnv: 'EW_PROBE_PORT=0',
    touches29354: false,
    usesRealModel: false,
  };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      stage: { type: 'string' },
      runner: { type: 'string' },
      out: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  if (!values.stage) {
    console.error('缺少 --stage <V16 静态产物目录>。为防触碰 29354，必须显式传入隔离 stage 目录。');
    process.exit(2);
  }
  if (!existsSync(PROVEN_M1_SCRIPT)) {
    console.error(`找不到基线脚本：${PROVEN_M1_SCRIPT}`);
    process.exit(2);
  }
  const plan = buildM1LocalInvocation({
    stageDir: values.stage,
    runnerDir: values.runner,
    outDir: values.out,
  });
  if (values['dry-run']) {
    console.log(JSON.stringify(plan, null, 2));
    process.exit(0);
  }
  const res = spawnSync(process.execPath, [...plan.args], {
    cwd: H_ROOT,
    env: { ...process.env, EW_PROBE_PORT: '0' },
    stdio: 'inherit',
  });
  process.exit(res.status ?? 1);
}
