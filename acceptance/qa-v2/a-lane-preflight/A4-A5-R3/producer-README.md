# Elsewhere v2 · K0-A4 / K0-A5 R3 最终复修交付说明

- **固定 V16 基线**：`d85256827169d3d94e91296aeed10276f79b841f`（只读 `git archive` 自 `EXPERT-v2-Gemini-A`）
- **独立输出目录**：`H/.runtime-cache/expert-v2-gemini-a4-a5-r3/`（已先落 `STARTED.md`）
- **真实模型调用次数**：`0`（仅使用本地合成 fixture；未触碰固定 SDK、主工作树源码、`integration`、原版、29354、凭证、留出题、用户档或他单补丁；未做 `git push`，不认领合入）

## 一、精确依赖栈、输入 SHA-256 与可应用顺序

两份 R3 补丁分别独立提交，在全新临时 `git archive d85256827169d3d94e91296aeed10276f79b841f` 副本中均实测通过 `A6 R3` 与 `A6 R2` 两套完整叠包（`git apply --check`、`git apply`、`git diff --check` 全部 **exit 0**）：

| 顺序 | 补丁 | 路径 | SHA-256 | 说明 |
| --- | --- | --- | --- | --- |
| 0 | 基线 | V16 `d85256827169d3d94e91296aeed10276f79b841f` | — | 固定源码基线 |
| 1 | A2 R3（他单，未改） | `H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch` | `ebbb6ff9b8593ca41cd2c6b03425530f015028e0a7fefb42b9f50a7f6e79e865` | 他单产出，不替其认领终验通过 |
| 2 | A3 R1（他单，未改） | `H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch` | `b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06` | 他单产出，不替其认领终验通过 |
| 3 | A6 R3（最新候审，未改）<br>或 A6 R2（已验证，未改） | `H/.runtime-cache/expert-v2-gemini-a6-r3/k0-a-metrics/patches/A6-persistent-ledger-R3.patch`<br>`H/.runtime-cache/expert-v2-gemini-a6-r2/k0-a-metrics/patches/A6-persistent-ledger-R2.patch` | `a99c560606019deb045c19ee08b8e48289d505106b1c48f9a04576a23f4ae226`<br>`5f4f533dbebebf8fc9e34e0b3c919e21091f6233cf3804524230e304b742be47` | 两套均已实测零冲突叠加；A6 外部账本问题归属 A6 工单单独标示，不替代本工单证据 |
| 4 | **A4 R3（本轮交付）** | `H/.runtime-cache/expert-v2-gemini-a4-a5-r3/k0-a-metrics/patches/A4-replay-provider-R3.patch` | `48e80c9e2b6ee8126713d78b942aaea24e61af645588484d733dc53af8ef4814` | 相对 `V16 + A2 R3 + A3 R1 + A6 R3/R2` |
| 5 | **A5 R3（本轮交付）** | `H/.runtime-cache/expert-v2-gemini-a4-a5-r3/k0-a-metrics/patches/A5-turn-trace-R3.patch` | `c011961491813cff0a3d2502af6ac627df46470f2d46c8dba1b2b4bd7ff31f99` | 相对 `V16 + A2 R3 + A3 R1 + A6 R3/R2 + A4 R3` |

## 二、A4 R3 最终修复摘要

- **消除 `server/mimi-sidecar/replay-provider.test.ts:90–106` 全部 12 条 TS 错误**：
  - 引入 `isRecord` 运行时类型守卫与 `requireRecord` / `toRecordPackets` 辅助函数，在运行期显式校验每条 `WireRpcMessageRecord.message` 及嵌套 `params`/`turn`/`item`/`error`/`result` 为 `Record<string, unknown>`；零 `as Record<string, unknown>` 类型断言偷渡，完整保留 R2 全部 37 项定向用例及所有排程/孤立响应/错方法/缺标识/嵌套注入参数断言。

## 三、A5 R3 最终修复摘要

1. **同一 HTTP 因果窗口时钟约束与产物定性（`tools/metrics/turn-trace.ts`）**：
   - 使用同一 HTTP 事务的浏览器 `client-request-start` (`B_send`)、`client-response-end` (`B_recv`) 与 sidecar `receivedEpochMs`/`receivedAtIso` (`S_recv`)、`settledEpochMs` (`S_send`) 计算真实因果偏移区间：
     - `httpCausalOffsetBoundsMs: [B_send - S_recv, B_recv - S_send]`
     - `httpCausalWindowWidthMs`、`httpCausalAbsoluteBoundMs`
     - `uncertaintyMs = max(httpCausalAbsoluteBoundMs, httpCausalWindowWidthMs / 2) + isoQuantizationBoundMs`（不再把 1 ms 量化当实测精度）。
   - 若缺失可比较的同一 HTTP 起止夹逼（如缺 `client-request-start`/`client-response-end` 或缺锚点），输出 `httpCausalOffsetBoundsMs: null`、`synchronized: false`、`crossSegmentTimingAllowed: false`、`uncertaintyMs: null`；若因果倒置或偏置 `+30s`，输出 `method: 'contradictory-clock-anchors'`、`complete: false`。
   - 显式记录 `codexClockNote`（说明 Codex wire `tMs` 为 sidecar 进程记录时钟而非 Codex 独立进程时钟），并在 `toChromeTraceEvents` 元数据显式标明 `artifactType: 'synthesized-chrome-trace-from-turn-events'`（从真实事件合成 Chrome Trace，不称独立 CDP 录像）。
   - 区分 `complete`（三段完整关联）与 `turnSucceeded`（实际 HTTP 200 且 `ok: true` 且 wire `outcome === 'ok'`），使 502 失败轨迹与成功回合明确分离。
