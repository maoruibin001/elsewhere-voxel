# Elsewhere v2 · K0-A4 / K0-A5 R2 复修交付说明

- **固定 V16 基线**：`d85256827169d3d94e91296aeed10276f79b841f`（只读 `git archive` 自 `EXPERT-v2-Gemini-A`）
- **独立输出目录**：`H/.runtime-cache/expert-v2-gemini-a4-a5-r2/`（已先落 `STARTED.md`）
- **真实模型调用次数**：`0`（全部使用本地合成 fixture；未触碰固定 SDK、主工作树源码、`integration`、原版、29354、凭证、留出题、用户档或下层补丁；未做 `git push`，不认领合入）

## 一、精确依赖栈、输入 SHA-256 与可应用顺序

两份 R2 补丁分别独立提交，在全新临时 `git archive d85256827169d3d94e91296aeed10276f79b841f` 副本中均实测通过以下两种叠包顺序（`git apply --check`、`git apply`、`git diff --check` 全部退出码 `0`）：

| 顺序 | 补丁 | 路径 | SHA-256 | 说明 |
| --- | --- | --- | --- | --- |
| 0 | 基线 | V16 `d85256827169d3d94e91296aeed10276f79b841f` | — | 固定源码基线 |
| 1 | A2 R3（下层候审，未改动） | `H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch` | `ebbb6ff9b8593ca41cd2c6b03425530f015028e0a7fefb42b9f50a7f6e79e865` | 其它工单产出，不替其认领终验通过 |
| 2 | A3 R1（下层候审，未改动） | `H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch` | `b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06` | 其它工单产出，不替其认领终验通过 |
| 3 | A6 R2（推荐联调栈，未改动）<br>或 A6 R1（仅验证可叠） | `H/.runtime-cache/expert-v2-gemini-a6-r2/k0-a-metrics/patches/A6-persistent-ledger-R2.patch`<br>`H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A6-persistent-ledger-R1.patch` | `5f4f533dbebebf8fc9e34e0b3c919e21091f6233cf3804524230e304b742be47`<br>`4d3448e587c6e61961f007a5c7fe77a12e9580680f4148ca67002aa730ac745c` | 联调真实 `runCodexPlan` / 正式 stage 请使用 `A6 R2`；`A6 R1` 存在独立 TDZ 502，不可将其当作 A4/A5 反例通过 |
| 4 | **A4 R2（本轮交付）** | `H/.runtime-cache/expert-v2-gemini-a4-a5-r2/k0-a-metrics/patches/A4-replay-provider-R2.patch` | `cf9227ad91e5b3a1c977815fd0be1195b0522d19be299e36f9303854a6bbfd44` | 相对 `V16 + A2 R3 + A3 R1 + A6 R2`（亦兼容 `A6 R1`） |
| 5 | **A5 R2（本轮交付）** | `H/.runtime-cache/expert-v2-gemini-a4-a5-r2/k0-a-metrics/patches/A5-turn-trace-R2.patch` | `822a7bc48e6750f0a0e5c34afcbeb1a240b3e9ef7eef089fbab4ab06215d5726` | 相对 `V16 + A2 R3 + A3 R1 + A6 R2 + A4 R2` |

## 二、A4 R2 修复点（对照 R1 退回项）

1. **缺回合/线程标识严格拒绝（`server/mimi-sidecar/replay-provider.ts`）**：
   - 当 `expected.threadId` 或 `expected.turnId` 已知时，若 `final_answer` 缺失 `threadId` 或 `turnId`，立即报告 `missing-identity-on-final-answer` 且不计入 `sawFinalAgentMessage`；若 `turn/completed` 缺失 `threadId` 或 `turn.id`，立即报告 `missing-identity-on-terminal` 且不计入有效终态（同时触发 `truncated-missing-turn-completed`）。
   - 完整保留纯 `commentary`、异轮 `final_answer`/终态、`failed` 非完成终态、重复终态、逆序、截断与迟包诊断。
