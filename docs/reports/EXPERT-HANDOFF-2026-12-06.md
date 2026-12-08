# Elsewhere（心想事成）体素版专家评审交接 Prompt

证据截点为 2026-12-06 22:49（北京时间）。这是独立评审任务。请先只读核对证据，给出架构取舍、关键路径和验收顺序，暂不接手实现、合流或发布。我们需要你判断为什么多轮修复通过了局部测试，却反复卡在普通玩家闭环，以及继续迁移是否应沿当前合流基线推进。

## 1. 请保留的产品目标

1. **第一优先是最小可玩闭环。** 进入草原，人物可控，移动和碰撞符合物理规律，画面有光照和阴影。通过简洁的对话框发送普通中文指令，立即清空输入并显示回执。等待期间人物仍可移动，世界固定步继续推进。用真实本机 Codex 订阅规划，默认 GPT-6.2 Sol、中等推理、Fast，玩家可按实际模型目录选择模型、推理强度和 Fast。首次可见粗框、持续施工、最终渲染和落档连成同一轮。人物可走到造物前，发生真实碰撞、穿过合法开口或使用楼梯。小马尺度和步态合理，飞机能持续低飞，木箱可推，瀑布和水池有动态水体。取消或拒绝不留下造物或写档，成功只提交一次。
2. **完整目标仍是 90 项心想事成能力。** 以 Elsewhere UE + MIMI 为参考，功能、步骤、反馈、失败和澄清分支按能力逐项验证，呈现允许不同。AI-02 语音排除。用户曾明确要求最小路径最终做真实原版体验对照，专家执行方案 v2 §0.1 又记载 90 项以只读源码规格为判据。请建议如何为两者分别签收，并明确哪些结论需要业主确认，避免把两种证据混为一谈。
3. **可确定重放及视频数据导出。** 同一输入日志重放两次，世界哈希逐 tick 一致。在线施工与离线演出逐帧对齐，包括初始粗框、模型修订、取消和清屏。一个完整 10 分钟 episode 要以 720p30 导出 RGB、深度、法线、实例 ID、部件 ID、语义 ID、运动矢量、相机，WebDataset 分片和 manifest 完整。按 D-29，在法务确认前只内部试用，manifest 记录实际规划模型与使用限制。
4. **保留已定速度门槛。** v2 中首个收令反馈 p95 ≤100 ms、暂定粗框 p95 ≤350 ms、首个模型轮廓暂定 p50 ≤5 s、p95 ≤10 s、整体可用 p50 ≤15 s、p95 ≤30 s、冷启动到可控首帧 p95 ≤5 s、正确完成率 ≥95%。720p 有头 Chrome 帧时 p95 ≤20 ms、p99 ≤33 ms。原始需求还有首个施工 ≤8 s、区块编辑 p95 ≤120 ms 和主线程每帧编辑接纳 ≤4 ms。请说明如何把反馈、粗框、可见施工、可用成品和第一次真实交互分别计时，以及存在口径差异时该定哪个门槛。

## 2. 固定身份和边界

| 对象 | 版本与状态 |
| --- | --- |
| 本地 `integration` | `a0760173ed5d8a51e3c02e3a748aedc558effc54`。最近运行时合流 `ce9ad652df1594096d6997588af660a77fe749ff`，之后到当前提交只改工作规则文档。集成验收树在 `/Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel`。 |
| 当前用户试玩 | `http://127.0.0.1:29354/`，通过在线候选清单确认是 V16 `d85256827169d3d94e91296aeed10276f79b841f`。与当前合流候选不同，旧版证据只作行为对照。 |
| 主仓库和 H 归档 | `/Users/maoruibin/extensions/github/elsewhere-voxel`；`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H`。`main` 锁定在 `ffdb8baebf3a43dc194c32292600eba5ab9df6bc`，本地无 remote。禁止 push、添加 remote 或修改 main。 |
| SDK | 固定 ForgeaX `0.0.0-dev.aca315b7e93a`（WebGPU + Rapier）。固定包位于主仓库 `.runtime-cache/engine-local-aca315b7/package/forgeax-engine-0.0.0-dev.aca315b7e93a.tgz`，SHA-256 为 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。禁换引擎、禁升级。 |
| 原版 | `/Users/maoruibin/extensions/github/elsewhere-ue` 只读。正式参考标识 `537c21ccd68c38a714bd0c253504612e204e5a9d`。最近只读核查见 UE 5.8.4 已安装，当前 checkout 在其他 SHA 且有用户改动，固定资产子模块未检出，核查时 UE 游戏和桥接端口未监听。用户此前说明曾正常运行，当前运行情况须另核。PR #69 的 ForgeaX 水体、物理和运动仅作实现参考，可查看已拉下的 `/Users/maoruibin/extensions/github/elsewhere-ue-pr-69`。 |

