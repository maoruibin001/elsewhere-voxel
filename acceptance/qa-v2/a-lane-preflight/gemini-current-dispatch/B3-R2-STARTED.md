# Elsewhere v2 B3 R2 — 独立验收退回复修（STARTED）

- **状态**: STARTED
- **启动时间**: 2026-12-04T15:25:35-08:00
- **固定基线**: V16 `d85256827169d3d94e91296aeed10276f79b841f`
- **唯一写入目录**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-b3-r2/`
- **复修来源**: `H/acceptance/qa-v2/b3-r1/QA-B3-R2-REQUEST.md`、`QA.md` 与原始读回
- **已知 R2 复修重点**:
  1. 修复 Node v24 `--test` 看见失败却被错误解析为 0/0/0（使用显式 `--test-reporter=tap` 或规范解析器，确保 Node v24 与 Bun 计数严格一致）
  2. 增加候选来源校验（固定 V16 SHA / 产物身份校验）
  3. 修正 M1 两条负例归属（J8/J10）
  4. 修正 QS-02 原版真实枚举 `view_left`
  5. 核实知识检索路由（QS-07）并继续补普通入口与剩余 21 个纯规格项
- **边界承诺**:
  - 仅写入 `H/.runtime-cache/expert-v2-gemini-b3-r2/`
  - 保留 V16 真实失败红灯，不改产品源码、不改 SDK、不改初版/R1 目录
  - 零真实模型，不读留出题或凭证，不碰用户档、原版、端口 29354