2. **拒绝无来源、缺方法与不匹配 RPC（`tools/metrics/replay-codex-bin.ts` & `server/mimi-sidecar/config.ts`）**：
   - 客户端请求缺失 `method`（如 `{ id: 204 }`）时，拒绝并返回 `-32600` (`replay-rpc-missing-method`)，绝不消费 `account/read` 响应。
   - 录制中某 `codex->client` 响应缺失对应 `client->codex` 请求来源（`responseForMethod` 为空）时，runner 拒绝并返回 `-32603` (`replay-rpc-missing-source-method`)，绝不将其发给 `thread/start` 或其他方法；同时 `config.ts` 的 `validateWireRecordingSourceIntegrity` 在配置期即全量扫描录制文件，遇孤立响应直接抛出 `503 MODEL_PLAN_BAD_CONFIG`。
   - 未知/错序方法仍返回 `-32601` (`replay-rpc-method-mismatch`)，不推进游标，后续合法 `account/read` 仍可继续。
3. **严格校验嵌套注入选项（`server/mimi-sidecar/config.ts` & `replay-provider.ts`）**：
   - 对 `reorder`（仅允许 `swapIndices: [a, b]` 且两项为不同非负整数）、`lateDelay`（非负整数 `index` + 非负有限数 `extraDelayMs`）、`latePostTerminal`（非负有限数 `delayMs` + 对象 `packet`）、`truncateAfterCount`（非负整数）、`truncateBeforeMethod`（非空字符串）与 `speedMultiplier`（非负有限数）逐项校验，配置期即拒绝 `reorder: {}` 等非法嵌套值（`503 MODEL_PLAN_BAD_CONFIG`）。
4. **独立机制测试与 A6 联调分离**：
   - `server/mimi-sidecar/replay-provider.test.ts` 改为不依赖 `runCodexPlan`/A6 的独立合成 runner 机制单测；`server/mimi-sidecar/replay-provider-e2e.test.ts` 单独承接真实 `runCodexPlan` + A6 联调验证。

## 三、A5 R2 修复点（对照 R1 退回项）

1. **修复 `src/command/planner/client.test.ts` 类型回退与 3 条既有客户端回归**：
   - 用括号平衡定位精确将 `traceHeaders` 作为 `Response.json(body, traceHeaders)` 的第二参数（并对 502 错误响应使用 `{ status: 502, ...traceHeaders }`），彻底消除 R1 在 `client.test.ts:102,155` 引入的 TS2554 / TS2769 及 query、材质澄清、502 错误 3 条用例误拦截，保留全部原有断言与覆盖。
2. **严格拒绝内层异轮、缺 summary ID、缺 wire 终态与缺浏览器结束标记（`tools/metrics/turn-trace.ts`）**：
   - 逐条检查全部 `rpc-message` 内层 `params.threadId`/`params.turnId`/`params.turn.id`/`result.thread.id`/`result.turn.id`，发现异轮立即报 `wire-inner-identity-mismatch` 并置 `complete: false`。
   - 强制校验 `summary.receipt.threadId` 与 `summary.receipt.turnId` 非空（缺任一项报 `wire-summary-identity-missing`）。
   - 强制校验 wire 中存在匹配目标 `threadId`/`turnId` 的 `turn/completed`（且 `outcome === 'ok'` 时 `status === 'completed'`，否则报 `wire-terminal-missing` / `wire-terminal-status-mismatch`）。
   - 强制校验浏览器 marks 同时具备开始标记（`submit` / `client-request-start`）与结束标记（`client-response-end` / `finalized`），仅有开始标记报 `browser-marks-incomplete`。
3. **冲突时钟锚因果校核与实测不确定度（`tools/metrics/turn-trace.ts`）**：
   - 校核 `browserStart <= sidecarReceive`、`sidecarReceive <= codexStart`、`codexStart <= sidecarEnd` 及 `sidecarEnd <= browserEnd`（容忍同机抖动 `50 ms`）；如将浏览器时间原点偏置 `+30s`，直接报 `clock-anchor-causal-contradiction`（`severity: 'error'`），输出 `synchronized: false`、`method: 'contradictory-clock-anchors'`、`crossSegmentTimingAllowed: false`、`uncertaintyMs: null`、`complete: false`。
   - 因果一致时按 `iso-ms-quantization + observed-causal-slack` 计算可支撑不确定度，不再硬编码未校准常量；缺锚点保持 `synchronized: false`、`crossSegmentTimingAllowed: false`。