按 v0.5 用固定步、`ModuleDef`、服务 token 和注册表。确定性模块禁用 wall clock 和无种子随机数，大编辑用压缩 op。共享 `src/contracts` 由 C 审核落地，游戏装配入口由 H 负责。保护现有存档、凭证、封存留出题和其他活动工作树。当前已获授权的开发路径是 Gemini 桌面 Neon Task，本次仅评审。若需要改开发通道，或裁剪验收范围、提高预算，列给业主决策。

## 3. 事实、进展和缺口

以下证据都可从 H 的主验收档案定位。技术门禁、合成回包、真订阅、用户试玩和对等签收必须分别判断。

| 项目 | 已证实与未达项 |
| --- | --- |
| 静态小屋闭环与首帧 | `ce9ad65` 清装、SDK、类型、构建和边界检查通过。Node 572 项中 571 通过、1 跳过，Vitest 1/1，另有 5 条 Chrome 诊断通过。慢门框此前可复现过早发送和 `buildAnchor` 空场景异常，首帧防护已合入。普通草原入口经实际产品 HTTP sidecar 和**合成 Codex app-server**发送小屋，输入清空，等待期间 W 移动 1.938 m、世界 tick 1→39；唯一小屋可见并落档，撞墙只前进约 2.2 mm，后退和普通刷新正常。真实模型 0 次。此证据不能签收真实订阅、开放造物和动态行为。双标签首档释放后约 8.5 s 仍无法自动进入，正常刷新才恢复，待修。冷启动诊断环境负载不齐，样本不足以判性能通过。 |
| 流式生成与用户体验 | 用户实际遇到过首次画布慢、发送后等待、约 27 s 后超时、复杂场景失败、飞机被按静态地面物体处理、小马不相似或比例不合适，以及对话框过多次要工具。当前单一候选未复验这些真实模型情形。早期合成流式组合在 10/10 构件到齐到修订可见间另耗 13.527 s（单样本）。请把模型、协议校验与放置、后台施工、主线程接纳分别定位，勿把它推定为当前版本的真实 SLO。 |
| 驿站 R2 | Gemini 已交付 5 个文件。隔离 QA 冻结候选 `8386a8643ea430c48402a1c35b0a2704846ec4dd`，来源基线 `e8d58cfc6d917fcdb331fe293bed9431f23a5e13`。12/12 定向测试通过，固定 SDK、类型、构建和边界通过。直接几何校验能识别原样例内角旁首阶的卡阻并有界修整，但使用**原始模型样例**的内外侧两条普通玩家路径都在生成阶段报 `Unknown construction preview module: stair-step-1`，修订仍 0，尚未到达行走验收。历史普通内侧约相对 x=1.109，按 W 96 tick 卡脚高 1.0024 m。验收要求内侧转角 1.20–1.32 m，二楼 2.70–2.82 m，不跳、不移内部状态、不关碰撞，外侧路径、拖镜和刷新都须复验。e8d58cf 不是当前合流祖先，未合入。 |
| 施工与录制 | `5207a7f6e909382fc2cf905832e293e927f46b9f` 是在 e8d58cf 上仅加 `game.mjs` 和 `game-construction-host.ts` 的几何重绑诊断候选。此前独立验证了几何重绑路径；正式录制中首粗框 tick 62–68、取消粗框 tick 399–427 在线可见，下载档离线都缺。36,001 个世界哈希在两次重放一致，这只证明世界状态。录制 R1 已交，13/13 定向测试通过；正式字节上反例仍失败。第 1 tick 实际粗框锚点 [0,0,8]、宽 4 格，文件却用第 2 tick 最终锚 [4,0,8]、宽 12 格来回放第 1 tick。解码/回放的 run 只有一套锚点和模块。R1 不合入。R2 已封装源码与反例，尚未派发成功。把驿站与 5207 组合只拟作定位依赖，用户叫停前尚未执行。 |
| 自主运动、材质和水 | 同一普通入口夹具下，V16 小马移动 0.827 m、低飞鸟移动 4.098 m，分别有 4/2 个活动部件及原生刚体，当前合流两条都拒绝且版本 0。蓝石拱门与石拱门几何相同，当前 schema 只允许 `stone`，`blue-stone` 502、版本 0；灰石可生成、可走穿。自主运动 R1 已由 Gemini 接单并有在途源码，22:49 前无正式交付。已见共享契约草案，需按 C 的路径审核旧档、旧回包、放置、固定步和动作状态。瀑布、鱼池、木箱可推、普通飞机、小马可辨识度及双非空档隔离，仍须对同一当前组合候选验收。历史水体和动态物体专项证据不能替代它。 |
| A6 及真实模型 | 项目账本真实经过夹具验证，历史 18 次保持待对账并计入预算，真实普通入口仍未签收。3 份项目历史真实读回哈希匹配，账号侧可关联逐回合 0/18。ChatGPT 用量页能给按日/模型等汇总，不能逐回合匹配。19:53 的三行浏览器审核记录是 0 真实调用夹具，已排除。就现有流程，正式 A6/K0 仍需供应商明细或业主明确修订判据，取证与 Gemini 开发和零调用 QA 并行。请判断是否可在完整保留 18 次占用、正式历史对账未签收条件下，由业主明确批准少量前瞻真实 E2E 并逐次记账。既有文件 v2 两侧各 1000 次为总上限，旧 E2 开发期 200 次为另一范围，现阶段不要以任何一条自动追加调用。 |
| 90 项完成度 | B2 两稿覆盖 90 个规格 ID，与 90 个 AC 目录一致。90 个判定文件均待独立验收，正式对等 0/90。72 份候选 JSON 指向旧祖先 `250fcfae`，18 份没写游戏 SHA。体素侧有截图的能力 10 项，有视频的能力 10 项，原版成对媒体在归档中为 0。老候选单测和 29/29 场景性能成绩不代表当前合流或实机对等。 |
| 执行与恢复 | Gemini 桌面 Task 可读时录制 R1、驿站 R2、运动 R1 实际接单并写盘。独占目录选择器对部分目录禁用确认，精简体积未解决。驿站和运动用既有授权项目父目录，任务明确只读写各自子目录并读回本地 `STARTED.md`。桌面观察曾空窗、丢控件 ID、超时，共用窗口曾切去别的任务。已发现桌面控制层超时信号，未证明是 Gemini 供应商配额。最后只读核查运动仍无 `DELIVERY.md`，按业主请求停止新派工、合流和新验证，保留已启动的外部工单与文件。 |

