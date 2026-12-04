# Elsewhere v2 · 独立门禁与停复条件

2026-12-05。固定候选 V16 d85256827169d3d94e91296aeed10276f79b841f，SDK SHA-256 070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b。只读重核 H 源码对象、基线文件与验收读回。源标签 expert-v2-v16-source 解引用是 V16，integration 是 50908761097667186537172501e3e4e24979709c，main 是 ffdb8baebf3a43dc194c32292600eba5ab9df6bc。证据检查点与 append-only 索引存在，K0 封存未成立。按 v2 业主决定，原版验收依据固定源码规格，历史 UE 实机和成对媒体均不作正式门禁。 [v2 计划](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/reports/EXPERT-execution-plan-v2.md) · [追加证据索引](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/evidence-index.jsonl) · [基线清单](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/baseline/2026-12-05-d852568/SHA256SUMS)

**G1 FAIL，正式 0/90。G2 BLOCKED，D2 现状 0/30、对照 0/120、K3 0/240。** 90 对应规格的覆盖数和实际签收分开。首次 C1 为 11 条正向片段、3 条未证明、76 条未跑，续跑取得 M1 本地普通路径九步证据，尚无经过阶段判定更新的 90 项总数。B3 R1 独立对照中 60 个断言的 38 通过、15 失败、7 跳过是 Bun 结果。Node 则因解析格式错报 0/0/0。两路都退出 1，均不能代替正式 AC 计数。 [C1 原始 CSV](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/c1-audit/2026-12-05-d852568/ac-90-c1-audit.csv) · [C1 九步读回](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/baseline/2026-12-05-d852568-continuation/m1-browser-visible-chat-locator/journey.json) · [B3 逐项覆盖](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/b3-initial/coverage-90.tsv) · [B3 真实聚合](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/b3-initial/logs/b3-execution-summary.json)

PASS 只对该门禁指定范围有效。FAIL 表示有实证不满足门禁、或交件观察到缺损。BLOCKED 表示有明确未满足的前提。UNRUN 表示正式用例尚未执行。纯 V16、补丁叠包、离线夹具与有头普通入口分别记证。

| 门禁 | 判定 | 当前证据与恢复 |
| --- | --- | --- |
| K0 | FAIL／未封存 | 源码固定与执行基线已归档。构建门禁通过，Node 594/595（跳 1），Vitest 1/1；A4/A5/A6 等候选有实证失败，C1、D7 和 D2 基线欠缺。 [构建退出码](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/baseline/2026-12-05-d852568/checks/exit-codes.txt) · [全量输出](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/baseline/2026-12-05-d852568/checks/tests.log) |
| K0 29 场／30 冷启 | UNRUN 正式门禁 | 无头 29/29 与预算重算一致。无头冷启 30/30，p50 1.945 s、p95 2.833 s、max 2.970 s。另有隐藏浏览器普通体验，但无候选相同的有头 29 场、30 冷启。 [29 场原始](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/baseline/2026-12-05-d852568/history/v16-perf-headless.json) · [30 条原始](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/baseline/2026-12-05-d852568-continuation/cold-start/samples.jsonl) |
| K1 | BLOCKED | K0、E1 与 A2/A3/A6 路由账本未闭环。保持 0/120；先冻结实验排程再开短真实通道核对。 |
| K2 | BLOCKED | K0 封存、K1 选型未通过。D3–D6 草稿和故障样本可审，不能视为实现合流。 |
| K3 | BLOCKED | K2、E1–E6 全部实际条件未完成。留出封存未开；当前无可报告正式成功率或 p95。 |
| K4 | BLOCKED | C2–C6 与 B3/B4 正式门禁未闭，0/90。C1 包含正向片段，不能替代逐项签收。 |

## 31 个工单状态

