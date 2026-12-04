# Elsewhere v2 B3 R1 — 复修（STARTED）

- **状态**: STARTED
- **启动时间**: 2026-12-04T15:11:08-08:00
- **固定基线**: V16 `d85256827169d3d94e91296aeed10276f79b841f`
- **唯一写入目录**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-b3-r1/`
- **复修来源**: `H/acceptance/qa-v2/b3-initial/QA-B3-R1-REQUEST.md`、`README.md`、`commands.txt`、`coverage-90.tsv`
- **核心复修目标**:
  1. 聚合器真实失败时返回非零退出码（exitCode = 1），不把跳过/诊断子集/规格登记误报为正式通过
  2. 逐 AC（全部 90 项）真实持久化写入预期（expected）、实际（actual）与原始证据（raw evidence）文件
  3. 浏览器 M1 wrapper 自带或正确解析固定 V16 helper，确保隔离普通 M1 9 步可真实直接跑通
  4. 修复具体用例细节：RC-02 补相邻部件重名用例；BE-05 使用原版规定的有效 return 函数体；WB-08 增加真实普通录制证据；FX-02/FX-05/TX-03/AI-03 保留真实失败与阻塞分层
  5. 在保住真实 M1 与已有 13 入口切片证据基础上，按 M1/M2 尽量新增更多可执行的 TypeScript AC 用例并落补丁（diff patch）供 Codex 复验
- **边界承诺**:
  - 仅写入 `H/.runtime-cache/expert-v2-gemini-b3-r1/`，不修改正式产品代码、不修改初版 `expert-v2-gemini-b3/`
  - 不碰用户现场、凭证、留出题、SDK、原版二进制、端口 29354；0 真实模型调用
