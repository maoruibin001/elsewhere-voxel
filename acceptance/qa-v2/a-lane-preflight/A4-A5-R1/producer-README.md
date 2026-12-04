# Elsewhere v2 K0-A4 / K0-A5 R1 复修交付说明

- **固定 V16 基线提交**：`d85256827169d3d94e91296aeed10276f79b841f`（只读 `git archive` 自 `EXPERT-v2-Gemini-A`）
- **输出目录**：`H/.runtime-cache/expert-v2-gemini-a4-a5-r1/`（另立隔离目录，已先写 `STARTED`）
- **真实模型调用次数**：`0`（仅使用本地合成 fixture 与隔离回放配置；未读取真实凭证或留出题；未修改 `H` 正式源码、固定 SDK、原版 A4/A5 补丁、下层 `A2 R2`/`A3 R1`/`A6 R1` 补丁、29354 线上试玩或玩家存档）

## 一、相对基线、合入顺序与下层栈声明

两份 R1 补丁分别独立提交，基于干净的 V16 `d85256827169d3d94e91296aeed10276f79b841f` 按以下严格顺序叠加（已在全新临时 `git archive` 副本中逐笔通过 `git apply --check`、`git apply` 与 `git diff --check`）：

| 顺序 | 补丁 | 路径 | SHA-256 | 状态说明 |
| --- | --- | --- | --- | --- |
| 0 | 基线源码 | V16 `d85256827169d3d94e91296aeed10276f79b841f` | — | 固定基线 |
| 1 | A2 R2（下层候审，未修改） | `H/.runtime-cache/expert-v2-gemini-a2-r2/k0-a-metrics/patches/A2-codex-version-guard-R2.patch` | `01bb7436a777b889aa3ac8fb13a3ecc1ce6203a489369528153c6f87e655f1bd` | 其它 Task 产出，**尚未经独立 QA 终验签收**，本轮不视作已通过 |
| 2 | A3 R1（下层候审，未修改） | `H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch` | `b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06` | 其它 Task 产出，**尚未经独立 QA 终验签收**，本轮不视作已通过 |
| 3 | A6 R1（下层候审，未修改） | `H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A6-persistent-ledger-R1.patch` | `4d3448e587c6e61961f007a5c7fe77a12e9580680f4148ca67002aa730ac745c` | 其它 Task 产出，**尚未经独立 QA 终验签收**（注：静态阅读发现其 `codex.ts:112-135` 在 `model`/`serviceTier`/`signal` 声明前引用了这些变量，且引用未定义标识符 `imageMode`；本轮严格遵守“不改下层补丁”原则未触碰该处，需由 A6 工单或 QA 留意） |
| 4 | **A4 R1（本轮交付）** | `H/.runtime-cache/expert-v2-gemini-a4-a5-r1/k0-a-metrics/patches/A4-replay-provider-R1.patch` | `c66c686038ab7fbaebe12dccf5f0f410b21070eef13b1ec32bec5967cb0fdc72` | 独立提交，相对 `V16 + A2 R2 + A3 R1 + A6 R1` |
| 5 | **A5 R1（本轮交付）** | `H/.runtime-cache/expert-v2-gemini-a4-a5-r1/k0-a-metrics/patches/A5-turn-trace-R1.patch` | `ba5c6cbfa4817d50545decfedcded516ad1238de827d1bf1b8c5bfc39934b118` | 独立提交，相对 `V16 + A2 R2 + A3 R1 + A6 R1 + A4 R1` |

> 说明：在 `A2 R1` 上叠加 `A4 R1` 时，`config.ts` 第 1 行因 `A2 R2` 与 `A2 R1` 的 `import` 差异不兼容；请按上表基于 `A2 R2` 顺序合入。

## 二、A4 R1 修复摘要（`A4-replay-provider-R1.patch`）

涉及文件：`server/mimi-sidecar/config.ts`、`server/mimi-sidecar/version-guard.ts`、`server/mimi-sidecar/codex.ts`、`server/mimi-sidecar/replay-provider.ts`、`server/mimi-sidecar/replay-provider.test.ts`、`tools/metrics/replay-codex-bin.ts`。