4. **官方 stage `serve.mjs` + `#command` 真实浏览器抓轨工具（`tools/metrics/capture-browser-turn-trace.mjs`）**：
   - 改用正式 stage 目录的 `<stage>/serve.mjs`（`createStageServer(stageDir)`），自动完成 `@@IMPORTS@@` 替换与 `/sdk/`、`/modules/` 挂载，并在抓轨前预检根 HTML 不含 `@@IMPORTS@@` 且包含 `<input id="command"`。
   - 移除任意文本框回退，严格定位官方普通 composer `#command`（可访问名「世界指令」）与 `#send`，等待二者可用后提交自然造物请求并等待同回合 `submit` + `finalized` 标记，落盘 `browser-turn-trace.snapshot.json`、`browser-turn-trace.merged.json`、`browser-turn-trace.chrome.json`。
5. **独立传输验证与 A6 联调分离**：
   - `tools/metrics/turn-trace.test.ts` 覆盖全部 9 类合并正反例及不依赖 A6 的真实 `requestModelPlan` loopback HTTP 响应头/写盘失败测试；`tools/metrics/turn-trace-e2e.test.ts` 单独承接 `createModelPlanHandler` + A6 联调。

## 四、本沙箱实测结果与独立 QA 实跑命令

### 本沙箱已实测（退出码记录）
- `git apply --check` + `git apply`（栈 1：`V16 + A2 R3 + A3 R1 + A6 R1 + A4 R2 + A5 R2`）：**exit 0**
- `git apply --check` + `git apply`（栈 2：`V16 + A2 R3 + A3 R1 + A6 R2 + A4 R2 + A5 R2`）：**exit 0**
- `git diff --check`（上述两套全栈）：**exit 0**
- Python 静态相对导入 + `client.test.ts` 调用点核验（17 个 `.ts`/`.mjs` 文件）：**exit 0**

### 仅独立 QA 环境可运行（当前沙箱无 `node` / Chromium / loopback / 主仓 SDK 访问权限）
请在独立 QA 环境（Node `v24.14.1` + Playwright + 固定 SDK）执行以下分阶段命令：

```bash
# 0. 在干净 V16 (d85256827169d3d94e91296aeed10276f79b841f) 隔离目录按顺序合入
git apply --check H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch && git apply H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch && git apply H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a6-r2/k0-a-metrics/patches/A6-persistent-ledger-R2.patch && git apply H/.runtime-cache/expert-v2-gemini-a6-r2/k0-a-metrics/patches/A6-persistent-ledger-R2.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a4-a5-r2/k0-a-metrics/patches/A4-replay-provider-R2.patch && git apply H/.runtime-cache/expert-v2-gemini-a4-a5-r2/k0-a-metrics/patches/A4-replay-provider-R2.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a4-a5-r2/k0-a-metrics/patches/A5-turn-trace-R2.patch && git apply H/.runtime-cache/expert-v2-gemini-a4-a5-r2/k0-a-metrics/patches/A5-turn-trace-R2.patch

# 1. 类型检查
./node_modules/.bin/tsc --noEmit

# 2. A6-独立传输与机制验证（0 真模型）
node --test --test-reporter=tap server/mimi-sidecar/replay-provider.test.ts
node --test --test-reporter=tap tools/metrics/turn-trace.test.ts
node --test --test-reporter=tap src/command/planner/client.test.ts src/command/planner/index.test.ts src/command/planner/teleport-candidate.test.ts src/command/planner/water-candidate.test.ts

# 3. 与修复后 A6 R2 的端到端联调（0 真模型）
node --test --test-reporter=tap server/mimi-sidecar/replay-provider-e2e.test.ts tools/metrics/turn-trace-e2e.test.ts

# 4. 官方 stage + 普通 #command 入口真实浏览器 Chrome trace 采集（0 真模型）
node tools/build/stage.ts <隔离stage输出目录>
node tools/metrics/capture-browser-turn-trace.mjs \
  --stage <隔离stage输出目录> \
  --out <隔离浏览器trace输出目录> \
  --prompt "把门涂成蓝色"
```
