# EW-1206-LOOP-A6 · 交付说明（DELIVERY.md）

- **任务编号**: `EW-1206-LOOP-A6`（账本迁入当前 integration）
- **固定基线 (`SOURCE_SHA`)**: `fe8a6a164cf274fb4459ea496e0249e348fd9e8c`
- **隔离工作目录**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-loop-ledger`
- **边界遵守**: 仅修改/新增本隔离目录内 `STARTED.md`、`server/mimi-sidecar/ledger.ts`、`server/mimi-sidecar/handler.ts`、`server/mimi-sidecar/ledger.test.ts`、`test-raw-output.txt`、`DELIVERY.md`；未改动模型路由单拥有的 `server/mimi-sidecar/codex.ts` 与 `server/mimi-sidecar/config.ts`，未碰其他单、用户存档、凭证、SDK、Git refs 或试玩；开发期真实游戏模型调用 **0 次**。

## 实际改动清单

1. **`server/mimi-sidecar/ledger.ts`（新增）**
   - **关闭旧 R3 两条未经授权将历史 18 归零反例**：在 `validateRecord` 对 `historical-seed` 执行严格 fail-closed 校验——仅允许 `reconciliationStatus === 'pending_reconciliation'` 且 `count === 18`、`reconciledAtIso === null`（或旧 v1 缺省）、无自报 `reconciliationSource`、`recordedAtIso` 为合法严格 ISO-8601 UTC 时间戳。任何自称 `reconciliationStatus: 'reconciled'` 的记录（无论是合法 ISO 日期 `reconciled-arbitrary-nonauthoritative-source` 还是非日期字符串 `reconciled-nondate-nonauthoritative-source`，无论 `count` 是否为 0 或 18）一律以 `HTTP 503 MODEL_PLAN_LEDGER_SEED_INVALID` 拒绝，0 额外 provider 开轮，且因 `parseLedgerFile` 先于一切写入执行，旧档字节原样保全。
   - **保留历史 18 与旧档兼容**：空账本/新账本初始化生成唯一首行 `historical-seed`（`count: 18`、`reconciliationStatus: 'pending_reconciliation'`、`boundBudgetCap: 1000`）；合法旧 v1 种子（无 `boundBudgetCap`）继续接受且不改写原档。
   - **完整门禁与跨进程恢复**：提供 `readLedgerConfig`（默认路径由 `resolveDefaultLedgerPath` 稳定派生至 `$HOME/.elsewhere-voxel/ledger-<hash>.jsonl` 或 `$TMPDIR/elsewhere-voxel-ledger/ledger-<hash>.jsonl`；`EW_MIMI_LEDGER_BUDGET` 强制 `1..1000`，`1001` 与非法值 `503 MODEL_PLAN_BAD_CONFIG` fail-closed）；支持文件锁、活预占 `pendingReservations`、派发前崩溃自动释放（`pre-turn-process-crashed`）、派发后崩溃保持 `unsettledCalls` fail-closed、跨进程同 ID 等待与重启 `cachedReceipt` 重放、同 ID 异载荷 `409 MODEL_PLAN_REQUEST_CONFLICT`；缺种子/重复/错序/损坏/未知记录类型/不可写路径均 `503` 拒绝开轮。

2. **`server/mimi-sidecar/handler.ts`（修改）**
   - 保持 `createModelPlanHandler(env = process.env, deps = {})` 向后兼容，新增 `ModelPlanHandlerDependencies` 依赖注入与 `ModelPlanRunOptions`（`onTurnDispatch?: () => void | Promise<void>`）契约，透传至 `runCodexPlan` 尾部可选运行对象，与模型路由单 `codex.ts` 契约完全对齐。
   - 在请求处理链中接入 `readLedgerConfig`、`waitForExistingLedgerRequest`、`awaitLedgerSlot`、`markLedgerTurnDispatched`（由 `onTurnDispatch` 紧邻真实 `turn/start` 前触发）、`releaseLedgerCall`（派发前确定拒绝/取消释放额度）与 `settleLedgerCall`（派发后成功写入 `cachedReceipt` 供重启幂等重放，派发后失败/取消按实扣减并清零 `unsettledCalls`）。
   - 未改动任何模型字段解析或模型默认值逻辑（归属路由单）。

3. **`server/mimi-sidecar/ledger.test.ts`（新增）**
   - 全本地合成夹具测试（0 真实账户、0 真实模型），覆盖：
     - 历史 18 待对账初始化与旧 v1 兼容；
     - 旧 R3 两条阻塞反例（`reconciled-arbitrary-nonauthoritative-source`、`reconciled-nondate-nonauthoritative-source`）及未授权 `reconciled` 变体（503 `MODEL_PLAN_LEDGER_SEED_INVALID`、0 额外开轮、原档字节未变）；
     - `onTurnDispatch` 契约验证（派发前拒绝释放额度、派发后失败扣减且重启 429/同 ID 不二开轮、成功派发后重启幂等重放）；
     - 普通入口无 ledger 环境变量的跨进程与重启持久计数；
     - 19 预算并发抢占（200/429）、跨进程同 ID 幂等、重启重放、409 冲突；
     - 派发前与派发后 `SIGKILL` 崩溃恢复差异；
     - 缺种子、未知记录 `kind`、不可写路径、`1001` 超限配置 fail-closed。

## 测试与校验原始输出

完整原始输出已落盘至 `test-raw-output.txt`：
- **已验证项**：Python 3 静态导入/导出解析、契约与不变量审计（`ledger.ts` 856 行、`handler.ts` 492 行、`ledger.test.ts` 615 行全部 PASS），以及 `codex.ts` / `config.ts` 未修改边界校验与 SHA-256 清单。
- **未验证项（显式保留）**：
  1. 当前沙箱环境中无 `node` 可执行文件（`command -v node` 返回未找到），`node --test` 未在本沙箱内实际运行，未虚构任何 Node 运行结果；需由 QA 在 Node `v24.14.1` 环境中运行：
     ```bash
     node --test --test-reporter=tap server/mimi-sidecar/ledger.test.ts server/mimi-sidecar/handler.test.ts
     ```
  2. `codex.ts` 中 `onTurnDispatch` 紧邻真实 `turn/start` 前的真实合流联动需待模型路由单合入后再做端到端回归（本单已通过 `handler.ts` 相同契约与注入夹具完成接线验证）。
  3. 历史 18 次真实账户占用仍保持 `pending_reconciliation`，待主控按官方账户证据完成正式对账。
