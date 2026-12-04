# A6 R1 独立复验

**FAIL。** 固定 V16 候选 `d85256827169d3d94e91296aeed10276f79b841f`。A6 R1 会在普通请求抵达账本前抛出异常，另有一处可单独复现的开轮前崩溃记账错误。

## 候选身份

| 依次应用 | SHA-256 |
| --- | --- |
| A2 R1 | `2f0ea29ef7508e12271664ac324b39c6534069e599296d3cc05a2578e284578d` |
| A3 R1 | `b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06` |
| A6 R1 | `4d3448e587c6e61961f007a5c7fe77a12e9580680f4148ca67002aa730ac745c` |

三个补丁由 V16 的 Git 归档在独立目录逐层执行 `git apply --check` 和 `git apply`。A2 R2 增量在完整栈上仅做过 `git apply --check`，退出码 0，测试始终使用 A2 R1。A2 R1 的缺省协议 schema 检查依旧单独待处理。Node `v24.14.1` 使用独立临时 HOME 及假 CLI；真实供应商调用为 0，未访问账号用量页。

## Sidecar 实测

| 检查 | 实际结果 |
| --- | --- |
| 交付方 `node --test --test-reporter=tap server/mimi-sidecar/ledger.test.ts` | 2/9。配额 1001 在配置阶段拒绝，历史种子 18 标为 `pending_reconciliation`。其余 7 项失败。 |
| 上一次的 9 项反例脚本原样重跑 | TAP 显示 5/9。只有 1001 配额拒绝有明确的有效断言。其余 4 个通过标签只观察到请求提前 502，未触达其声称验证的分支。普通缺省配置、同请求并发及重启共观察到 0 次假回合。 |
| 普通配置不设账本环境变量 | 首次与重启均为 502 `MODEL_PLAN_PROVIDER_FAILED`。 |
| 同一剩余名额并发进入及重启 | 两个并发请求和重启请求均为 502，持久账本仍为 18，不能签收并发互斥。 |
| 同一请求重放、开轮前失败、开轮后失败 | 普通 sidecar 路径停在同一异常，无法签收开轮时计费和跨进程幂等。 |
| 生产补丁栈 `tsc --noEmit`，已移出额外 QA 测试文件 | 退出码 2，12 条错误均位于 `server/mimi-sidecar/codex.ts`。 |

`codex.ts:112–135` 先读取 `model`、`serviceTier`、`reasoningEffort` 和 `signal`，后者分别在 162–169 行初始化。首次读取在 115 行抛出 `ReferenceError: Cannot access 'model' before initialization`，HTTP 返回 502。编译还报告 117 行的 `imageMode` 未声明、190 行实参数量不匹配、431 行的 `requestFingerprint` 不在作用域，以及 596、599 行缓存回执的类型不合约。

[交付方测试日志](producer-tests.tap) · [独立测试日志](independent-prior-tests.tap) · [独立 HTTP 读回](independent-prior-readback.json) · [纯补丁栈类型检查](typecheck-clean.log) · [A2 R2 适用性检查](A2-R2-delta-compat-check.json)

## 账本模块诊断

跳过已损坏的 sidecar 调度入口，直接调用固定补丁的账本模块。以下证据只覆盖账本本身。

| 条件 | 观察 |
| --- | --- |
| 强制终止假进程，尚未写开轮 dispatch 记录 | 账本只含历史种子及预占。重启读回却把 `recordedRealCalls` 增到 1，并留有 1 条未结算记录。以 19 为测试上限时，18 条历史加这一笔便耗尽剩余额度。原请求被标为失败，新 ID 也被 429 拒绝。现有实现无此状态的自动释放或对账路径。 |
| 强制终止假进程，已写开轮 dispatch 记录 | 重启保留 1 次计费。原请求返回终态，其他 ID 429。 |
| 受控开轮前失败，执行 release | `recordedRealCalls=0`、`releasedPreTurnCalls=1`，剩余名额恢复为 1。 |
| 存在未来未知记录、账本路径实际为目录 | 两项均拒绝申请名额，返回 503 `MODEL_PLAN_LEDGER_ERROR`。 |
| 硬上限配置 1001 | 503 `MODEL_PLAN_BAD_CONFIG`。 |
| 历史聚合记录 | 18 次，`pending_reconciliation`。未生成逐笔虚构记录。 |

[诊断脚本](ledger-only-diagnostics.mjs) · [原始读回](ledger-only-readback.json)

修复候选需要先通过未加 QA 文件的类型检查与正常 HTTP 假回合，再核验同一请求跨进程重启只开一轮、404/502/429 等状态具体来自预期的业务分支，以及已证明开轮前退出的占用与真正开轮用量分别计入和处理。最后按计划 A6 与账号用量页对账，历史 18 仍待核实。