2. **固化系统 Chrome + Apple Metal + 普通 UI 建屋 + 协商 schema + 正/负例分离退出（`tools/metrics/capture-browser-turn-trace.mjs`）**：
   - 使用官方 stage 的 `<stage>/serve.mjs`（`createStageServer`），严格定位 `#command` 与 `#send`。
   - 支持 `--channel`（macOS 默认 `'chrome'`）、`--executable-path`、`--gpu-args`（macOS 默认 `--use-angle=metal,--use-gl=angle`），严格保持 `headless: true`（绝不自动切有头浏览器），落盘实际 `browser.version()`、`navigator.gpu`、`#world` dataset 与 console/pageerror 诊断（`qa-diagnostic-page.json` / `qa-diagnostic-page.png`）。
   - 默认合成 fixture 输出完整协商 schema：`{ action: 'paint-door', color: '#315ebf', message: null, structure: null, query: null, water: null }`。
   - **`--mode positive`（默认）**：先经普通 UI（`#scene-settings-toggle` -> `#command-route=local`）建造真实小屋（等待 `#messages` 出现 `小屋 1已经建好`，rev1），再切回 `codex` 提交改蓝请求，严格要求 `httpStatus === 200`、`merged.complete && merged.turnSucceeded`、`synchronized && httpCausalOffsetBoundsMs !== null` 且 `worldRevision >= 2`，任一 502 或未落档均以非零退出码失败。
   - **`--mode negative`（可配合 `--legacy-schema`）**：验证真实拒绝（`httpStatus !== 200`、`sidecar.ok === false`、`!merged.turnSucceeded`）且三段失败追踪已按同一 `traceId` 关联；若意外返回 200 则非零退出。
3. **保留全部正反回归（`tools/metrics/turn-trace.test.ts`）**：覆盖同一 HTTP 因果窗口断言、真实 502 失败轨迹区分、内层异轮、缺 summary ID、缺 wire 终态、仅浏览器 start、缺锚、+30s 冲突时钟、错/缺响应头与写盘失败诊断。

## 四、本沙箱实测结果与独立 QA 实跑命令

### 本沙箱已实测（退出码）
- `V16 + A2 R3 + A3 R1 + A6 R2 + A4 R3 + A5 R3` 逐笔 `git apply --check` / `git apply` / `git diff --check`：**exit 0**
- `V16 + A2 R3 + A3 R1 + A6 R3 + A4 R3 + A5 R3` 逐笔 `git apply --check` / `git apply` / `git diff --check`：**exit 0**
- Python 静态审计（17 个 `.ts`/`.mjs` 相对导入、`replay-provider.test.ts` 零 `as Record` 断言、`turn-trace.ts` 与 `capture-browser-turn-trace.mjs` 关键不变量）：**exit 0**

### 仅独立 QA 环境可运行（当前沙箱无 `node`/Chrome/loopback/主仓 SDK 权限）

```bash
# 0. 在干净 V16 (d85256827169d3d94e91296aeed10276f79b841f) 隔离目录按顺序合入（可换用 A6 R2 或 A6 R3）
git apply --check H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch && git apply H/.runtime-cache/expert-v2-gemini-a2-r3/k0-a-metrics/patches/A2-codex-version-guard-R3.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch && git apply H/.runtime-cache/expert-v2-gemini-a3-a6-r1/k0-a-metrics/patches/A3-rpc-wire-recorder-R1.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a6-r3/k0-a-metrics/patches/A6-persistent-ledger-R3.patch && git apply H/.runtime-cache/expert-v2-gemini-a6-r3/k0-a-metrics/patches/A6-persistent-ledger-R3.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a4-a5-r3/k0-a-metrics/patches/A4-replay-provider-R3.patch && git apply H/.runtime-cache/expert-v2-gemini-a4-a5-r3/k0-a-metrics/patches/A4-replay-provider-R3.patch
git apply --check H/.runtime-cache/expert-v2-gemini-a4-a5-r3/k0-a-metrics/patches/A5-turn-trace-R3.patch && git apply H/.runtime-cache/expert-v2-gemini-a4-a5-r3/k0-a-metrics/patches/A5-turn-trace-R3.patch

# 1. 类型门禁（验证 0 错误）
./node_modules/.bin/tsc --noEmit

# 2. 全量定向单测与端到端联调（0 真模型）
node --test --test-reporter=tap \
  server/mimi-sidecar/replay-provider.test.ts \
  server/mimi-sidecar/replay-provider-e2e.test.ts \
  tools/metrics/turn-trace.test.ts \
  tools/metrics/turn-trace-e2e.test.ts \
  src/command/planner/client.test.ts \
  src/command/planner/index.test.ts \
  src/command/planner/teleport-candidate.test.ts \
  src/command/planner/water-candidate.test.ts

# 3. 官方 stage + 系统 Chrome headless Metal 正例实跑（要求 HTTP 200 + 门框改蓝 + rev2 + 三段同源 trace）
node tools/build/stage.ts <隔离stage目录>
node tools/metrics/capture-browser-turn-trace.mjs \
  --stage <隔离stage目录> \
  --out <隔离正例输出目录> \
  --mode positive \
  --channel chrome \
  --prompt "把门涂成蓝色"

# 4. 官方 stage + 负例实跑（旧 schema 触发真实 502 拒绝，验证失败三段 trace 关联且正/负退出标准分离）
node tools/metrics/capture-browser-turn-trace.mjs \
  --stage <隔离stage目录> \
  --out <隔离负例输出目录> \
  --mode negative \
  --legacy-schema \
  --channel chrome \
  --prompt "把门涂成蓝色"
```
