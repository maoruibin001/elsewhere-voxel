# K0-A 基线度量交付包（A2–A6）

- **固定 V16 基线**: `d85256827169d3d94e91296aeed10276f79b841f`（主仓追踪文件零修改）
- **固定协议 schema 包**: `codex-app-server-0.173.0-schema.tar.gz`（SHA-256 `0c5e174a9d858e3dedbe2de3ae337e148ee213038e4de3c209d4544c2d592675`）
- **环境清单**: `k0-a-metrics/env-manifest.json`（钉死 `0.173.0`、体素侧预算 1000、历史 18 次标 `pending_reconciliation` 待对账）
- **真实模型调用**: 0 次（全程受控夹具与回放）

## 分层补丁清单与应用顺序

在干净 V16 隔离副本中按以下顺序依次应用（均已通过 `git apply --check`）：

1. `patches/A2-codex-version-guard.patch`（395 行，SHA-256 `c89be162548386a71d1dd125f8f576270f2eb66dc21efb4f5713d1495e68de57`）
   - 启动前探测 `codex --version`，并在 `initialize` 握手后复核 `userAgent` 语义化版本；版本失配直接返回 `503 MODEL_PLAN_CLI_VERSION_MISMATCH`，不启动真实回合。
   - 环境变量：`EW_MIMI_CODEX_PINNED_VERSION=0.173.0` 或 `EW_MIMI_ENV_MANIFEST=/abs/path/to/env-manifest.json`。
2. `patches/A3-rpc-wire-recorder.patch`（627 行，SHA-256 `2f8fddf4019893f896d5693c15c9aeae0e119018d8c10aa82bd5d3952a1c44b2`）
   - 逐条脱敏落盘每条 `client->codex` / `codex->client` JSON-RPC 消息、单调时间戳、`thread/tokenUsage/updated`（按 0.173.0 schema）、以及请求值与回执值对照摘要（`turn-header` / `rpc-message` / `turn-summary`），同时收紧 `turn/start` 与 `turn/completed` 显式 tier 核验。
   - 环境变量：`EW_MIMI_WIRE_LOG_DIR=/abs/path/to/wire-logs`。
3. `patches/A6-persistent-ledger.patch`（618 行，SHA-256 `cd966430ada0840557ac836573925e0019c992b04fc39e3489ce062d249df4c5`）
   - 跨进程原子锁文件（`.lock` `O_CREAT|O_EXCL`）保护的追加式 JSONL 持久账本；首次初始化自动写入历史 18 次 `historical-seed`（`reconciliationStatus: "pending_reconciliation"`，不伪造单次明细），在 A2 版本校验与登录核验通过后、`thread/start` 前预扣，结束后结算；超额返回 `429 MODEL_PLAN_BUDGET_EXHAUSTED`。
   - 环境变量：`EW_MIMI_LEDGER_PATH=/abs/path/to/voxel-ledger.jsonl`、`EW_MIMI_LEDGER_BUDGET=1000`（默认 1000）。
4. `patches/A4-replay-provider.patch`（512 行，SHA-256 `565bdccca45e208ec2ec6ff81048a3c62322a0aea574570f8445a658cf020f19`）
   - 读取 A3 `.wire.jsonl` 按原始间隔漂移补偿回放，支持变速（`speedMultiplier`）、截断（`truncateAfterCount` / `truncateBeforeMethod`）、乱序（`reorder`）、迟到注入（`lateDelay` / `latePostTerminal`）及异常检测（`detectReplayAnomalies`）；附带零真实调用 `stdio://` 回放程序 `tools/metrics/replay-codex-bin.ts`。
5. `patches/A5-turn-trace.patch`（612 行，SHA-256 `a2cd6f1020fffd3c4d763b0d29fc79f418a236513527a08a792e0fd1fee6d771`）
   - 单个 `traceId`（等于 `requestId`，通过 `X-Elsewhere-Trace-Id` 请求/响应头校验与回显）串联浏览器 `performance.mark`/`performance.measure`（`ew:turn:<id>:*`）、sidecar 追踪日志（`EW_MIMI_TRACE_LOG_PATH`）与 Codex `.wire.jsonl`；`tools/metrics/turn-trace.ts` 支持三段合并及 Chrome Trace Event Format（`chrome://tracing` / Perfetto）导出。

## 本机独立 QA 验收命令（全受控，0 真模型调用）

```bash
# 1. 建立干净 V16 隔离副本
git clone --no-hardlinks /Users/maoruibin/extensions/github/elsewhere-voxel-wt/EXPERT-v2-Gemini-A /tmp/qa-k0-a-verify
cd /tmp/qa-k0-a-verify
git rev-parse HEAD  # 确认 d85256827169d3d94e91296aeed10276f79b841f

# 2. 按顺序应用五份补丁
for p in \
  A2-codex-version-guard.patch \
  A3-rpc-wire-recorder.patch \
  A6-persistent-ledger.patch \
  A4-replay-provider.patch \
  A5-turn-trace.patch; do
  git apply --check "/Users/maoruibin/extensions/github/elsewhere-voxel-wt/EXPERT-v2-Gemini-A/k0-a-metrics/patches/$p"
  git apply "/Users/maoruibin/extensions/github/elsewhere-voxel-wt/EXPERT-v2-Gemini-A/k0-a-metrics/patches/$p"
done

# 3. 边界、类型、构建与定向+全量受控测试
npm run check:boundaries
npx tsc --noEmit
npm run build
node --test \
  server/mimi-sidecar/version-guard.test.ts \
  server/mimi-sidecar/wire-recorder.test.ts \
  server/mimi-sidecar/ledger.test.ts \
  server/mimi-sidecar/replay-provider.test.ts \
  tools/metrics/turn-trace.test.ts \
  server/mimi-sidecar/handler.test.ts
```

## 诚实说明

当前沙箱环境不含 `node` / `npm` / `npx`，以上 TypeScript 编译、构建、边界脚本与 `node --test` 均尚未在沙箱内执行，需由本机独立 QA 运行核验。
