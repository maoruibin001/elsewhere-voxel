# K0-A 基线度量开发启动确认

- **实际 pwd**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/EXPERT-v2-Gemini-A`
- **git rev-parse HEAD**: `d85256827169d3d94e91296aeed10276f79b841f`
- **基线版本**: V16 (`d852568`)
- **固定协议 schema 包**: `codex-app-server-0.173.0-schema.tar.gz`
- **启动时间**: `2026-12-04T14:23:13-08:00`
- **范围与约束**:
  - 优先交付 A2（版本失配拒开真实回合）、A3（逐条脱敏原始 RPC 线路）、A6（持久跨进程账本，历史 18 次标待对账），再推进 A4（回放异常）与 A5（三段 trace）。
  - 仅在独立目录与可单独应用的 patch 交付产品改动，K0 封存前不直接改动正式追踪源码或运行中服务。
  - 真实调用 0，不读留出题、凭证与用户存档，不运行原版，不 push。
