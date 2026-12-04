# K0-A6 R2 — STARTED

- **Task**: Elsewhere v2 K0-A6 R2（修复普通入口变量初始化/作用域/类型与子进程启动、显式区分派发前与派发后崩溃、保留持久去重与硬预算及 A3 R1 脱敏回执）
- **Baseline (V16)**: `d85256827169d3d94e91296aeed10276f79b841f`
- **Authoritative Dependencies**:
  - A2 R3（独立产出，同时验证与 A2 R3 + A3 R1 叠加兼容）
  - A3 R1 (`b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06`)
- **Previous A6 R1 Patch SHA-256**: `4d3448e587c6e61961f007a5c7fe77a12e9580680f4148ca67002aa730ac745c`
- **Request**: `H/acceptance/qa-v2/a-lane-preflight/QA-A2-R3-A6-R2-REQUEST.md`
- **Output Root**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-a6-r2/`
- **Started At**: `2026-12-04T15:08:00-08:00`
- **Constraints Confirmed**:
  - 仅写入 `H/.runtime-cache/expert-v2-gemini-a6-r2/` 及独立 `/tmp` 副本；不覆盖 R1，不动 `H` 正式源码、固定 SDK、原版、29354、留出题或凭证。
  - 与 A2 R3 输出完全独立，不以 A6 状态阻断 A2 单独复验。
  - 0 次真实模型调用，不做 `git push`，不认领合入。
