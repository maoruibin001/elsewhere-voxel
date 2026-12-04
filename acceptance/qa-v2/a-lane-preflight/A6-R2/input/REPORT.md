# K0-A6 R2 修复与验收自检报告

- **固定 V16 基线**：`d85256827169d3d94e91296aeed10276f79b841f`
- **权威前置依赖（按应用顺序）**：
  1. **A2 R3（独立交付）**：`H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch`（SHA-256：`ebbb6ff9b8593ca41cd2c6b03425530f015028e0a7fefb42b9f50a7f6e79e865`；亦已实测在 A2 R2 `01bb7436...` 之上可洁净叠加）
  2. **A3 R1（保留脱敏与回执）**：`H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch`（SHA-256：`b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06`）
- **前序 A6 R1 补丁 SHA-256（未覆盖）**：`4d3448e587c6e61961f007a5c7fe77a12e9580680f4148ca67002aa730ac745c`
- **主交付（相对 `V16 + A2 R3 + A3 R1` 补丁，直接替代 A6 R1）**：
  - 路径：`k0-a-metrics/patches/A6-persistent-ledger-R2.patch`
  - SHA-256：`5f4f533dbebebf8fc9e34e0b3c919e21091f6233cf3804524230e304b742be47`
- **对照交付（相对 `A6 R1` 增量补丁，便于审阅 R2 最小变更）**：
  - 路径：`k0-a-metrics/patches/A6-persistent-ledger-R2-over-R1.patch`
  - SHA-256：`3318934c1330af08b593fb74dedde5a1f473db1e98aa7c6292dbd15c402596f9`
- **同树等价性实测**：在两份全新 `git archive d85256827169d3d94e91296aeed10276f79b841f` 隔离副本中，路径 A 依次应用 `A2 R3 + A3 R1 + A6 R2`，路径 B 依次应用 `A2 R3 + A3 R1 + A6 R1 + A6 R2-over-R1`，`diff -ru -x .git` 退出码 `0`（逐字节一致）。
- **独立性说明**：A6 R2 所有输出仅落 `H/.runtime-cache/expert-v2-gemini-a6-r2/`，与 A2 R3 独立，不以 A6 状态阻断 A2 单独复验。
- **真实模型调用次数**：`0`（无凭证读写，未改主工作树源码、固定 SDK、原版或 29354）。

## 一、修复内容摘要

1. **修复 `codex.ts` 全部 12 条 TS 错误与入口 `ReferenceError`**：
   - 将 `runCodexPlan` 中的请求校验及 `model`、`serviceTier`、`reasoningEffort`、`signal`、`imageDigests` 初始化移至 `requestFingerprint` 计算与 `waitForExistingLedgerRequest` 之前，使用 `image?.mode ?? null` 替代未声明的 `imageMode`。
   - 对齐 `runPrivateTurn` 参数列表，传入 `requestFingerprint` 供 `awaitLedgerSlot` 使用，消除参数数量不匹配与作用域缺失错误。
   - 将 `runPrivateTurn` 返回的 `route` 字面量固定为 `kind: 'codex' as const, provider: 'openai' as const`，使缓存回执与 `CodexPlanReceipt` / `LedgerCachedReceipt` 类型严格一致。
   - 普通入口现在会在预留后真正启动合成子进程并完成合成回合，同时完整保留 A3 R1 的线缆脱敏与回执校验。
2. **显式分离「挂起预占 (`pendingReservations`)」与「已真实派发 (`recordedRealCalls`)」，区分派发前与派发后崩溃**：
   - `LedgerSummary` 新增 `pendingReservations` 字段：`call-reserved` 在尚未写入 `call-turn-dispatched` 前不进入 `recordedRealCalls`，但在持有进程存活期间计入硬预算占用（`remainingCalls = max(0, budgetLimit - totalRealCalls - pendingReservations)`），防止跨进程竞态突破硬上限。
   - 新增 `reconcileStalePreTurnReservationsUnlocked`：在 `readLedgerSummary`、`lookupLedgerRequest`、`acquireLedgerSlot` 持锁阶段自动检查无 `call-turn-dispatched` 且未结算的预留记录；若可证明持有进程已终止（有效正整数 `pid` 且 `!isProcessAlive(pid)`），自动追加 `call-released`（`reason: 'pre-turn-process-crashed'`）安全释放预占、恢复可用名额且不计入 `recordedRealCalls`。
   - 对已写入 `call-turn-dispatched` 后崩溃（或缺少有效 `pid` 无法证明未下发）的记录继续 **fail-closed**：保留在 `recordedRealCalls` 与 `unsettledCalls` 中扣减硬预算，原 `requestId` 返回终态错误拒绝重开第二轮，新 `requestId` 在额度用尽时返回 HTTP 429 `MODEL_PLAN_BUDGET_EXHAUSTED`。
3. **保留既有能力与 9+3 回归测试**：
   - 保留历史 18 次 `pending_reconciliation` 种子（不伪造明细）、未知/损坏记录与不可写路径 fail-closed（HTTP 503 `MODEL_PLAN_LEDGER_ERROR`）、硬上限 1000（`1001` 配置期 HTTP 503 `MODEL_PLAN_BAD_CONFIG`）与跨进程/重启同 ID 幂等重放及异载荷 409 冲突。
   - `ledger.test.ts` 保留原 9 项并新增 3 项（活体挂起预占分离、派发前 SIGKILL 崩溃自动释放恢复额度、派发后 SIGKILL 崩溃 fail-closed），且采用无环回端口依赖的真实多进程 worker 调用。

## 二、前后真实退出码与复现指令

| 检查项 | 修复前（`V16 + A2 R3 + A3 R1 + A6 R1`）退出码 | 修复后（`V16 + A2 R3 + A3 R1 + A6 R2`）退出码 | 说明 |
| --- | --- | --- | --- |
| `tsc --noEmit` | `2`（12 条 `codex.ts` 错误） | `0`（0 错误） | 完整补丁栈静态类型检查全通过 |
| `server/mimi-sidecar/ledger.test.ts` | 2 pass / 7 fail（`ReferenceError: Cannot access 'model' before initialization`） | `0`（12/12 通过） | 覆盖原 9 项 + R2 新增 3 项 |
| 全量相关套（`ledger` + `wire-recorder` + `version-guard` + `claude-stream-json`） | — | `0`（36/36 通过） | A2 R3 + A3 R1 + A6 R2 协同全绿 |
| 累计与增量同树等价性 (`diff -ru -x .git`) | — | `0` | 逐字节一致 |

### 独立复现指令

```bash
# 在独立 /private/tmp 干净 V16 (d85256827169d3d94e91296aeed10276f79b841f) 副本中按序应用补丁
git apply --check H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch
git apply H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch
git apply H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a6-r2/k0-a-metrics/patches/A6-persistent-ledger-R2.patch
git apply H/.runtime-cache/expert-v2-gemini-a6-r2/k0-a-metrics/patches/A6-persistent-ledger-R2.patch

# 类型检查与单测（Node v24.14.1 环境）
./node_modules/.bin/tsc --noEmit
node --test --test-reporter=tap server/mimi-sidecar/ledger.test.ts server/mimi-sidecar/wire-recorder.test.ts server/mimi-sidecar/version-guard.test.ts server/mimi-sidecar/claude-stream-json.test.ts
```
