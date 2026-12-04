/**
 * Elsewhere v2 B3 — 90 项规格可执行用例状态与元信息定义
 * 固定基线：V16 d85256827169d3d94e91296aeed10276f79b841f
 */

export const PINNED_V16_SHA = 'd85256827169d3d94e91296aeed10276f79b841f';
export const PINNED_U_SHA = '537c21ccd68c38a714bd0c253504612e204e5a9d';
export const PINNED_R_SHA = '1750eb9f367fd1536390d43899c444d0eb1bb671';
export const PINNED_ASSETS_GITLINK = '1ca9e3b0d73597cbd375237a03bd193a404c3a35';

/**
 * 严格区分通过、真实产品差异失败、以及独立阻塞/规格建议状态：
 * - PASS: 在 V16 上实跑通过（仅代表本用例覆盖的子规格，不自动等同完整普通入口签收）
 * - FAIL: 当前 V16 产品实现与原版 U 规格存在确定差异，用例必须真实失败
 * - BLOCKED_MISSING_ASSET: 缺失固定私有资产库（gitlink 1ca9e3b0...）本体，无法验证
 * - BLOCKED_NO_REAL_MODEL: 需真实模型调用（本轮 B3 禁止使用真实模型）
 * - BLOCKED_NEEDS_BROWSER_E2E: 需独立浏览器有头/无头键鼠运行、WebGPU 录屏或跨机重放
 * - BLOCKED_DEPLOY_BOUNDARY: 取决于部署/注入模式边界（如 WB-09 legacy handler）或原版源码不足
 * - SPEC_PROPOSAL: 已按 B2 拆出独立 case、正常入口与预期/实际路径，尚属规格建议、待补齐自动驱动脚本
 */
export type B3CaseStatus =
  | 'PASS'
  | 'FAIL'
  | 'BLOCKED_MISSING_ASSET'
  | 'BLOCKED_NO_REAL_MODEL'
  | 'BLOCKED_NEEDS_BROWSER_E2E'
  | 'BLOCKED_DEPLOY_BOUNDARY'
  | 'SPEC_PROPOSAL';

export type B3Readiness = 'EXECUTABLE_TS' | 'EXECUTABLE_BROWSER_REUSE' | 'SPEC_PROPOSAL';

export interface B3CaseRecord {
  readonly id: string;
  readonly group: string;
  readonly title: string;
  readonly readiness: B3Readiness;
  readonly expectedStatusOnV16: B3CaseStatus;
  readonly normalEntry: string;
  readonly expectedOutputPath: string;
  readonly actualOutputPath: string;
  readonly uSourceRef: string;
  readonly v16SourceRef?: string;
  readonly executableCaseFile?: string;
  readonly specNotes: string;
  readonly negativeCases: readonly string[];
}

export function formatBlockedNote(status: Exclude<B3CaseStatus, 'PASS' | 'FAIL'>, reason: string): string {
  return `[${status}] ${reason}`;
}
