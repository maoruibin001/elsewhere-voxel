# Elsewhere 体素版 · v2 恢复执行与验收续报

2026-12-05，固定源码 `d85256827169d3d94e91296aeed10276f79b841f`，固定 SDK `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。沿用原计划 K0 之前的范围。Gemini 桌面应用负责实现，独立 QA 只做取证、复验和合入判定。

## Gemini 恢复与派工

原有任务在 Try again 后一度恢复运行，后又报 `The session ended unexpectedly`。应用重启后，使用曾在本机真实落盘的「Elsewhere 原版造物机制对齐」和「草原冷启动」已有会话，分别续接 A、Q。新任务失败与桌面自动化超时均有观测。未获得能解释所有终止的服务端根因。旧会话曾明确报告目录没有向该会话放行，应把界面文件夹标签、实际本地工具读写和服务调用分别核实。

恢复有效的证据是两个新 `STARTED.md` 及正确目录内的真实候审文件，均声明同一 V16 SHA。A2 R1、A3/A6 R1 也已通过桌面 Neon Task 分别派发，真实启动标记已落盘。任何返工候选分别检查，拒绝把初版发布到玩家环境。 [A 启动](../../acceptance/baseline/2026-12-05-d852568-continuation/gemini-a-started.md) · [Q 启动](../../acceptance/baseline/2026-12-05-d852568-continuation/gemini-q-started.md)

桌面共用窗口期间出现过会话和已选文件夹变化。发送前按当前窗口标题、任务模式和 Elsewhere 目录重新核对。未在其他项目会话发送 Elsewhere 的提示。B3 已重新提交并实际写出 STARTED。正式派发记录以 Gemini 回执与指定目录的实际文件为准。

## 新增独立结果

| 关口 | 结果与范围 | 原始证据 |
| --- | --- | --- |
| 启动 30 次 | Chrome 158.0.8127.108，无头 Apple WebGPU，30/30 新进程校验通过并用 W 实测移动。首个可控位移 p50 1,944.8 ms、p95 2,832.7 ms、最大 2,970.1 ms，均在 5 s 内。保留一个回合的刷新式测试脚本；操作系统/GPU 缓存没有人为清。正式有头 30 次仍无结果。 | [原始 JSONL](../../acceptance/baseline/2026-12-05-d852568-continuation/cold-start/samples.jsonl) · [摘要](../../acceptance/baseline/2026-12-05-d852568-continuation/cold-start/summary.json) |
| C1 M1 本地快道 | 无头 Chrome 普通对话加键鼠通过 9 步，退出码 0，页面异常 0。新档→建屋→一层→增层→真实步行到二层→二层拒绝撤销仍 rev2→出屋撤销 rev3→关闭再开保留原件→同一房屋门框改蓝 rev4。首次测试报告多个可见提示匹配导致测试器报错，收窄到对话日志后同动作复验通过。内置浏览器续验当时无可用 surface。这些结果是指定本地快道和独立环境的普通入口诊断。 | [首轮](../../acceptance/baseline/2026-12-05-d852568-continuation/m1-browser/journey.json) · [复验](../../acceptance/baseline/2026-12-05-d852568-continuation/m1-browser-visible-chat-locator/journey.json) |
| C4 编辑重放 | 现有 Node 4/4。体素填充/清空、结构删除/撤销、火源/检查点、材质/恢复的两次重放逐 tick 相等，各用例中世界编辑确实改变哈希。改变同一次 tick 3 编辑，首次偏离在 tick 3。同机针对性诊断。 | [原始测试与哈希](../../acceptance/c1-audit/2026-12-05-d852568-continuation/continuation-checks/README.md) |
| B2 源码规格 | 初版 27、续版 73，重合 10，并集与 90 个 AC 精确相同。续版的 162 处引用由 87 个固定 Git 对象校核。至少 7 项有明确记录的分支或固定私有资产证据不足。B3 的 90 项可执行用例和普通入口签收仍未完成。 | [B2 续查](EXPERT-v2-B2-source-spec-next.md) |
| B4 续轮 | 独立复核 9 项。FX-05、WB-08、FX-02、TX-03、BE-05 已出现源码明确差异；AI-03 输入子规格一致；WB-09、BL-07、WB-07 仍需核口径或资产。 | [B4 续轮](EXPERT-v2-B4-QA-continuation.md) |
| 游戏真实模型通道预检 | 在线 V16 的只读 status/catalog 返回 HTTP 200，默认 GPT-6.2-Sol / medium / priority，模型目录支持 Fast。没有真实回合回执，不能推出本回合有效档位。 | [只读预检](../../acceptance/baseline/2026-12-05-d852568-continuation/provider-readonly-preflight.json) |

## 首批 Gemini 实现与退回

| 工作单 | 实际实施与复验 | 处置 |
| --- | --- | --- |
| A2 版本守卫 | 第一份补丁可应用，开发夹具 4/4，独立 3/6。无可选环境变量及两个非精确 0.173.0.1 的反例均能开启夹具回合。 | Gemini R1 的原反例复跑 6/6、相关测试 69/69、固定 SDK 构建通过。补验多出一条声明的相对 schema 归档缺失仍放行，R2 已在 Gemini 提交。 [A2 复验](../../acceptance/qa-v2/a-lane-preflight/A2-initial/QA.md) · [R1 反馈](../../acceptance/baseline/2026-12-05-d852568-continuation/gemini-a2-r1-feedback.md) · [R1 新反例](../../acceptance/qa-v2/a-lane-preflight/A2-R1/QA.md) |
| A3 线路记录 | 第一份补丁开发夹具 3/3，独立 2/8。合成图片、账户和令牌别名进入线路日志，默认请求档位误作实际，矛盾或迟到用量处理失效。 | 首次退回和 A6 R1 并行以连续补丁交付，真实调用维持 0。 [A3 复验](../../acceptance/qa-v2/a-lane-preflight/A3-initial/QA.md) · [R1 反馈](../../acceptance/baseline/2026-12-05-d852568-continuation/gemini-a3-r1-feedback.md) |
| A6 持久账本 | 第一份补丁开发夹具 2/2，独立 3/9。显式健康账本可防配额竞态；普通入口未配置账本则允许未记账回合；重启可重发，甚至不发 turn/start 也能误扣次数，未知旧账本记录可吞历史占用。 | 已用 Gemini Task 发回同一工作包。纯合成模型夹具，无真实账户、真实模型调用。 [A6 复验](../../acceptance/qa-v2/a-lane-preflight/A6-initial/QA.md) |
| A4/A5 | Gemini 五补丁叠加后相关定向测试 3/4，另有两项 TS2322。A4 直接 STDIO 的时间偏差在一帧内，但产品回放入口版本探测 503，错序协议输入能拿到其他 RPC 应答；A5 Node 三段关联正例通过，仍接受异轮 trace，缺浏览器实录和跨进程时钟对齐。 | [独立精确失败](../../acceptance/qa-v2/a-lane-preflight/A4-A5-initial/README.md)。复修说明已放入本地工作队列。 |
| Q · A7/A8 | Gemini 已落盘候选测试脚本。生产者原套件有缺证据即红、天空误判线框及空闲观察 tick 失真的问题。独立改正测试后，A8 三个真实回种均按实际行为产生红灯。纯 V16 复现档位释放后未恢复、规划期取消留线框，以及先拒绝后迟到成功仍写入。A7 独立合成视频 3/3，最大 0.83 帧，仅无头夹具。 | [精确候选和原始复验](../../acceptance/qa-v2/q-lane-initial/README.md)。 |

D2 现状 30 次模型调用仍未执行。源码规格清单齐备仅指每项有核心可查源码，不产生自动对等判定。K0、K1、K2、K3、K4 仍未完整签收。基线检查与新交件的原始候选、退出码和证据分别登记。正式合流保持 `integration` 及 `main` 原位置。
