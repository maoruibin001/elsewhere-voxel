# K0-A6 R2 独立复验

**R2 的普通派发、幂等与崩溃恢复通过。A6 严格门禁未通过。** 一个非空账本一旦丢掉待对账的历史 18 次记录，剩余合法 JSONL 行不能阻止预算回退，实际开启了一个应拒绝的合成回合。

2026-12-05。本轮没有启动真实 Codex，没有读取凭证或使用任何真实账户。所有 requests 走临时进程监听的 loopback HTTP，模型仅为本地合成 STDIO。未启动浏览器，未写产品或 Gemini 源文件，未改分支。已核对独立夹具的 34 个子进程 PID 均退出。

## 固定候选

| 顺序 | 固定输入 | 提交或 SHA-256 |
| --- | --- | --- |
| 0 | Git V16 | d85256827169d3d94e91296aeed10276f79b841f |
| 1 | A2 R3 | ebbb6ff9b8593ca41cd2c6b03425530f015028e0a7fefb42b9f50a7f6e79e865 |
| 2 | A3 R1 | b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06 |
| 3 | A6 R2 累积 | 5f4f533dbebebf8fc9e34e0b3c919e21091f6233cf3804524230e304b742be47 |
| 对照 | A6 R1 | 4d3448e587c6e61961f007a5c7fe77a12e9580680f4148ca67002aa730ac745c |
| 对照 | R2-over-R1 | 3318934c1330af08b593fb74dedde5a1f473db1e98aa7c6292dbd15c402596f9 |

两份无父仓库的 /private/tmp Git 归档逐层 git apply --check 并实际应用。R2 累积与 A6 R1 加 R2 增量，共 655 个文件、内容和模式逐项相同，树清单 SHA-256 d03ccb8c905d45ff2bbe57f3f7fc63d28f71e9b0d13996430a3a7fe1aa5e7a20。命令以 Node 24.14.1、空隔离 HOME 执行。新增独立普通 HTTP 夹具显式钉固定 schema 归档，其 SHA-256 为 0c5e174a9d858e3dedbe2de3ae337e148ee213038e4de3c209d4544c2d592675。

## 独立实测成绩

| 项目 | 实测 |
| --- | --- |
| 纯候选 TypeScript | tsc --noEmit 退出 0，复测文件尚未复制到候选 |
| 交付相关套件 | 36/36。覆盖 12 个账本用例、A2/A3 与 Claude 流式兼容 |
| 既有 handler | 59/59。保留首次合并运行原始 TAP |
| 继承独立 A6 九条 | 原样运行 6/9。两次假进程仍读旧预设账本路径，另一次旧断言把应抛错的 summary 当成功对象读取。保留原始 65/68 的混合日志。修正这三处 QA 观察、为普通请求增加成功与非空轮数断言后，独立九条 9/9 |
| 默认账本普通入口 | HTTP 200，假 app-server 真正收到 turn/start。假进程读到该回合发送前已有 seed、reserve 与 turn-dispatched，按请求 ID 确认。账本最终只结算一次，同进程、不同 PID 重启用同 ID 均返回同回执。变更载荷对同 ID 返回 409 |
| 同 ID / 不同 ID 并发 | 两个独立 sidecar。同 ID 同指纹均 200，仅一轮；不同 ID 且剩余一名额的结果为 200/429，仅一轮。重启仍拒绝新增 ID |
| 进程存活，尚未派发 | 夹具已收到 thread/start，确切持有人 PID 尚存活。挂起预占 1，已派发 0，占住剩余配额 |
| 派发前强杀 sidecar | 夹具已收到 thread/start 且未收到 turn/start，账本只有 seed/reserve。SIGKILL 后释放挂起，计费 0、未结算 0、剩余 1。同 ID 重启后一次成功，新 ID 再尝试 429。整个样本合成 turn/start 为 1 |
| 派发后强杀 sidecar | 夹具确认已读到真实 turn/start 且未回完成，SIGKILL 后计费 1、未结算 1、剩余 0。重启同 ID 502，新 ID 429，整个样本仍只有一个合成 turn/start |
| 普通失败分支 | thread 预先拒绝返回 502 ROUTE_UNVERIFIED、计费 0、配额释放；合成 turn 确实下发后返回 502 PROVIDER_FAILED、计费 1、失败已结算 |
| 普通账本错误与额度 | 模糊不完整 JSON、未知种类、账本父路径为文件分别 503 LEDGER_ERROR、合成 turn 0；配置 1001 返回 503 BAD_CONFIG、开轮 0，1000 正常工作 |
| 历史 18 与非空账本损坏 | 正常账本历史记录一个且待对账，未生成逐项伪造。仍有合法行但历史聚合记录缺失时，校验未拒绝并错误开启合成回合，见下节 |

## 仍阻塞严格放行的可核查反例

从正常 HTTP 首次成功并用尽 19 上限的合成隔离账本出发。该账本有一个历史种子 18 和一个已结算合成回合，remainingCalls=0。仅移走测试账本副本中的首条 historical-seed，保留其余完整的 reserve/dispatch/settled 行。重启普通 sidecar，新的请求编号错误返回 HTTP 200 并发送第二个合成 turn/start。历史计数由 18 降为 0，实际已登记合成回合增至 2，剩余配额错误成为 17。原始测试账本另有文件留存。

位置在 server/mimi-sidecar/ledger.ts:265–313,330–339,444–458。语法和逐条引用校验不会拒绝非空账本缺历史种子，初始化对所有非空账本直接返回，计数从 0 加总。因此正常解析与历史占用完整性是不同的断言。这个缺陷可用合成进程覆盖，无需付费流量。修复后需复验刚初始化时仅生成一条历史记录，后续缺失或损坏须拒绝新派发，已确认的历史对账须保留授权来源。真实账户的历史 18 仍为待对账。

## 证据与复验

- 输入在 input/，SHA256SUMS 保留全文摘要。正式 TypeScript 用 ./node_modules/.bin/tsc --noEmit。
- 交付验证为 node --test --test-reporter=tap server/mimi-sidecar/ledger.test.ts server/mimi-sidecar/wire-recorder.test.ts server/mimi-sidecar/version-guard.test.ts server/mimi-sidecar/claude-stream-json.test.ts。
- 原始继承的探针与修正版本都保留。原始日志 prior-and-handler-tests.tap；修正版本 prior-independent-corrected.ts.txt 和 prior-independent-corrected.tap。
- 独立探针为 node qa-a6-r2.mjs <隔离源码目录> <空证据目录> <固定schema归档>。独立 HTTP 13 个场景 12 通过，非空账本丢历史种子一项失败。原始事件、回执、损坏前后的账本均在 independent-readback.json 与 fixture-runs/。
- 本轮未在含 A4/A5 的增量栈上运行验收，也未开启真实账号对账。
