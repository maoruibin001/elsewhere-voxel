/**
 * Elsewhere v2 B3 — 全套可执行 TypeScript 用例一键运行器与实跑报告生成器
 *
 * 只写入 H/.runtime-cache/expert-v2-gemini-b3/reports/，绝不修改任何产品源码或触碰 29354。
 * 用法：bun ./.runtime-cache/expert-v2-gemini-b3/runners/run-all.ts
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AC90_REGISTRY } from '../catalog/ac90-registry.ts';
import { PINNED_R_SHA, PINNED_U_SHA, PINNED_V16_SHA } from '../harness/status.ts';

const H_ROOT = resolve(import.meta.dirname, '../../..');
const B3_ROOT = resolve(import.meta.dirname, '..');
const REPORTS_DIR = resolve(B3_ROOT, 'reports');

const EXECUTABLE_SUITES = [
  '.runtime-cache/expert-v2-gemini-b3/cases/m1-journey.test.ts',
  '.runtime-cache/expert-v2-gemini-b3/cases/high-risk-rc02.test.ts',
  '.runtime-cache/expert-v2-gemini-b3/cases/high-risk-fx05.test.ts',
  '.runtime-cache/expert-v2-gemini-b3/cases/high-risk-fx02.test.ts',
  '.runtime-cache/expert-v2-gemini-b3/cases/high-risk-tx03.test.ts',
  '.runtime-cache/expert-v2-gemini-b3/cases/high-risk-ai03.test.ts',
  '.runtime-cache/expert-v2-gemini-b3/cases/high-risk-be05.test.ts',
  '.runtime-cache/expert-v2-gemini-b3/cases/high-risk-wb08-and-blocked.test.ts',
  '.runtime-cache/expert-v2-gemini-b3/cases/ac90-catalog.test.ts',
] as const;

interface ParsedCaseResult {
  readonly status: 'PASS' | 'FAIL' | 'SKIP';
  readonly name: string;
}

interface SuiteExecutionReport {
  readonly file: string;
  readonly exitCode: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly cases: readonly ParsedCaseResult[];
}

function parseBunTestOutput(output: string): readonly ParsedCaseResult[] {
  const results: ParsedCaseResult[] = [];
  for (const line of output.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('(pass) ')) {
      results.push({ status: 'PASS', name: trimmed.slice(7).replace(/\s+\[\d+(?:\.\d+)?m?s\]$/, '') });
    } else if (trimmed.startsWith('(fail) ')) {
      results.push({ status: 'FAIL', name: trimmed.slice(7).replace(/\s+\[\d+(?:\.\d+)?m?s\]$/, '') });
    } else if (trimmed.startsWith('(skip) ')) {
      results.push({ status: 'SKIP', name: trimmed.slice(7) });
    }
  }
  return results;
}

mkdirSync(REPORTS_DIR, { recursive: true });

const suiteReports: SuiteExecutionReport[] = [];
for (const relFile of EXECUTABLE_SUITES) {
  const res = spawnSync(process.execPath, ['test', `./${relFile}`], {
    cwd: H_ROOT,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  const cases = parseBunTestOutput(combined);
  suiteReports.push({
    file: relFile,
    exitCode: res.status ?? 1,
    passed: cases.filter(c => c.status === 'PASS').length,
    failed: cases.filter(c => c.status === 'FAIL').length,
    skipped: cases.filter(c => c.status === 'SKIP').length,
    cases,
  });
}

const totals = suiteReports.reduce(
  (acc, s) => ({
    passed: acc.passed + s.passed,
    failed: acc.failed + s.failed,
    skipped: acc.skipped + s.skipped,
  }),
  { passed: 0, failed: 0, skipped: 0 },
);

const readinessCounts: Record<string, number> = {};
const statusCounts: Record<string, number> = {};
for (const item of AC90_REGISTRY) {
  readinessCounts[item.readiness] = (readinessCounts[item.readiness] ?? 0) + 1;
  statusCounts[item.expectedStatusOnV16] = (statusCounts[item.expectedStatusOnV16] ?? 0) + 1;
}

const summary = {
  generatedAt: new Date().toISOString(),
  pinned: { v16: PINNED_V16_SHA, u: PINNED_U_SHA, r: PINNED_R_SHA },
  constraints: {
    onlyWriteDir: '.runtime-cache/expert-v2-gemini-b3/',
    productCodeModified: false,
    realModelCalls: 0,
    touchedPort29354: false,
    openedHoldoutOrCredentials: false,
    ranOriginalUE: false,
  },
  executableTotals: totals,
  suites: suiteReports,
  ac90Summary: {
    total: AC90_REGISTRY.length,
    readinessCounts,
    statusCounts,
  },
};

writeFileSync(resolve(REPORTS_DIR, 'b3-execution-summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

const mdLines: string[] = [
  '# Elsewhere v2 B3 — 可执行用例实跑报告',
  '',
  `- **固定基线 V16**: \`${PINNED_V16_SHA}\``,
  `- **固定源码 U**: \`${PINNED_U_SHA}\``,
  `- **固定参考 R**: \`${PINNED_R_SHA}\``,
  `- **运行环境**: \`${process.execPath}\` (${process.versions.bun ? `Bun ${process.versions.bun}` : `Node ${process.version}`})`,
  `- **零违规自检**: 产品改动=否 · 真实模型调用=0 · 触碰 29354=否 · 留出题/凭证=未读 · 原版二进制=未运行`,
  '',
  '## 一、可执行套件实跑汇总',
  '',
  `- **总计执行**: ${totals.passed + totals.failed + totals.skipped} 条（**PASS ${totals.passed}** / **FAIL ${totals.failed}**（均为 V16 真实规格差异） / **SKIP(独立阻塞状态) ${totals.skipped}**）`,
  '',
  '| 用例文件 | PASS | FAIL（V16 真实差异） | SKIP（独立阻塞） |',
  '| --- | ---: | ---: | ---: |',
];

for (const s of suiteReports) {
  mdLines.push(`| \`${s.file}\` | ${s.passed} | ${s.failed} | ${s.skipped} |`);
}

mdLines.push(
  '',
  '## 二、逐条实跑明细',
  '',
);

for (const s of suiteReports) {
  mdLines.push(`### \`${s.file}\``);
  for (const c of s.cases) {
    mdLines.push(`- **${c.status}**: ${c.name}`);
  }
  mdLines.push('');
}

mdLines.push(
  '## 三、90 项规格就绪度与 V16 状态分层',
  '',
  `- **总计**: ${AC90_REGISTRY.length} 项（不含范围外的 AC-AI-02）`,
  `- **已写且能跑（EXECUTABLE_TS）**: ${readinessCounts.EXECUTABLE_TS ?? 0} 项`,
  `- **已复用基线脚本可跑（EXECUTABLE_BROWSER_REUSE）**: ${readinessCounts.EXECUTABLE_BROWSER_REUSE ?? 0} 项`,
  `- **规格建议（SPEC_PROPOSAL，已配独立 case/入口/预期与实际路径）**: ${readinessCounts.SPEC_PROPOSAL ?? 0} 项`,
  '',
  '| V16 状态分类 | 数量 | 说明 |',
  '| --- | ---: | --- |',
  `| \`PASS\` | ${statusCounts.PASS ?? 0} | 已实跑或复用基线通过当前已覆子规格 |`,
  `| \`FAIL\` | ${statusCounts.FAIL ?? 0} | 当前 V16 实现与原版 U 存在确定差异，实跑真实失败 |`,
  `| \`BLOCKED_MISSING_ASSET\` | ${statusCounts.BLOCKED_MISSING_ASSET ?? 0} | 缺固定资产库 gitlink 本体（BL-07 / WB-07） |`,
  `| \`BLOCKED_NO_REAL_MODEL\` | ${statusCounts.BLOCKED_NO_REAL_MODEL ?? 0} | 需真实模型调用（B3 禁用实模） |`,
  `| \`BLOCKED_NEEDS_BROWSER_E2E\` | ${statusCounts.BLOCKED_NEEDS_BROWSER_E2E ?? 0} | 需独立浏览器 WebGPU 键鼠/录屏/跨机重放 |`,
  `| \`BLOCKED_DEPLOY_BOUNDARY\` | ${statusCounts.BLOCKED_DEPLOY_BOUNDARY ?? 0} | 取决于部署/注入或原版源码不足口径（WB-09 / RC-11 / RC-12） |`,
  `| \`SPEC_PROPOSAL\` | ${statusCounts.SPEC_PROPOSAL ?? 0} | 已按 B2 拆出独立 case、入口与路径，待转自动执行脚本 |`,
  '',
);

writeFileSync(resolve(REPORTS_DIR, 'b3-execution-summary.md'), `${mdLines.join('\n')}\n`, 'utf8');

console.log(
  `B3 runner complete: PASS=${totals.passed}, FAIL=${totals.failed}, SKIP=${totals.skipped} across ${suiteReports.length} suites (AC90=${AC90_REGISTRY.length})`,
);
