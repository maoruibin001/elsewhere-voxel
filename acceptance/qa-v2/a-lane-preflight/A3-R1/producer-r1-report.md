# Elsewhere v2 K0-A3 / K0-A6 R1 复修交付报告

- **固定基线提交**: `d85256827169d3d94e91296aeed10276f79b841f`
- **输出目录**: `H/.runtime-cache/expert-v2-gemini-a3-a6-r1/`（未覆盖 `A2 R1`、未改 `H` 正式源 / 线上 29354 / `integration` / `main` / SDK，未读取留出题或凭证，0 真实账户与 0 真实模型调用）
- **Node 执行声明**: 当前沙箱环境中无 `node` 可执行文件（`PATH=/usr/bin:/bin:/usr/sbin:/sbin`），本轮已实测全新基线顺序 `git apply --check` / `git apply` / `git diff --check` 与 Python 静态导入/导出及不变量审计；Node 运行时实测交由独立 QA 在 Zealed Node `v24.14.1` 隔离环境中执行，未虚构任何 Node 运行结果。

## 补丁基线与适用顺序（与 A2 R1 衔接）

两份候审补丁均在独立临时副本中基于 `d85256827169d3d94e91296aeed10276f79b841f` 叠加 `A2 R1` 生成，严格按以下顺序应用（已通过全新 `git archive` 逐笔 `git apply --check` 与 `git apply` 验证）：

1. **基线**: `d85256827169d3d94e91296aeed10276f79b841f`
2. **前置依赖（未修改）**: `H/.runtime-cache/expert-v2-gemini-a2-r1/k0-a-metrics/patches/A2-codex-version-guard-R1.patch`
   - SHA-256: `2f0ea29ef7508e12271664ac324b39c6534069e599296d3cc05a2578e284578d`
3. **本轮补丁 1（A3 R1）**: `k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch`
   - SHA-256: `b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06`
4. **本轮补丁 2（A6 R1）**: `k0-a-metrics/patches/A6-persistent-ledger-R1.patch`
   - SHA-256: `4d3448e587c6e61961f007a5c7fe77a12e9580680f4148ca67002aa730ac745c`

**与 A2 R1 关键衔接点**:
- A2 R1 在 `config.ts` 中将 `pinnedCodexVersion` 固定为必填字段（默认 `0.173.0`），并在 `version-guard.test.ts` 包含 `readOnlyHome: true`（`EW_MIMI_CODEX_HOME` 为 `0o500` 只读）正例。
- A3 R1 所有本地合成夹具均响应 `--version` (`codex-cli 0.173.0`) 与 `initialize.userAgent` (`codex-cli/0.173.0 (macos)`)；同时更新 `handler.test.ts` 中 `modelSelection` 假夹具以在 `turn/start` 与 `turn/completed` 回显 `serviceTier`，避免旧夹具与 A3-02a 严格校验冲突。
- A6 R1 默认持久账本路径通过 `resolveDefaultLedgerPath(directory, env)` 派生至 `$HOME/.elsewhere-voxel/ledger-<hash>.jsonl`（无 `HOME` 时回落 `$TMPDIR/elsewhere-voxel-ledger/ledger-<hash>.jsonl`），既保证普通入口跨进程/重启共享账本，又不写入只读的 `EW_MIMI_CODEX_HOME`，与 A2 R1 只读目录正例完全兼容。

## A3 R1 修复摘要（对照 6 项独立失败 + 2 项已有正例）

- **A3-04a（图片/令牌/账户别名脱敏）**: `wire-recorder.ts` 对键名做标准化（同时覆盖 `camelCase`、`snake_case`、`kebab-case`），对 `account` 对象采取白名单（仅保留 `type`/`planType` 安全标识，其余 `account_id`/`accountId`/`accountAlias`/`account_alias`/`email`/`access_token`/`refresh_token` 等全部脱敏）；拦截并替换任意内联 `data:image/...` 与嵌套 `image_url`/`inlineImage`/`inline_image`/`base64` 载荷。
- **A3-04b（错误文案 fail-closed 脱敏）**: 对 `error`/`errorMessage`/`errorText`/`stack`/`stderr` 及含 `error` 的通知载荷采取 fail-closed 处理，仅保留有限数值 `code` 与安全枚举 `type`，自由文本统一替换为 `[REDACTED_ERROR_TEXT]`、`data` 替换为 `[REDACTED_ERROR_PAYLOAD]`；同时在 `redactString` 中对 `access_token=...`、`account_alias=...`、`Bearer ...`、`sk-...`、JWT 等带标签敏感值做双层清洗。
- **A3-02a（未知不能冒充 Fast）**: `codex.ts` 中 `receipt.route.serviceTier` 与 `turn-started` 事件仅在 `turn/start` 或 `turn/completed` 明确回显 `priority` 时才标记 `'priority'`；若仅 `thread/start` 回显而回合包未回显，则 `summary.receipt.turnServiceTier` 与 `receipt.route.serviceTier` 均保持 `undefined`。
- **A3-02b（effort 如实记录）**: `extractTurnReasoningEffort` 解析 `turn/start` 与 `turn/completed` 中的 `effort`/`reasoningEffort`/`reasoning_effort`/`reasoningEffortForTurn`/`reasoning.effort`，写入 `summary.receipt.reasoningEffort`；未回显时保持 `undefined`，前后矛盾时拒绝。
- **A3-02c / A3-02d（档位矛盾必须拒绝）**: `extractExplicitServiceTier` 收集同一包内全部非空档位字段（`serviceTierForTurn`、`serviceTier`、`service_tier_for_turn`、`service_tier`），任意两字段矛盾或与期望档位不符，或 `turn/start` 与 `turn/completed` 档位不一致时，立即抛出 `MODEL_PLAN_ROUTE_UNVERIFIED` (502)，不再按优先级覆盖。
- **A3-03a / A3-03b（token last/total 单调防回滚）**: 保留所有原始 `rpc-message` 顺序与单调 `seq`/`tMs`（且 `tMs <= durationMs`）；`updateTokenUsage` 检测旧序号（`stale-sequence`）、累计 `total` 任一分量回退（`total-regression`）、重复重放（`duplicate-replay`）及同 `total` 下 `last` 回退（`stale-last`），拒收并记录至 `summary.rejectedTokenUsageEvents`，绝不回滚最新 `last`/`total`。