**反复返工已有三条可复核的原因。** 试玩、合流和工单候选使用不同 SHA，早期绿灯无法迁移。驿站定向测试覆盖修阶，但漏掉了修阶结果进入玩家施工预览的接缝。录制定向测试覆盖阶段时点和最终几何，但漏掉了同一轮内几何改变时应保留首粗框。A6 另有独立的历史证据缺口。具体协议缺陷是否同源，以及该如何归并所有权，请按原始记录复核。

## 4. 请专家实际回答

1. **给一个明确的技术路线选择。** 在当前 integration 上整链修复、从 V16 可玩线提取可验证行为再汇合、或重建规划到世界接纳的薄链，选出首选并列证据、最小验证代价、失败退路。明确哪些已通过的源码或证据能复用，哪些只可保留为反例，避免整包回滚。
2. **画出实际关键路径。** 从输入/快速回执 → 真实 Codex 和请求身份 → 初始粗框 → 模型修订 → 构件渲染和碰撞成对接纳 → 事务/存档 → 角色交互 → 在线与离线回放。逐段列唯一负责人、共享状态、契约和正常/失败/取消分支。重点解释预览旧模块 ID 与权威新模块 ID 的重绑、早晚锚点快照、关卡刷新和动作持久化，给出承认真实模型不确定性时仍可重复的架构。
3. **给出按前置依赖排序的最小交付清单。** 用 3–6 个工单覆盖 P0，明确每单输入 SHA、写入边界、证据、通过条件与合流点。哪些可以并行，哪些必须在同一个候选内一起完成。评估是否先解决施工/录制共用协议，再收驿站和运动，并给出可检验理由。不要把 90 项移出最终范围。
4. **制定两层验收。** 基础闭环先用一条普通玩家路径完成发送、等待可动、生成可见、真实交互、取消/刷新，再验证驿站、飞机/小马、瀑布及完整录制。列出正负例、盲留出题、数据分母、适用候选、证据格式、1 次小请求的真实模型和 Fast 预检、预算上限与停止条件。区分模块单测、回包夹具、真实个人订阅、固定候选试玩、原版源码规格和 UE 实机体验对照，逐项说明能支持何种结论。
5. **明确必须由业主处理的决定。** A6 的官方证据或规则修订、原版实机与规格口径、固定资产授权、D-29 法务，以及若 Gemini 桌面持续不稳定是否换协作通道。请给出能直接作答的选项。列明哪些工作可立即开展，不把每项外部依赖变成整个项目的串行等待。
6. **给一页可执行结论。** 先写三条最重要的判断、最短可试玩验收路线、未来 48 小时内最有鉴别力的验证和完成定义。凡根因证据不足，标为假设并给一个能证伪的试验。明确为什么本轮不会再出现「局部绿、玩家入口红」的循环。目前先交评审，不要改代码或自行启用付费调用。