1. **修复 `runCodexPlan` STDIO 回放 503（不扩大子进程环境白名单）**：
   - `config.ts` 新增 `ValidatedReplayConfig` 与 `readValidatedReplayConfig(env)`：仅当显式配置 `EW_MIMI_REPLAY_*` 时生效，强制校验 `EW_MIMI_REPLAY_FILE` 为绝对路径、可读普通 `.jsonl` 文件、文件名不含 `auth`/`credential`/`secret` 且首行是合法 `turn-header` 或 `rpc-message` JSON；强制白名单校验 `EW_MIMI_REPLAY_OPTIONS` 仅允许 6 个回放键（`speedMultiplier`、`truncateAfterCount`、`truncateBeforeMethod`、`reorder`、`lateDelay`、`latePostTerminal`）且 `speedMultiplier >= 0`；强制校验 `EW_MIMI_REPLAY_VERSION` 为精确 SemVer。任意非法配置均 fail-closed 返回 `503 MODEL_PLAN_BAD_CONFIG`。
   - `version-guard.ts` 与 `codex.ts` 保持原有极小环境白名单不变，仅在调用方显式传入已校验的 `config.replay` 时，向 `--version` 探针与 STDIO 子进程传递受限的 `EW_MIMI_REPLAY_FILE` / `EW_MIMI_REPLAY_OPTIONS` / `EW_MIMI_REPLAY_VERSION`，绝不放行任意环境变量、凭证或外部文件。
2. **严格 RPC 方法对应**：
   - `replay-provider.ts` 的 `buildReplaySchedule` 从录制 `client->codex` 行建立 `id -> method` 映射，并在每个响应包上标注 `responseForMethod`（`reorder` 同步保留）。
   - `tools/metrics/replay-codex-bin.ts` 在响应客户端 RPC 请求前严格核对 `expectedMethod === method`；若客户端在 `initialize` 后误发 `thread/start` 而录制期望 `account/read`，绝不把 `account/read` 的响应改写 ID 返回，而是保留游标并返回明确 JSON-RPC 错误（`code: -32601`、`data.kind: 'replay-rpc-method-mismatch'`）。
3. **对齐 `codex.ts` 语义的异轮/失败终态/缺 final 检测**：
   - `detectReplayAnomalies` 推断或接收目标 `(threadId, turnId)`，按与 `codex.ts` 一致的规则校验：仅 `phase === null || phase === 'final_answer'` 且匹配目标 `threadId`/`turnId` 的 `agentMessage` 才计为有效终答；纯 `commentary` 触发 `truncated-missing-final-answer`；异轮 `final_answer` 触发 `foreign-turn-final-answer`；异轮 `turn/completed` 触发 `foreign-turn-terminal`；`status !== 'completed'`（如 `failed`）触发 `non-completed-terminal`；同时完整保留 `truncated-missing-turn-completed`、`out-of-order-completed-before-message`、`late-post-terminal-packet` 与 `duplicate-terminal` 断言。
4. **参数回归覆盖**：`replay-provider.test.ts` 保留 0 真模型及合成 fixture，新增对 2×/0.5× 变速、`truncateAfterCount`/`truncateBeforeMethod`、`reorder`、`lateDelay`、`latePostTerminal`、非法凭证路径拒绝、严格 RPC 方法失配拒绝与三类终态反例的断言。

## 三、A5 R1 修复摘要（`A5-turn-trace-R1.patch`）

涉及文件：`game.mjs`、`server/mimi-sidecar/handler.ts`、`src/command/planner/client.ts`、`src/command/planner/client.test.ts`、`src/command/planner/index.test.ts`、`src/command/planner/teleport-candidate.test.ts`、`src/command/planner/water-candidate.test.ts`、`tools/metrics/turn-trace.ts`、`tools/metrics/turn-trace.test.ts`、`tools/metrics/capture-browser-turn-trace.mjs`。

1. **客户端严格校验响应 `X-Elsewhere-Trace-Id` 头**：
   - `client.ts` 在收到 HTTP 响应后立即检查 `x-elsewhere-trace-id`：缺失或与当前 `requestId` 不一致时立刻取消响应体、记录 `client-trace-header-mismatch` 标记，并返回 `{ ok: false, requestId, code: 'MODEL_PLAN_TRACE_MISMATCH', message }`，绝不将篡改或缺失 trace 头的响应当成成功。
   - `handler.ts` 在正常响应、NDJSON 流响应及解析出 `requestId` 后的错误响应均统一回显 `X-Elsewhere-Trace-Id`；同步更新既有 `src/command/planner/*.test.ts` mock 响应头以保持回归一致。
2. **禁止静默吞掉 sidecar trace 落盘失败**：
   - `handler.ts` 的 `appendSidecarTrace` 不再吞掉异常：写入失败或 `EW_MIMI_TRACE_LOG_PATH` 非绝对路径时向 `stderr` 输出脱敏诊断，并在非流式响应附加 `X-Elsewhere-Trace-Status: write-failed`（NDJSON 流式响应在 `final` 前发出 `{ kind: 'trace-diagnostic', ok: false, code: 'MODEL_PLAN_TRACE_WRITE_FAILED' }`），客户端记录 `sidecar-trace-write-failed` 标记，`mergeTurnTrace` 绝不生成 `complete: true`。
