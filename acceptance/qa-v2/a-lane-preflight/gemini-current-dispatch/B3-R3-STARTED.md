# Elsewhere v2 B3 R3 — 最终修复候选身份（STARTED）

- **状态**: STARTED
- **启动时间**: 2026-12-04T15:45:42-08:00
- **固定基线**: V16 `d85256827169d3d94e91296aeed10276f79b841f`
- **唯一写入目录**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-b3-r3/`
- **复修来源**: `H/acceptance/qa-v2/b3-r2/QA-B3-R3-REQUEST.md` 与 `QA-B3-R2.md`
- **核心复修目标**:
  1. 保留 Node v24 与 Bun 一致的测试分布、非零退出码、既有规则红灯与 90×3 逐 AC 持久化证据
  2. 修复候选身份核验（按真正固定 V16 `d85256827169d3d94e91296aeed10276f79b841f` 的 Git 对象/源文件/SDK 摘要绑定，绝不拿 H 脏工作树摘要错拒原样 V16 archive）
  3. 修复 `run-m1-local.ts` 实际 `--stage` 启动前身份核验：启动前拒绝旧 V15 stage、错误候选或冒认 manifest
  4. 修复历史基线证据校验：历史证明缺失或被伪造时必须失败，不得借用或放行伪历史
  5. 保留可复验的正负例与 R2→R3 unified patch
- **边界承诺**:
  - 仅写入 `H/.runtime-cache/expert-v2-gemini-b3-r3/`
  - 0 真实模型调用，不读凭证、留出题、用户档，不改产品、SDK、原版或 29354，不 push
