# K0-A2 R1 — STARTED

- **Task**: Elsewhere v2 K0-A2 R1（修复三条真实验收反例）
- **Baseline**: `d85256827169d3d94e91296aeed10276f79b841f`
- **Previous Patch SHA-256**: `c89be162548386a71d1dd125f8f576270f2eb66dc21efb4f5713d1495e68de57`
- **Output Root**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-a2-r1/`
- **Started At**: `2026-12-04T14:35:00-08:00`
- **Constraints Confirmed**:
  - 仅写入 `H/.runtime-cache/expert-v2-gemini-a2-r1/` 及自身临时独立副本，不修改 `H` 产品代码、固定 SDK、原版、玩家存档、端口 29354 或并行 A 现有补丁（不覆盖已核查的 A2 原版及 A3/A6）。
  - 不读取凭证、不读取留出题、真实模型调用 0。
  - 修复三条真实负例：标准无可选 pin 环境变量启动时仍钉死 Codex CLI `0.173.0`；CLI 报告 `0.173.0.1` 必须拒绝；`initialize` user agent 独立报告 `0.173.0.1` 必须拒绝；精确版 `0.173.0` 应通过；并明确/校验 484 份 schema 资产绑定。