3. **严格逐项核对异轮合并（消除 `OR` 漏洞）**：
   - `tools/metrics/turn-trace.ts` 的 `mergeTurnTrace` 改为逐项校验浏览器 marks、sidecar `traceId`/`requestId`、wire `header`、`summary` 及**全部** `rpc-message` 的 `traceId`，并交叉核对 sidecar 与 wire 的 `threadId`/`turnId`。任意不匹配均写入 `diagnostics` 并强制 `complete: false`、`linkedSegments.codex: false`，绝不把“本轮 header + 异轮 summary/messages”拼接成成功。
4. **三时钟锚点与诚实对时声明**：
   - 浏览器（`game.mjs` 新增 `window.elsewhereTurnTraceSnapshot(traceId)` 与每条 mark 的 `epochMs`）、sidecar（`handler.ts` 写入 `receivedEpochMs`、`settledEpochMs`、`timeOriginEpochMs`、`receivedMonoMs`）与 Codex wire（沿用 A3 `header.startedAtIso` + `tMs`）提供三段墙钟锚点。
   - `mergeTurnTrace` 计算统一时间根 `rootEpochMs = min(browser, sidecar, codex)` 与不确定度 `uncertaintyMs: 2`（`same-host-wall-epoch-anchor`），`toChromeTraceEvents` 按同一时间根输出三段 `ts`（微秒）及 `process_name` 元数据；若任一段缺少锚点，则显式声明 `synchronized: false`、`crossSegmentTimingAllowed: false`，禁止从重叠 `ts` 计算跨段耗时。
5. **独立普通浏览器入口抓轨工具**：
   - 新增 `tools/metrics/capture-browser-turn-trace.mjs`，通过本地 loopback 启动真实普通体素入口（`index.html` + staged 资源 + 合成/回放 Codex fixture，0 真模型），用 Playwright/Chromium 在普通 UI 输入框提交自然造物指令，抓回真实浏览器 `window.elsewhereTurnTraceSnapshot`、sidecar 日志与 wire 日志并导出 Chrome trace JSON。

## 四、沙箱实测边界与独立 QA 复验命令

- **本沙箱已完成核验**：
  - 全新 V16 `git archive` 上按 `A2 R2 -> A3 R1 -> A6 R1 -> A4 R1 -> A5 R1` 逐笔 `git apply --check`、`git apply`、`git diff --check` 全部通过。
  - Python 静态导入路径核验覆盖全部 16 个新增/改动文件（仅 `game.mjs` 原有两处编译后 `.js` 路径为构建期产物）。
  - `SHA256SUMS` 已落盘于本目录。
- **本沙箱未执行项（由独立 QA 实跑）**：当前沙箱无 `node`（`~/.nvm` 不在连接目录）、无 Chromium、无 loopback 权限，因此未虚构任何 Node 单测或浏览器实跑结果。请在独立 QA 环境（Node `v24.14.1` + Playwright + 完整 SDK）执行以下命令：

```bash
# 1. 在干净的 V16 (d85256827169d3d94e91296aeed10276f79b841f) 隔离目录按顺序合入补丁
git apply --check H/.runtime-cache/expert-v2-gemini-a2-r2/k0-a-metrics/patches/A2-codex-version-guard-R2.patch && git apply H/.runtime-cache/expert-v2-gemini-a2-r2/k0-a-metrics/patches/A2-codex-version-guard-R2.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch && git apply H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A6-persistent-ledger-R1.patch && git apply H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A6-persistent-ledger-R1.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a4-a5-r1/k0-a-metrics/patches/A4-replay-provider-R1.patch && git apply H/.runtime-cache/expert-v2-gemini-a4-a5-r1/k0-a-metrics/patches/A4-replay-provider-R1.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a4-a5-r1/k0-a-metrics/patches/A5-turn-trace-R1.patch && git apply H/.runtime-cache/expert-v2-gemini-a4-a5-r1/k0-a-metrics/patches/A5-turn-trace-R1.patch

# 2. 运行 A4 / A5 定向测试与客户端回归测试（0 真模型）
node --test --test-reporter=tap server/mimi-sidecar/replay-provider.test.ts
node --test --test-reporter=tap tools/metrics/turn-trace.test.ts
node --test --test-reporter=tap src/command/planner/client.test.ts src/command/planner/index.test.ts src/command/planner/teleport-candidate.test.ts src/command/planner/water-candidate.test.ts

# 3. 运行独立 QA 探针（隔离输出目录）
node H/acceptance/qa-v2/a-lane-preflight/A4-A5-initial/qa-a4-a5.mjs <隔离源码目录> <隔离QA输出目录>

# 4. 普通浏览器入口真实 Chrome trace 采集复现命令（先打包普通入口，再运行浏览器抓轨，0 真模型）
npm run build
node tools/metrics/capture-browser-turn-trace.mjs \
  --dist dist \
  --out <隔离浏览器trace输出目录> \
  --prompt "把门涂成蓝色"
# 产出：<隔离浏览器trace输出目录>/browser-turn-trace.chrome.json 与 browser-turn-trace.merged.json
```