| Case | 判定 | 最近范围与恢复条件 |
| --- | --- | --- |
| A1 | PASS（身份及处置范围） | 固定分支、标签、候选身份相同。20 项均重验摘要，2 项相同免移植、18 项放弃整文件移植，原内容保留。 [逐文件证据](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/a1-porting-review/README.md) |
| A2 | PASS（显式清单） | R3 独立 16/16、相关 74/74、构建/安装。三个严格反例全被拒。真实已装 0.173.0 的 484 个协议文件一致。普通 stage 用合成回合通过，正式真实启动须绑定归档。 [报告](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/a-lane-preflight/A2-R3/QA-A2-R3.md) |
| A3 | PASS（夹具范围） | A2 R1+A3 R1 独立 8/8、作者 9/9、兼容 69/69。真实路径记录目录和真实档位证据留给 E6；集成重测依赖最终 A2/A6。 [回执与脱敏原始](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/a-lane-preflight/A3-R1/independent-readback-r1.json) |
| A4 | FAIL | R1 精确栈普通入口在 A6 初始报错 502。A4 独立重复排程 1.24ms，通过阈值；缺来源 RPC、缺终态 ID 和错误注入参数仍被接收。R2 已落启动。 [实测](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/a-lane-preflight/A4-A5-R1/QA-A4-A5-R1.md) |
| A5 | FAIL | R1 内层串轮、缺末态、仅 start mark 和冲突时钟仍误认完整；抓轨工具未走标准 stage，且错匹配输入。R2 已落启动。 [实测](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/a-lane-preflight/A4-A5-R1/QA-A4-A5-R1.md) |
| A6 | FAIL | R1 生产栈 tsc 12 错，普通入口 502。已证开轮前强杀被计费。修完冷启动、跨进程幂等和老 18 回合/用量对账再放行。 [types](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/a-lane-preflight/A6-R1/typecheck-clean.log) · [账本读回](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/a-lane-preflight/A6-R1/ledger-only-readback.json) |
| A7 | UNRUN 正式／无头通过 | 隔离普通输入、合成规划 3/3，max 0.83 帧。保留有头外部帧与确切输入锚。 [原始帧时刻](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/q-lane-initial/run/a7-calibration-samples.jsonl) |
| A8 | PASS（独立回种敏感性） | 锁、残影、二次提交三种真实回种皆使红。原交件缺证据自动判红，须只继承独立修正版；此项绿证明门禁能见故障。 [红/绿及复现](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/q-lane-initial/README.md) |
| B1 | PASS | 固定只读 UE 537c21ccd68c38a714bd0c253504612e204e5a9d，PR69 1750eb9f367fd1536390d43899c444d0eb1bb671 为工程参考；排除本地 LCMovement.cpp。 [对象/源码](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/reports/EXPERT-v2-B-source-spec-inventory.md) |
| B2 | PASS（K0 初版） | 27 与 73 的并集确有 90，显式保留至少 7 项源码/资产不足。逐条判据未决项不得进产品 PASS。 [90 项规格和边界](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/reports/EXPERT-v2-B2-source-spec-next.md) |
| B3 | FAIL | R1 Bun 38 通过、15 失败、7 跳过，退出1，270 文件；Node 报 0/0/0，映射和校验缺陷，21 项纯规格。正式对等为0。R2 已派。 [独立验收](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/b3-r1/QA.md) |
| B4 | BLOCKED | 两次各 9 项已独立复查；第二批 5 差异、1 输入子规格一致、3 限制。完成 B3 对应动作及待决定规格后再签正式抽样。 [固定 Git 对象复核](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/reports/EXPERT-v2-B4-QA-continuation.md) |
| C1 | FAIL | 全量矩阵存在；实际普通路径只覆盖片段。保持已有分母口径，下一轮按 B3 可跑普通入口和已知 M1 差异继续。 [原始 C1](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/c1-audit/2026-12-05-d852568/ac-90-c1-audit.csv) |
| C2 | BLOCKED | 等 C1/B3 与 K0。M1 九步普通本地头less诊断可复用，不能放行全部旅程。 |
| C3 | UNRUN | 没有本轮产品代码改动。等待 K0 封存，之后按相关功能小步验证边界和宿主行数。 |
| C4 | UNRUN 正式／同机子测通过 | 编辑 4/4，哈希真实改变；篡改 tick 3 真实分岔。待同一正常入口造物+推动+重开，用双机逐 tick 对账。 [两次哈希](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/c1-audit/2026-12-05-d852568-continuation/continuation-checks/tick-hashes.json) |
| C5 | UNRUN 正式 | 从固定 U/R/V16 预登记 F/SL/SR/J 测法及容差。固定源码已发现胶囊尺寸差异，完整原版加速和摩擦未知。V16 短测保持诊断。 [预登记](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/C5-preregistration.md) |
| C6 | BLOCKED | 离线可重放生产和普通入口十分钟在线的需求/工单口径未统一，短样本已有较早候选，仅该路径通过。实际有界真八通道还缺正式接收器、数据约定和清理；D-29 内部试用。 |
| D1 | FAIL | 五项历史失败现象及可疑分母已分级，缺逐回合线路不能核实就是历史 18 的五项。可先冻结已证成因和未知字段。 [历史证据索引](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/reports/EXPERT-v2-D1-historical-failures.md) |
| D2 | BLOCKED | 0/120。A2、A3、A6、E1 和真实路由预检先闭合。K0 独立 A 30 与 K1 四组严格交错的排程冲突须冻结。 |
| D3 | BLOCKED | K0/K1 未过。旧 v3 草稿有 tsc、超时误报、取消残影，保持失败历史。 |
| D4 | UNRUN | 明示「暂定」的本地粗框 350 ms 尚无正式证据，fixture 的模型轮廓不代替它。 |
| D5 | FAIL | 纯 V16 规划中取消线框 431→431，先拒绝后迟到成功 rev0→1；建造取消与真实写入分别判。 [取消原读回](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/q-lane-initial/reviewed-run/gate-2-cancel-ghost.pure.json) · [迟到原读回](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/q-lane-initial/reviewed-run/gate-3-late-second-commit.pure.json) |
| D6 | FAIL | 纯 V16 第二标签释放首槽 8.650 s 没自动进，不到 1 秒提示尚未测定。 [纯候选原读回](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/q-lane-initial/run/gate-1-dual-tab-lock.pure.json) |
| D7 | UNRUN 正式／先导校准 | 六个匿名历史案例，双盲适用的 13 个判定一致，有预置答案 12/12，每人相同分母；造物四轴未覆盖预置反例全套。 [盲评证据](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/d7-calibration-r1/README.md) |
| E1 | UNRUN 正式 | 规则草案存在，D2 排程和 D7 校准阈值须预登记在采样前。 [草案](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/reports/EXPERT-v2-acceptance-prereg-draft.md) |
| E2 | UNRUN | 留出封存保持，K3 才核对哈希并打开。 |
| E3 | UNRUN 正式 | 六个匿名历史诊断只测试规则，独立两人评分已回收。正式开发题/留出题及业主抽查尚未运行。留出未开。 |
| E4 | UNRUN | 已复用 n=240 时双侧 CP 临界 5 失败的预计算。无实际分母，不报告区间。 |
| E5 | UNRUN | 两台机器复现缺第二机产物、运行结果。 |
| E6 | BLOCKED | HTTP 200/catalog 仅说明默认选项，实际 turn model/effort/Fast 和账号对账未到手。 [只读返回](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/baseline/2026-12-05-d852568-continuation/provider-readonly-preflight.json) |

## 下一独立步骤和复跑触发

1. D7 已完成第一批历史盲校准。在启动正式采样前，按相同规则补可预先核实的各维负例并固化 E1 的排程与容差。候选由相同输入和证据规则评估，失败路径和 D-29 照旧。
2. 正式有头 29 场/30 冷启可以独立排队，启动前要有不会夺走用户焦点的隔离有头环境、同候选身份和复跑命令。本次只有已归档材料，不用无头重跑计正式。
3. 受阻付费线保持暂停。精确候选同时通过 CLI 与实际 schema 拒绝、A3 产物、A6 跨进程幂等与真实余额、E1 登记后，才以一次普通低成本短回合确认服务端实回显。未知或不符则不发剩余样本。K0/A8 失败反例已证实，只在明确新补丁与产物身份后复验。留出和用户档不参与当前校准。
4. §7 明确业主人工抽查约 10%、提供源码不足判据、D-29 法务。E1 写明须预先登记规则并以提交时间为证，文本未逐项要求业主批准 QA 的校准操作；但 D2 排程取舍影响机动额度与实验效度，应由计划责任方冻结，并在涉及业主决策范围时另行记录。正式盲评分歧由业主裁定。
