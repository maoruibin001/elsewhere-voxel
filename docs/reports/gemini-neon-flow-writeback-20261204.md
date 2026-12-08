# Neon Task 本机写回核验（2026-12-04）

- 核验标记：`EW-NEON-FLOW-LOCAL-1204`
- 读取来源：`H/docs/reports/QA-model-generation-experience.md`
- 实际观察到的候选基线：
  - 体素 P0 工作快照提交：`0e94d881886be1e172a85133db95f347e78d19ea`（原版 UE 5.8 源码检视头：`a4b6489`）
  - 同日返修复验候选：`H/.runtime-cache/qa-parallel-retest.mOPUVX/.runtime-cache/sdk-stage-tnvmEo`
  - 原版交互与规划冻结复验最新试玩候选（`http://127.0.0.1:29354/`）：`H/.runtime-cache/qa-startup-model-bar.OzmJtt/.runtime-cache/sdk-stage-4AXQ7A`（默认 `gpt-6.2-sol` / `medium` / `priority` Fast，等待可动与真实飞机已合入）
- 本轮独立隔离副本与可应用补丁（未修改任何 `H` tracked 文件、线上端口、`main` 或 SDK）：
  - 独立隔离副本：`H/.runtime-cache/gemini-real-stage-loop`（基于 `qa-startup-model-bar.OzmJtt` 复制）
  - 可应用补丁：`H/.runtime-cache/gemini-real-stage-loop/real-stage-streaming.patch`（7 个文件，552 行，已通过 `patch -p1 --dry-run`，`EXIT=0`）
- 真实阶段改进摘要（填补从真模型启动到有效粗框与首施工的交互盲区）：
  1. `codex.ts` → `handler.ts` → `client.ts` 新增 `plan-stage` NDJSON 真实阶段流：按实际 Codex app-server 事件推送 `turn-started`（带实测模型/思考强度/Fast 路由）、`reasoning`、`drafting`（首个 `item/agentMessage/delta`），并在 `coarse-plan` 验证通过后继续扫描流式输出，逐个校验已完成的 `grid-box-v1` 构件并推送 `module-streamed`（`moduleId`、`completedModules`/`totalModules`）。
  2. `game.mjs` 接入 `onPlanStage`：等待期间实时刷新 `modelStatus` 与粗框阶段的 `constructionStatus`（零假进度、零本地伪造），并在 `timingSample` 与 `modelAuditLog` 中补充 `tModelTurnStartMs`、`tModelReasoningMs`、`tModelFirstDeltaMs`、`tFirstStreamedModuleMs`、`streamedModulesCount`，与 `t2CoarseMs`、`t2FirstBuildMs`、`t2ReadyMs` 及首次 WebGPU 绘制严格分段。
  3. `handler.test.ts` 新增 `structured-stream-stages` 端到端夹具回归测试，断言 `turn-started → reasoning → drafting → coarse-plan → module-streamed(1/2)` 均在 `turn/completed` 之前按序送达。
- 本机执行环境说明：
  - `H/.git` 指向 Connected Folder 之外的 `/Users/maoruibin/extensions/github/elsewhere-voxel/.git/worktrees/H`，`git rev-parse HEAD` 返回 `fatal: not a git repository`。
  - 沙箱 shell 中未暴露本机 `node`/`npx`（`NODE_BIN=NOT_FOUND`），因此尚未在此会话内运行 `tsc --noEmit`、`check-boundaries.ts` 与 `node --test server/mimi-sidecar/handler.test.ts`；需在本机带 Node 22 的终端中执行验证。