## A6 R1 修复摘要（对照 6 项独立失败 + 3 项已有正例）

- **A6-01a / A6-01c（普通入口持久计数）**: `CodexConfig.ledgerPath` 改为必填，未配置 `EW_MIMI_LEDGER_PATH` 时由 `resolveDefaultLedgerPath` 自动派生稳定持久路径，普通入口跨进程并发与重启共享同一账本。
- **A6-02c / A6-02d（缺账本与未知记录 fail-closed）**: `runPrivateTurn` 入口即校验 `assertValidLedgerPath` 与 `assertValidBudgetLimit`；`ledger.ts` 包裹全部文件系统 I/O 为 `MODEL_PLAN_LEDGER_ERROR` (503)；`parseLedgerFile` 严格白名单校验五类合法记录（`historical-seed`、`call-reserved`、`call-turn-dispatched`、`call-released`、`call-settled`）与引用完整性，遇未知 `kind` 或格式损坏即在开启真实回合前拒绝（0 turns）。
- **A6-02a / A6-02b（未开轮释放 vs 真实启动失败核算）**: 在发送 `rpc('turn/start', ...)` 前紧邻写入 `call-turn-dispatched` 并置 `turnDispatched = true`；若在 `turn/start` 发送前确定拒绝（如 `thread/start` 路由不符），记录 `call-released` 并归还可用额度（`recordedRealCalls=0`、`releasedPreTurnCalls=1`）；若 `turn/start` 已发送后启动失败或回合失败，则按 `call-settled` (`outcome: 'error' | 'cancelled'`) 核算扣减（`recordedRealCalls=1`、`unsettledCalls=0`）。
- **A6-03a（跨进程同 ID 与重启幂等）**: `call-reserved` 持久化 `requestFingerprint`（SHA-256），`call-settled (ok)` 持久化 `cachedReceipt`；跨进程并发同 `requestId` 通过 `waitForExistingLedgerRequest` / `awaitLedgerSlot` 等待结算后复用结果，重启后同 `requestId` 在预算耗尽前先命中重放（0 新回合、0 重复扣费），同 ID 不同载荷返回 `409 MODEL_PLAN_REQUEST_CONFLICT`，已终结失败或崩溃未结算记录拒绝重开第二轮。
- **A6-04a（1001 配置 fail-closed）**: `MAX_APPROVED_VOXEL_BUDGET_LIMIT = 1000`，`EW_MIMI_LEDGER_BUDGET=1001`（及 `<=0`、空串、非数字）在 `readCodexConfig` 与 `ledger.ts` 均以 `MODEL_PLAN_BAD_CONFIG` (503) 拒绝，不钳制、不放行。
- **历史 18 保留待对账**: 空账本首次初始化自动写入 `historical-seed`（`count: 18`、`reconciliationStatus: 'pending_reconciliation'`），不伪造单次明细。

## 独立 QA 复验命令

```bash
# 1. 在干净的 d85256827169d3d94e91296aeed10276f79b841f 工作目录依次应用补丁
git apply --check H/.runtime-cache/expert-v2-gemini-a2-r1/k0-a-metrics/patches/A2-codex-version-guard-R1.patch
git apply H/.runtime-cache/expert-v2-gemini-a2-r1/k0-a-metrics/patches/A2-codex-version-guard-R1.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch
git apply H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A6-persistent-ledger-R1.patch
git apply H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A6-persistent-ledger-R1.patch

# 2. 运行 A2 / A3 / A6 定向夹具与既有 sidecar 测试
node --test --test-reporter=tap server/mimi-sidecar/version-guard.test.ts
node --test --test-reporter=tap server/mimi-sidecar/wire-recorder.test.ts
node --test --test-reporter=tap server/mimi-sidecar/ledger.test.ts
node --test --test-reporter=tap server/mimi-sidecar/handler.test.ts
```
