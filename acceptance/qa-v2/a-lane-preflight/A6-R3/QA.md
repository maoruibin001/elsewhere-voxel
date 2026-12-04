# K0-A6 R3 最后复修独立验收

**A6 严格门禁 FAIL。** R2 的非空账本缺种子问题已修复。R3 仍将未经授权的“已对账”字符串视为有效凭据。正常入口因此可以把待对账的历史 18 次变为 0，并实际派发本应拒绝的合成回合。本轮锁定该候选并停止 A6 路径。

2026-12-05。本轮均为隔离临时目录和 loopback HTTP，通过 Node 本地合成 STDIO 观察真实派发。真实模型、真实账号、凭证读取与浏览器操作均为 0。无产品源码、分支、引擎或生产账本变更。独立夹具记录的 44 个子进程 PID 均已退出。

## 固定身份

| 输入 | 提交或 SHA-256 |
| --- | --- |
| Git V16 | d85256827169d3d94e91296aeed10276f79b841f |
| A2 R3 | ebbb6ff9b8593ca41cd2c6b03425530f015028e0a7fefb42b9f50a7f6e79e865 |
| A3 R1 | b7c77587b91f2e15b05e8554c6d7819bf48badfe6d58c1d375a270721453ca06 |
| A6 R3 累积 | a99c560606019deb045c19ee08b8e48289d505106b1c48f9a04576a23f4ae226 |
| 对照 A6 R2 | 5f4f533dbebebf8fc9e34e0b3c919e21091f6233cf3804524230e304b742be47 |
| 对照 R3-over-R2 | 0247d5291e26d6475e8588c59c2bdd3a625776feb35b2061e3524d020f457b43 |

在两个独立的 Git 归档副本逐笔实际应用补丁。直接 R3 与 R2 加 R3 增量的 655 个文件内容和权限相同，树清单 SHA-256 为 b2db3e22efb3e5e89207fc079c84582eacd0fb8a91b7c4321dc8d6049b0ea2fc。Node 24.14.1。用于独立 HTTP 复验的固定协议归档 SHA-256 为 0c5e174a9d858e3dedbe2de3ae337e148ee213038e4de3c209d4544c2d592675。

## 成绩单

| 范围 | 结果 |
| --- | --- |
| SDK、类型与暂存构建 | npm run build 退出 0。固定 SDK 实物 SHA-256 为 070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b，安装 SDK/模块边界 2/2 |
| 账本、A2/A3、Claude 和旧 handler | 97/97，其中交付相关 38 项、旧 handler 59 项 |
| 继承 R2 的独立回归 | 已纠正的九条独立断言 9/9 |
| 本轮独立 HTTP | 25 项之中 23 通过、2 失败。两条失败均可重现未经授权历史归零 |
| 普通开轮、并发、幂等 | 真正的合成 turn/start 到达 STDIO 前已有 reserve 和 dispatch。普通成功、同 ID 同指纹的跨进程和重启返回缓存、异载荷 409、不同 ID 争一名额为 200/429，皆通过 |
| 派发前与派发后 SIGKILL | 前者已收 thread/start、未收 turn/start，重启后计费 0、释放 1、剩余 1，同 ID 成功一次；后者夹具已收到 turn/start，重启计费 1、未结算 1、同 ID 502、新 ID 429，仍只有一轮 |
| R2 历史种子原反例 | 正常 19 次账本已有 18 历史加一条已结算记录；删除首行后 HTTP 503 MODEL_PLAN_LEDGER_SEED_INVALID，没有额外版本探针、app-server 或 turn/start |
| 种子结构和绑定反例 | 重复、错序、错待对账计数、错硬上限、错迁移 source、错 schema，默认生产账本路径缺种子，以及已对账但缺来源，全部 HTTP 503 专用码。每项 provider 原始事件计数 0，坏档字节原样保留 |
| 合法旧账与新账 | 旧 v1 合法种子缺 boundBudgetCap 正常接受，未被改写；0 字节新账仅生成一个 count=18、pending_reconciliation、boundBudgetCap=1000 的种子。两者首轮 200、重启同 ID 200、新 ID 超额 429 |
| 其他损坏与上限 | JSON 损坏、未知种类、父路径实际为文件均 503，开轮 0；硬上限 1001 配置失败，1000 实际可用 |

## 阻塞反例

用普通 HTTP 生成的真实合成账本保有一笔已派发、已结算回合，并沿用原 cap=19 的条件及固定配置。将首条历史种子的状态改成 reconciled、count 改成 0，添加完全自造、从未经账户数据或业主授权的文本来源。两次分别使用可解析时间戳与明文的非日期字符串。两者都返回 HTTP 200、启动一条独立版本探针和一个合成 app-server，各派发并结算一个额外的 turn/start，使 recordedRealCalls 变 2、historicalCount 变 0、remainingCalls 由 0 变为 17。外部真实账户仍待对账，本轮没有使用任何来自账户的对账凭据。

server/mimi-sidecar/ledger.ts:222–246 对 pending 锁定 18；对 reconciled 仅要求日期和来源字段非空，随后直接接受账本自报的任意非负 count。server/mimi-sidecar/ledger.ts:376 把该值用于预算。该入口没有把声明的来源或批准记录与实际授权关联。反例一使用格式正常的时间，反例二证明时间字段也未校验。交付方验证覆盖缺省来源的 malformed 情形，本轮反例覆盖字段齐备但来源无权威依据的情形。

结论只适用于固定 R3 栈。依照最后返工停止条件，本轮未启动真实采集、未再次派发修复。其他独立工作可以沿用已签的窄范围证据，K0 严格硬预算和真实账户对账仍待解决。

## 原始证据

- 输入、散列及批次分别在 input/、input-sha256.txt 和 tree-equivalence.json，SDK 构建产物身份在 build-identity-sha256.txt。
- 测试为 node --test --test-reporter=tap 加 ledger、wire-recorder、version-guard、claude-stream-json、handler 五个测试文件，输出见 relevant-tests.tap。
- 新探针通过 node qa-a6-r3.mjs <隔离源码> <空证据目录> <固定schema档> 执行，同一目录独立 JSON 附各请求与原始 provider 子进程事件。两个失败标签为 reconciled-arbitrary-nonauthoritative-source 与 reconciled-nondate-nonauthoritative-source。