## 5. 证据入口

- 权威要求与既有方案。[实施需求 v0.5](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/implementation-requirements.md) · [架构规范](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/dispatch/ARCHITECTURE.md) · [工作及合流规则](/Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/docs/dispatch/COMMON.md) · [专家执行方案 v2](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/reports/EXPERT-execution-plan-v2.md)
- 统一状态和当前原始证据索引。[QA 主记录](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/QA.md) · [静态闭环夹具原始读回](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/ordinary-full-stack/attempt-3/readback.json)
- 驿站 R2 对照口径。[交付说明](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-cp04-inn-r2/DELIVERY.md) · [独立定向测试](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/cp04-inn-r2-independent/targeted.tap) · [内侧入口失败读回](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/cp04-inn-r2-independent/ordinary-inner-original/failed-state.json) · [外侧入口失败读回](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/cp04-inn-r2-independent/ordinary-outer-original/failed-state.json)
- 录制、运动与材质。[录制 R1 独立收件](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/cp05-rec-r1-independent/QA.md) · [录制 R2 返工单](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-cp05-rec-r2/QA-RETURN.md) · [自主运动返工单](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-autonomous-move-r1/QA-RETURN.md)
- 外部验收与正式覆盖。[A6 逐回合索引](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/a6-history-local-match-index.json) · [UE 环境预检](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/original-ue-recovery-preflight.json) · [90 项终验报告](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/reports/QA-final-acceptance.md) · [原版 B2 规格续查](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/docs/reports/EXPERT-v2-B2-source-spec-next.md)
