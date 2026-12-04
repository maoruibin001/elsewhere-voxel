# K0-A6 R3 严格持久账本最终复修报告

- **固定 V16 基线**：`d85256827169d3d94e91296aeed10276f79b841f`
- **固定叠加栈（按应用顺序）**：
  1. **A2 R3 累计**：`H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch`（SHA-256：`ebbb6ff9b8593ca41cd2c6b03425530f015028e0a7fefb42b9f50a7f6e79e865`）
  2. **A3 R1**：`H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch`（SHA-256：`b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06`）
  3. **A6 R3 累计**（直接替代 A6 R1/R2）：`k0-a-metrics/patches/A6-persistent-ledger-R3.patch`
     - SHA-256：`a99c560606019deb045c19ee08b8e48289d505106b1c48f9a04576a23f4ae226`
- **对照增量补丁（相对 `A6 R2` `5f4f533d...`）**：
  - 路径：`k0-a-metrics/patches/A6-persistent-ledger-R3-over-R2.patch`
  - SHA-256：`0247d5291e26d6475e8588c59c2bdd3a625776feb35b2061e3524d020f457b43`
- **同树等价性实测**：在两份全新 `git archive d85256827169d3d94e91296aeed10276f79b841f` 隔离副本中，路径 A 依次应用 `A2 R3 + A3 R1 + A6 R3`，路径 B 依次应用 `A2 R3 + A3 R1 + A6 R2 + A6 R3-over-R2`，`diff -ru -x .git` 退出码 `0`（逐字节完全一致）。
- **合规声明**：0 次真实模型调用，未读取凭证、留出题或用户存档，未改动产品主工作树、固定 SDK、原版或 29354，未执行 `git push`。

## 一、严格历史种子完整性修复摘要

针对 A6 R2 独立复验中「上限 19 用尽后删除首条 `historical-seed` 导致新请求仍开启第 2 轮」的缺陷，在 `server/mimi-sidecar/ledger.ts` 实施先验证后计数的严格 fail-closed 校验：

1. **独立错误码**：新增导出常量 `LEDGER_SEED_INTEGRITY_ERROR_CODE = 'MODEL_PLAN_LEDGER_SEED_INVALID'`（HTTP `503`），与普通 `MODEL_PLAN_LEDGER_ERROR` 明确区分。
2. **首行唯一性与缺失/重复/错序 fail-closed**：`parseLedgerFile(ledgerPath, requireHistoricalSeed)` 在任何计数、预占清理或派发前逐行校验：
   - 非空账本缺失 `historical-seed`：立即抛出 `MODEL_PLAN_LEDGER_SEED_INVALID`（503），绝不静默默认历史计数为 0，0 额外 `turn/start` 派发。
   - 出现重复 `historical-seed`（>1 条）或错序（未位于首行）：立即抛出 `MODEL_PLAN_LEDGER_SEED_INVALID`（503）。
3. **绑定配置与对账来源强校验**：
   - `schemaVersion` 须为 `k0-ledger-v1`，`source` 须为 `historical-pre-k0`，`recordedAtIso` 须非空；若携带 `boundBudgetCap` 须严格等于 `1000`（`MAX_APPROVED_VOXEL_BUDGET_LIMIT`）。
   - `reconciliationStatus === 'pending_reconciliation'` 时，`count` 须严格等于 `18`（`HISTORICAL_PRE_K0_CALLS`）且 `reconciledAtIso` 为 `null`/`undefined`。
   - `reconciliationStatus === 'reconciled'` 时，须同时提供非空 `reconciledAtIso` 与授权 `reconciliationSource`，防止伪造已对账归零。
4. **空新账与合法旧账兼容**：
   - 空新账（不存在或 0 字节）按配置仅初始化一次可信种子（`count: 18`、`pending_reconciliation`、`boundBudgetCap: 1000`）。
   - 合法旧版 v1 账本（首行为有效 `historical-seed`、`count: 18`、`pending_reconciliation`，未含 `boundBudgetCap`）正常通过；任何缺种子的非空文件明确拒绝，不静默归零。
5. **完整保留 R2 既有能力**：普通 HTTP 真实合成派发、跨进程并发与重启去重、409 异载荷冲突、派发前 `SIGKILL` 挂起预占自动释放、派发后 `SIGKILL` fail-closed、1001 硬预算拒绝与 A3 R1 脱敏回执全部保留。

## 二、前后真实退出码与复现指令

| 检查项 | 修复前（`A6 R2`）退出码 | 修复后（`A6 R3`）退出码 | 说明 |
| --- | --- | --- | --- |
| `verify-a6-r3.mjs`（缺种子、重复种子、错序种子、篡改计数 0、伪造无来源已对账） | `1`（5/5 失败；缺种子/篡改计数/伪造已对账均误放行 HTTP 200 并开轮） | `0`（5/5 通过） | 全部返回 HTTP 503 `MODEL_PLAN_LEDGER_SEED_INVALID`，0 新增合成回合 |
| `tsc --noEmit` | `0` | `0` | 0 编译错误 |
| `ledger.test.ts` + `wire-recorder.test.ts` + `version-guard.test.ts` + `claude-stream-json.test.ts` | — | `0`（38/38 通过） | 保留 R2 全部 12 条账本用例并新增 2 条聚焦 R3 严格种子回归 |
| 累计与过 R2 增量同树等价性 (`diff -ru -x .git`) | — | `0` | 逐字节完全一致 |

### 独立复现指令

```bash
# 在独立 /private/tmp 干净 V16 (d85256827169d3d94e91296aeed10276f79b841f) 副本中按序叠加
git apply H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch
git apply H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a6-r3/k0-a-metrics/patches/A6-persistent-ledger-R3.patch
git apply H/.runtime-cache/expert-v2-gemini-a6-r3/k0-a-metrics/patches/A6-persistent-ledger-R3.patch

# 类型检查、聚焦测试与独立探针（Node v24.14.1 环境）
./node_modules/.bin/tsc --noEmit
node --test --test-reporter=tap server/mimi-sidecar/ledger.test.ts server/mimi-sidecar/wire-recorder.test.ts server/mimi-sidecar/version-guard.test.ts server/mimi-sidecar/claude-stream-json.test.ts
node H/.runtime-cache/expert-v2-gemini-a6-r3/verify-a6-r3.mjs .
```
