# Elsewhere 体素版 · 实现方案与需求文档

2026-12-02 · v0.5 · 依据 [architecture-and-agent-brief.md](architecture-and-agent-brief.md)，以及 elsewhere-ue `docs/forgeax-migration/` 的 01（91 项能力清单）、03（体素重制与言出法随方案）、06（接口契约）。基线 `ffdb8ba`、Engine `aca315b7e93a`、Modeling `77f74892193c`。本文是方案评审稿，不涉及代码实施。

**v0.5 相对 v0.4 的变化（架构与性能）**

1. **模块化架构成为一等需求。** 新增 `docs/dispatch/ARCHITECTURE.md` 作为架构与性能的权威规范，与本文冲突时以它为准。要点见新增的 §5.6。
2. **新增玩法只加文件，不改核心。** `Intent`、`WorldOp`、事件改为可声明合并扩展；配方、材质、行为、规则、环境预设、关卡都走注册表。
3. **性能写进设计约束和门禁。** 大编辑用压缩形式、热路径零分配、脏集合驱动、重活进 Worker、每系统有毫秒预算；每单交付性能场景，`npm run perf` 超线不能合入（§3.3）。
4. **模块入口改为导出 `ModuleDef`**，取代 `install(app)`；依赖只经服务 token。

**v0.4 相对 v0.3 的变化**

1. **功能与原版完全一致。** 呈现形式可以不同（体素对网格），但原版 91 项能力中，除语音 AI-02 外的 90 项都要具备，且能力范围和原版一致。之前排到「以后」的项（图片输入 AI-03、QuickJS 行为、规则、动态、Arena、Robocraft、旧 Web 关卡）都纳入本次范围。
2. **验收改为与原版一一对比加截图（第 8 节）。** 每个能力用同一步骤，原版和体素版各跑一遍，留成对截图或录像，加状态读回，逐项判定。
3. **语音本次不做。** AI-02 和 A 单移出本次范围。

**v0.3 的定稿原则**

1. **尽量复刻原版产品逻辑。** 原版指 elsewhere-ue 的 UE 游戏和 MIMI。凡是原版已有的行为，直接照原版做，不再拿来问。对应关系见第 2 节，每条都标了能力 ID。
2. **只有原版没有的才交给 owner 决策。** 共 8 项，已于 2026-12-02 全部选定，见第 11 节。纯技术选型由实施方按推荐定案，列在附录 A。
3. **最优先做出「心想事成」的效果，而且要快。** 时延线直接采用原版 03 号方案的速度预算，作为硬性验收，见第 3 节。
4. **原版游戏的必要元素必须有**：物理、光影、交互、施工演出、撤销与存档。见第 4 节，分别排进 M1 和 M2。
5. **语音本次不做**（v0.4）。
6. **视频训练数据的要求保留不变**（第 7 节）：录可重放的源、多通道对齐。它对 M1 的固定步和日志格式有硬约束。

---

## 0. 一页结论

1. **路线**：同源单页里由主游戏宿主独占写权，World、Renderer、Rapier 在同一线程。输入框、模型规划和伴侣页都只提交 `CommandEnvelope`；由宿主负责校验、提交和回执。
2. **「心想事成」照原版做。**
   - 已知配方由本地快道直接执行。
   - 开放描述走原版流程：先出粗框（`lgg_plan`），再逐模块生长（`lgg_module`，每块约 3 秒），最后一次性提交。
   - 不要求玩家点「确定」。Esc 只跳过演出，取消才撤掉未提交的作业。
   - 规划模型沿用原版：已登录的 MIMI Codex 会话，同时保留 Claude Code 适配。
3. **速度线**（取自原版 03）：
   - 本地短指令 p95 ≤ 350 ms。
   - 热配方粗框 ≤ 500 ms，小屋可进 ≤ 2 s。
   - 开放创作有效粗框 ≤ 3 s，首段施工 ≤ 8 s，整件 p95 ≤ 30 s。
   - 全程 60 FPS，帧耗 p95 ≤ 20 ms。

   原版 UE 的真实 MIMI 测试中位数是 38.8 秒，体素版的目标是比原版明显更快。
4. **必要元素进 M1**：
   - 草原地形、天空、太阳光与实时阴影。
   - 原版 3C：WASD、鼠标、Space、Shift 缓行 24%、5 m/s、F6 全景。
   - 叶级碰撞与可通行门洞、可推的动态物体、施工演出、撤销（上限 30）、检查点、重开续档。

   M2 加入：开放创作、环境预设（黄昏、夜、雾、太阳角、曝光）、基础运动行为、视角相对指代、部件和表面编辑。
5. **签收标准是与原版对等。** 按 elsewhere-ue 08 号文档的 `AC-<能力 ID>` 步骤，原版和体素版各跑一遍并截图对比。90 项全部判定为「对等」才算最终签收（M5）。语音本次不做。
6. **训练数据**：从 M1 起，固定步、逐 tick 输入、播种随机和规划原文全部入日志，可以离线确定性重渲染，输出干净 RGB、深度、法线、ID、运动矢量和相机。
7. **当前代码离目标最远的几处**：
   - 世界只是房屋配方，没有区块。
   - 存档整份重写，撤销存快照。
   - SDK 按 CI 摘要核对，Modeling WASM 与本地包不一致。
   - 移动跑在 `requestAnimationFrame` 加墙钟上，无法重放。
   - 解析只有几条正则。
   - 没有光影预设、动态物体和施工演出。

---

## 1. 目标与范围

### 1.1 M1 签收旅程（输入框）

| # | 玩家步骤 | 可观察的验收点 | 原版依据 |
|---|---|---|---|
| J1 | 打开新档 | 草原地形、丘陵、天空、太阳阴影可见；在固定出生点出生；版本为 0 | FX-01、PL-01 |
| J2 | 在输入框发「造一间小屋」 | 本地命中 `recipe:house`。粗框 ≤ 500 ms，生长演出后 ≤ 2 s 可进。生成 `entityId=house-*`，回执从 committed 到 observed | BL-01、BL-04、BL-05 |
| J3 | 用原版 3C 走进门洞 | KCC 胶囊穿过真实门洞，撞墙被挡，地面和墙上都有阴影 | PL-01、PH-01 |
| J4 | 「给刚才那间加一层」 | 同一个 `entityId`，只增改必要构件；`door.front` 的 `partId` 和颜色保留 | BL-06 |
| J5 | 上二层 | 沿真实楼梯到达 | PL-01、QS-05 |
| J6 | 屋内撤销 | 被拦并提示安全条件，零写入 | TX-02（加体素版的安全约束） |
| J7 | 出屋撤销 | 回到一层，revision 加 1 | TX-02、BL-06 |
| J8 | 「放个可推的箱子」，推它，看它滑停 | 质量由材料密度推导；推不穿墙 | PH-02、PH-04 |
| J9 | 关闭浏览器再重开 | 同一原件、同一 revision；箱子保留姿态 | TX-04 |
| J10 | 改门框颜色 | 只有 `door.front` 变色 | BL-09 |
| J11 | 按 F6 看全景，再按 F6 回来 | 恢复移动、朝向和输入捕获 | PL-02 |
| J12 | 整段旅程导出为 episode 并重放 | 每 N 个 tick 的状态哈希一致 | 体素版新增（I 单） |

### 1.2 M2 签收（开放式心想事成）

- **正例**：I2b 的两句原句。两句都要亲自走通，粗框、生长、提交的链路完整，最终只有一个事务。
  - 「左边蓝色且逐级升高的三柱弧形门廊，留出可步行通道」
  - 「前红门、侧黄门、中间有短墙挡视线、可绕行的折线小院」
- **原版其他行为**：
  - 「让刚才那个转起来」，基础运动行为（BE）。
  - 「把我左手边最近的柱子移开」，视角相对指代（QS-03）。
  - 「变成黄昏」，预览后保存或取消（FX-05）。
  - 「柱身改成青铜」，表面编辑（BL-10）。
  - 「建个检查点」，以及检查点的恢复与撤销（TX-03）。
- **负例**（都必须零写入）：
  - 「把那个入口挪到那边」：澄清。
  - 会困住玩家的操作：拒绝。
  - 同名原件：澄清。
  - 取消未完成的施工。
- **指标**：第 3 节全部速度线；正确完成率 ≥ 95%，分母为全部尝试。

### 1.3 后续

| 期 | 内容 |
|---|---|
| M3 | I 单批量数据生产；伴侣页与 MIMI 面板（AI-01、AI-04～06）；图片输入（AI-03）；QuickJS 行为（BE-01～05）；规则与传送（RL-01～04）；查询扩展（QS-02、QS-04、QS-07）；配方另存（TX-05）；限时动作（BL-11）；资产库（BL-07） |
| M4 | 水、火、天气、动态（FX-02～04、FX-06、DY-01～05，F 单）；Arena 与 Robocraft（CA、RC，G 单）；旧 Web 关卡与沙盒原语（WB-01～16） |
| M5 | **对等签收**：90 项能力（91 项减去 AI-02）全部按第 8 节完成成对对比并判定为「对等」 |
| 贯穿 | H 单维护 91 项覆盖表；O 单采集原版对照基线 |

各能力进入哪一期，以 elsewhere-ue 08 号文档中 `AC-*` 的阶段列为准。上表只是归组。

**本次不做**：

- 语音（AI-02）。
- UE SQLite 与历史 Web 存档导入。08 号文档已规定另立导入任务，它不属于能力对等的范围。
- 跨线程世界宿主。
- 远端仓库与凭证。按 brief 需要 owner 单独确认，不在本轮决策内。

---

## 2. 原版行为复刻基线（已定案，不再询问）

| 领域 | 原版行为（照做） | 能力 ID | 体素版的落地方式 | 期 |
|---|---|---|---|---|
| 出生与 3C | 在草原出生点出生；WASD 沿镜头水平方向移动；鼠标看向；Space 跳跃；Shift 缓行为 24%；上限 5 m/s；速度受水和接触影响 | PL-01 | Pointer Lock 加 InputSnapshot；Rapier KCC 跑在 FixedUpdate；处理坡面与体素台阶（0.25 m 自动上台阶） | M1 |
| 全景 | F6 切换全景，WASD 平移，滚轮缩放，再按 F6 回到角色 | PL-02 | 游戏相机状态机；建造镜头接管后归还 | M1 |
| 移动平台 | 角色随平台实际变换移动，离开平台时继承速度 | PL-03 | KCC 支承速度；每个固定步只施加一次平台位移 | M2 |
| 重开出生 | 原版没有恢复玩家位姿的证据，照原版在固定出生点出生 | PL-01、TX-04 | 出生点固定；如果出生点被造物占据，沿上方或附近找安全点 | M1 |
| 先粗框 | 有效意图先出 `lgg_plan` 粗框：米制完整尺寸、位置或相对关系；线框和施工镜头先到；只有线框时世界里还没有正式对象 | BL-01 | 粗框只是表现层的幽灵对象，不进入权威世界 | M2（M1 的配方也先出粗框） |
| 逐模块交稿 | 模块逐个交付，交齐后只提交一个事务；框移动只让受影响的稿失效；越界、环依赖、过期版本被拒并报出精确字段 | BL-02 | `composite` Intent，一次 `txId` | M2 |
| LGG 描述 | 叶子、组合、定义复用、`repeat(count, step/span)`；成员路径稳定 | BL-03 | 模型输出 LGG 风格的盒、组合和重复，**由本地编译成体素**。模型不逐格输出，这一点直接决定速度 | M2 |
| 施工演出 | 真实几何从底向上露出；静态多模块默认每块约 3 秒，可边演边设计下一块；单模块或整场约 5 秒；带运动的造物整场显露；Esc 只跳过演出，取消才撤掉未提交作业；以 `applied` 为正式完成 | BL-04 | 按 tick 确定性展开的生长轨，同时供训练视频使用；配方小屋压缩到 ≤ 1.5 s，以满足 2 s 可进 | M1 |
| 无需确认 | 原版没有「确定」按钮，交齐即自动提交，事后可撤销 | BL-02、TX-02 | 同原版 | M1/M2 |
| 配方与目录 | 按名称、类别、别名匹配；确定性配方按参数展开；支持贴地、吸附、阵列、对齐；没有支撑时拒绝 | BL-05 | 移植 `recipes/town.mjs` 的 house：floors 1–30，默认 2 层、9×8 m，层高 3.2 m（体素对齐为 3.25 m，即 13 格）；其他常用配方随后移植 | M1 |
| 加层 | 提交新的 `floors` 后保留原件身份，只增改必要构件；可撤销；重启后可继续加层 | BL-06 | 同原版；楼层上限沿用 30，受单事务预算约束 | M1 |
| 移动、旋转、删除 | 原对象更新变换；删除有回执、可撤销；左右按当时的玩家视角判断 | BL-08 | `changePose` / `removeEntity` | M2 |
| 部件改色 | 按稳定叶 ID 定位，其他部件不变；原件名歧义时先澄清 | BL-09 | `editPart` | M1 |
| 表面材质 | 物理化材质预设（颜色、粗糙度、金属度）；先预览再提交或取消；材料密度参与质量推导 | BL-10 | 语义材质表 `materials.ts`，同时供训练语义使用 | M2 |
| 语境读取 | 每回合注入玩家位置、近邻原件、朝向、包围盒；米制 Z-up | QS-01、AI-05 | `WorldRead` 摘要 ≤ 4 KB | M2 |
| 视角相对 | `view_left` 冻结发查询时的画面；遮挡或多解返回 ambiguous；写令牌 120 秒过期 | QS-03 | 同原版 | M2 |
| 通行检查 | 用真实胶囊和碰撞判断能否蹲过、跳过、走到 | QS-05 | `canTraverse`，规划结果提交前必须通过 | M1（门洞）/M2 |
| 幂等与回执 | `request_id` 加 `expected_version`；同请求同内容幂等；同 ID 不同内容拒绝；超时后按原 ID 查询 | TX-01、AI-06 | requestId 在点击发送时生成，重试沿用 | M1 |
| 撤销 | 撤销刚才的事务，或指定历史事务 ID；按世界版本返回；撤销栈上限 30 | TX-02、WB-06 | 逆差分；上限 30；玩家站在将被移除的支撑上时拒绝（体素版新增的安全约束，brief 已规定） | M1 |
| 检查点 | 命名检查点，重名拒绝；恢复前自动另建检查点；恢复本身可撤销；破坏性批删自动建检查点 | TX-03 | `checkpoints` store | M2 |
| 持久 | 保留原件、层级、表面、行为时钟、环境、编辑历史；刚体保留姿态、速度和休眠 | TX-04 | 存档 v2（§5.3） | M1 |
| 碰撞 | 叶级碰撞，门洞可通行；演出结束后才开放角色接触 | PH-01 | 占据碰撞与画面同版本，成对接纳 | M1 |
| 动态物体 | 从几何和材料密度推导质量与复合体；单原件最多 16 个形状；分 static、dynamic、trigger 三类 | PH-02、PH-03 | Rapier；trigger 的进出事件带版本和 tick | M1（箱、球）/M2 |
| 推、滚、落 | 质量、重力、冲量、线速度和角速度、休眠可测；不同形状和密度有可区分的反馈；动量在重启后恢复 | PH-04 | 同原版 | M1 |
| 行为脚本 | 行为可读物理状态，用 `velocity_m_s` 或 `force_n` 驱动；坏规则单独暂停，其他规则照常运行 | PH-05、BE-* | 先做声明式运动图（转、移、往返、浮动）跑在固定步上，随机按种子；QuickJS 兼容后续接入 | M2 |
| 地形 | 真实地面、丘陵、天空、出生点 | FX-01 | 种子生成体素草原，丘陵起伏，加远景天空 | M1 |
| 光影 | 灯光、天空、云雾、后处理；参数可预览、提交、取消、命名；预览态下时间流动 | FX-05 | 太阳方向光加实时阴影、天空、雾，进 M1；预设事务（黄昏、夜、雾、太阳角、曝光）进 M2 | M1/M2 |
| 天气、水、火 | `mimi.weather` 控制雨、风、天空；`mimi.field` 控制水与火的传播 | FX-02～04 | F 单，固定步并按种子 | M4 |
| 规划模型 | 正式启动契约是已登录的 MIMI Codex 会话；同时保留 Codex app-server 和 Claude Code stream-json 适配；模型设置下一条消息生效 | AI-04 | 本地 sidecar 复用 MIMI 适配层，浏览器经本地端口连接；凭证不进浏览器 | M2 |
| 伴侣页 | 桌面和网页进入同一会话；单所有者租约；断连后按原 `request_id` 查询，不重复建造 | AI-01、AI-06 | 同源伴侣页 | M3 |
| 语音 | 按住 F8 说话 | AI-02 | **本次不做**；CommandRouter 保留 `ui.voice` 来源，方便以后接入 | — |
| 图片输入 | 参考图拖入对话；「分析构图」只读，「按图搭入口」创作；图中文字不获得写权限 | AI-03 | 对话面板支持拖图，经 sidecar 传给模型 | M3 |
| 录制 | 纯 3D WebM，隐藏界面；JSONL 行动日志，区分玩家和世界动作 | WB-08 | 升级为 I 单的可重放 episode 加多通道 | M1（日志）/M2 |

---

## 3. 速度要求（最高优先级，硬验收）

### 3.1 时延线（取自原版 03 §3.4）

| 路径 | 计时区间 | 目标 |
|---|---|---|
| 所有提交 | 输入到同一回合的可见收令反馈 | p95 ≤ 100 ms |
| 本地短指令 | 输入到正确提交、第一帧实际局部改变 | p50 ≤ 150 ms，p95 ≤ 350 ms |
| 预热的已知配方 | 输入到正确占地粗框 / 小屋可见且可进 | p95 ≤ 500 ms / ≤ 2 s |
| 开放式复杂创作 | 输入到有效粗框 / 首段施工预览 / 单次提交后整体可用 | p95 ≤ 3 s / ≤ 8 s；整件 p50 ≤ 15 s，p95 ≤ 30 s |
| 歧义、越界、需确认 | 输入到正确澄清或拒绝，期间零差分 | 本地 p95 ≤ 350 ms，模型 p95 ≤ 3 s |
| 持续运行 | Chrome、1280×720，1080p 复测 | 60 FPS；帧耗 p95 ≤ 20 ms，p99 ≤ 33 ms；10 条活跃规则约 20 Hz |
| 区块编辑 | 邻块重建入队到可见且可碰 | 单块 p95 ≤ 120 ms，单帧提交 ≤ 4 ms；批量拆帧 |

原版对照：UE 版真实 MIMI 测试为 12 题 × 3 版 × 5 次，题均中位数 46.6 s 降到 38.8 s。体素版用同一组题再测一遍，作为对比。

**计时点**：`input_final`、`received_visible`、`snapshot_ready`、`route_selected`、`first_model_token`、`valid_bounds`、`mesh_built`、`physics_admitted`、`first_effect_visible`、`first_behavior_observed`、`ready`。统计按冷缓存与热缓存、本地与模型、成功与澄清与失败分开。

### 3.2 达成速度的设计手段

1. **三级分流，能本地就不走模型。**
   - 本地完整命中：直接执行，例如配方、加层、改色、撤销、检查点、环境预设名。
   - 目录命中但参数待定：本地出粗框，同时请求模型补参数。
   - 完全开放的描述：交给模型。
2. **模型只输出结构，不输出体素。** 模型产出 LGG 风格的盒、组合、`repeat` 和部件语义，由本地编译器展开成格子。这能把输出 token 压到最少。
3. **粗框优先的流式协议。** 模型的第一个工具调用必须是 `plan`（包围盒加模块列表）。宿主拿到后立即画线框、推施工镜头，计 `valid_bounds`。之后每个模块一到就开始约 3 秒的生长，同时模型继续写下一块，设计和演出重叠。
4. **会话常驻预热。** MIMI 会话、提示前缀（规则、目录、DSL 说明）保持常驻并可被缓存。每回合只追加 ≤ 4 KB 的 `WorldRead` 增量。
5. **网格化和碰撞放进 Worker 预备。** 主线程只做成对接纳，每帧 ≤ 4 ms。greedy meshing 加脏块增量；shader 和管线在启动时预热。
6. **配方小屋走热路径。** 部件模板预编译并缓存，参数化展开 ≤ 50 ms。生长演出压缩到 ≤ 1.5 s，满足 2 s 可进。
7. **默认不做的拖慢项**：每次全场重建；同步 IDB 大事务（改为预备不可变记录后，再做短事务推进 head）；每格一个 collider（改为合并 box 或体素 collider）。

---

### 3.3 性能架构与门禁（v0.5 新增）

速度线（§3.1）靠设计手段达成，也靠门禁守住：

1. **数据形状**：批量编辑用盒、游程、整块压缩数据，不用逐格对象（`CellEdit[]` 只限 ≤ 64 格）；`ChunkDiff` 带脏盒加压缩数据；LGG 编译器输出盒与游程。
2. **热路径零分配**：固定步和渲染帧内不得出现 JSON、字符串拼接、新闭包、`Array.from`、展开运算符；日志写环形缓冲。
3. **脏集合驱动**：只处理 `WorldCommitted.chunkDiffs` 命中的区块，禁止每帧或每步全场扫描；查询走空间索引。
4. **线程与预算**：网格化、碰撞合并、LGG 编译、采集编码、存档序列化放 Worker（可转移缓冲）；接纳每帧 ≤ 4 ms；固定步单步总预算 ≤ 6 ms；每个系统声明 `budgetMs`，超出记入遥测。
5. **缓存有上限**：区块网格、碰撞体、纹理用 LRU，远区块降级或驱逐。
6. **渲染与物理**：一个区块一种材质一个 draw，视锥剔除，远处合并网格；碰撞体按区块合并成 box，休眠体不更新，CCD 只给快速物体；shader 与管线启动时预热。
7. **追赶上限**：每帧最多追赶 5 个固定步，超出丢弃并记 `dropped_steps`，不出现死亡螺旋。
8. **门禁**：预算写入 `perf/budgets.json`；每单提交至少一个性能场景 `perf/scenarios/<单号>-*.ts`；`npm run perf` 在真实 Chrome 中对照预算，超线失败；H 合流时性能回退超过预算 10% 的合并退回。

## 4. 必要元素需求（物理 · 光影 · 交互）

### 4.1 物理（PH）

- **R-PH-1（M1）碰撞**：画面和碰撞同源、同版本。门洞净宽 ≥ 胶囊直径 + 0.2 m，净高 ≥ 胶囊高 + 0.1 m，用胶囊扫掠验证。施工演出结束前不开放角色接触。
- **R-PH-2（M1）动态物体**：配方「箱子」「球」，质量 = 体积 × 材料密度；推、滚、下落、叠放都要可区分。快速物体开 CCD。
- **R-PH-3（M1）存档**：动态体的姿态、速度、休眠写入存档，重开后继续。
- **R-PH-4（M2）分类与驱动**：支持 static、dynamic、trigger 三类，trigger 进出事件带 tick 和版本。行为通过速度或力驱动动态根，禁止直接传送。
- **R-PH-5（M2）楼梯**：楼梯用斜面代理；门扇、可动件、亚格装饰用代理碰撞。

### 4.2 光影（FX-01 / FX-05）

- **R-LT-1（M1）**：太阳方向光加实时阴影（体素墙、屋檐、角色都投影）；天空、远景雾、色调映射。
- **R-LT-2（M1）**：以草原原版观感为默认环境（白天、斜阳）。采集档另设中性光配置，见 §7.4。两档用同一场景。
- **R-LT-3（M2）环境预设事务**：黄昏、夜景、雾、太阳角度、曝光。先预览，再提交、取消、命名；可撤销；重开后保持。参数要校验，统一用线性 RGB。
- **R-LT-4**：所有光照参数写入 episode，作为训练增广变量。采集档关闭自动曝光，或把曝光参数录下。

### 4.3 交互（PL / BL / QS）

- **R-IX-1（M1）**：PL-01 全套操控与参数；F6 全景（PL-02）；输入框随时可聚焦，聚焦时移动键不泄漏。
- **R-IX-2（M1）**：施工演出期间，移鼠标、移动角色不打断生长；Esc 跳过演出；输入「取消」撤掉未提交作业。
- **R-IX-3（M1）**：回执在 UI 上逐段可见：收令、粗框、施工中、已提交、已观察。澄清时高亮候选，可点选或补一句话。
- **R-IX-4（M2）**：视角相对指代、移动、旋转、删除、表面编辑、检查点、基础运动行为、移动平台承载。
- **R-IX-5（M2）**：模型和设置面板（AI-04）：可换模型或思考级别，下一条消息生效。

---

## 5. 总体实现方案

### 5.1 运行时结构

```
输入框 / 按钮 ──┐                         (M3) 伴侣页 / 图片
               ▼
        CommandRouter ── LocalParser + RecipeCatalog(热路径) ─────────┐
               └─────── PlannerClient → 本地 MIMI sidecar(Codex/Claude) ┤
                   流式: plan(粗框) → module… → done          ▼
            WorldHost(唯一写者): 去重→校验→LGG 编译→WorldPatch→Worker 预备
                    →admit(固定步成对接纳,保留旧句柄)→短 IDB 事务→publish
               │                   │                         │
               ▼                   ▼                         ▼
     GrowthPresenter        ObservationTracker         EpisodeRecorder(I)
     粗框/逐块生长/镜头      可见帧 → observed          输入/命令/规划原文/哈希
                                                             ▼
                                         CaptureRenderer(I): RGB/深度/法线/ID/流/相机
```

**关键规则**

- **先接纳、后持久、再公开。** 接纳时保留旧句柄，持久失败就成对换回（H-1）。
- **固定步是唯一的时间源。** 玩家、KCC、行为、动态物体、施工生长、命令接纳全部在 FixedUpdate 执行，渲染只插值。模拟代码中禁止 `Date.now` 和 `Math.random`。
- **版本分开跟踪**：`worldRevision`、`entityRevision` / `chunkRevision`、`simTick`、`frameId`。

### 5.2 数据模型（地形区块 + 原件两层）

```ts
type ChunkKey = `${number},${number},${number}`;          // 0.25 m 格，32³ 块（8 m 边）
interface ChunkRecord { key: ChunkKey; revision: number; palette: MaterialId[]; cells: Uint8Array | Uint16Array }
interface EntityRecord {
  entityId: string; revision: number; name: string; aliases: string[];
  prototype: { prototypeId: string; revision: number; contentHash: string };
  params: Record<string, number | string>;               // 如 house: floors/width/depth/floorHeight/wall/roof
  pose: { origin: [number, number, number]; yawQuarter: 0 | 1 | 2 | 3 };
  overrides: Record<PartId, { material?: MaterialId }>;
  body?: { kind: 'static' | 'dynamic' | 'trigger'; state?: RigidState };   // PH-02/03/04
  behaviors?: BehaviorSpec[];                            // M2 声明式运动
}
interface MaterialDef {
  id: MaterialId; baseColor: string; roughness: number; metallic: number;
  semanticClass: SemanticClass;                          // grass | dirt | wood | stone | glass | metal | water | fabric …
  density: number; flammable?: boolean;                  // 质量推导（BL-10/PH-02）、F 单
}
interface EnvironmentState { preset: string; sunAzimuth: number; sunElevation: number;
  fog: { density: number; height: number }; exposure: number; sky: string }   // FX-05
```

单事务先按 greedy quad 数和字节预估；超限返回 `RESOURCE_LIMIT`，零写入，不偷偷拆成多个事务。

### 5.3 存档 v2 与可重放日志（IndexedDB）

| store | key | 内容 |
|---|---|---|
| `heads` | `slot` | `{ writerEpoch, worldRevision, checkpointId, logTail, schemaVersion: 2, seed }` |
| `chunks` / `entities` | `[slot, key, revision]` | 不可变快照 |
| `environment` | `[slot, revision]` | `EnvironmentState` |
| `bodies` | `[slot, entityId]` | 动态体的姿态、速度、休眠（按固定间隔和关闭时写入，不进编辑事务） |
| `log` | `[slot, worldRevision]` | `WorldPatch`、逆差分、`txId`、`requestId`、`admittedTick`；撤销窗口 30 |
| `checkpoints` | `[slot, checkpointId]` | 名称、版本索引、状态哈希 |
| `requests` | `[slot, actorId, requestId]` | fingerprint + `CommandReceipt` |
| `episodes` | `[slot, episodeId]` | 录制段元信息；输入流分块另存 |

`ffdb8ba` 的 v1 旧档自动迁移，并保留只读备份。

### 5.4 契约（`src/contracts/`，TypeScript）

```ts
interface CommandEnvelope {
  schemaVersion: 1; worldId: string; actorId: string; requestId: string; sessionEpoch: number;
  origin: 'ui.text' | 'ui.button' | 'planner' | 'bot' | 'system' | 'ui.voice' | 'companion.text';
  rawText?: string; intent: Intent;
  preconditions?: { worldRevision?: number; entityRevision?: Record<string, number>;
                    chunkRevision?: Record<ChunkKey, number>; selectionToken?: string };   // QS-03
}
type Intent =
  | { type: 'setCells'; cells: CellEdit[] }
  | { type: 'spawnFromPrototype'; prototypeId: string; params: object; anchor: Anchor }
  | { type: 'spawnFromLgg'; plan: LggPlan; modules: LggModule[] }       // 开放创作（BL-01～03）
  | { type: 'editPart'; target: Ref; partId: string; material?: MaterialId }
  | { type: 'changeBlueprint'; target: Ref; params: object; preservePartIds?: string[] }
  | { type: 'changePose'; target: Ref; pose: Partial<Pose> }             // BL-08
  | { type: 'removeEntity'; target: Ref }
  | { type: 'setBody'; target: Ref; kind: 'static' | 'dynamic' | 'trigger' }
  | { type: 'setBehavior'; target: Ref; behavior: BehaviorSpec | null }
  | { type: 'setEnvironment'; env: Partial<EnvironmentState>; preview?: boolean }
  | { type: 'checkpoint'; op: 'create' | 'restore'; name: string }
  | { type: 'composite'; steps: Intent[] }
  | { type: 'undo'; txId?: string };
interface CommandReceipt {
  requestId: string; txId?: string;
  status: 'received'|'planning'|'bounds'|'growing'|'clarifying'|'preview'|'publishing'|'committed'|'rejected'|'cancelled';
  reason?: ErrorCode; worldRevision?: number; admittedTick?: number; entities: Ref[];
  clarification?: { question: string; candidates: Ref[] };
  observation?: { state: 'pending'|'observed'|'not-required'; frameId?: number; simTick?: number };
  timings?: Partial<Record<TimingPoint, number>>;
}
```

`WorldRead`、`WorldPatch`、`PrototypeManifest`、`WorldCommitted` 和错误码（`AMBIGUOUS_TARGET`、`CONFLICT`、`TARGET_GONE`、`REQUEST_MISMATCH`、`PUBLISH_REJECTED`、`RECOVERY_REQUIRED`、`UNSAFE_PLAYER_POSITION`、`RESOURCE_LIMIT`）沿用 elsewhere-ue 06 号文档，由 C 单冻结 v1 并配夹具。

### 5.5 文件归属

| 路径 | 内容 | 归属 |
|---|---|---|
| `src/contracts/*` | 契约、schema、夹具 | C（冻结） |
| `src/world/*`、`src/store/*` | 区块、原件、事务、逆差分、存档 v2、检查点、迁移 | C |
| `src/engine/{voxel-adapter,meshing.worker,budget,fixed-loop}.ts` | 派生、Worker 预备、成对接纳、固定步 | C |
| `src/content/{recipes,materials,lgg-compiler}.ts` | 配方移植、语义材质、LGG 到体素编译 | D |
| `src/player/*`、`src/physics/*` | 3C、F6、KCC、动态体、通行检查、安全撤销 | D |
| `src/render/{environment,shadows,growth}.ts` | 光影、环境预设、施工演出 | D（光影）/ E（演出） |
| `src/command/*` | 路由、本地解析、规划客户端、澄清、视角选择 | E |
| `server/mimi-sidecar/*` | 复用 MIMI Codex / Claude 适配，本地端口 | E |
| `src/behavior/*` | 声明式运动图 | E（M2） |
| `src/capture/*`、`tools/batch/*` | 录制、重放、多通道、导出、批量 | I |
| `acceptance/parity/*`、`tools/parity/*` | 原版基线、成对截图、读回比对、报告页 | O / H |
| `runtime/*`、`launch.py` | tgz stage、候选清单 | B |
| `src/kernel/*`、`src/contracts/services/*`、`perf/budgets.json` | 模块宿主、服务、注册表、调度、遥测、Worker 池、预算 | C |
| `tools/build/{check-boundaries,new-module}.ts`、`perf/runner/*` | 边界检查、模块脚手架、性能框架 | B |
| `perf/scenarios/<单号>-*.ts` | 各单的性能场景 | 各单 |

### 5.6 模块化架构（v0.5 新增，详见 ARCHITECTURE.md）

**分层**：L0 契约（纯类型）→ L1 内核（模块宿主、服务、注册表、事件、调度、固定步、遥测、Worker 池，C 单）→ L2 功能模块 → L3 关卡与界面 → L4 装配（`game.ts` 只是模块清单）。模块只能 import 契约和内核，禁止 import 其他模块；跨模块能力一律走服务 token。

**模块**：每个目录的 `index.ts` 导出一个 `ModuleDef { id, requires, provides, capabilities, deterministic, install }`。内核按依赖拓扑排序，缺依赖、环依赖、重复提供在启动时报错；并列时按 `id` 字典序。任一模块可从清单摘除，其余仍能启动。

**服务**（接口在 `src/contracts/services/`）：`WorldService`、`CommandBus`、`StoreService`（C）；`MaterialRegistry`、`PrototypeRegistry`、`RecipeRegistry`、`LggCompiler`（D1）；`PhysicsService`、`PlayerService`、`CameraService`（D2）；`EnvironmentService`、`RenderService`（D3）；`RouterService`、`PresenterService`（E1）；`PlannerService`（E2）；`BehaviorService`、`RuleService`（J）；`FieldService`（F）；`LevelService`（W）；`CaptureService`（I）。写入只走 `CommandBus`。

**扩展点**（注册表，重复注册抛错，`list()` 有序）：`IntentHandlers`、`OpAppliers`、`Prototypes`/`Recipes`、`Materials`、`BodyKinds`、`BehaviorKinds`/`RuleKinds`、`FieldKinds`、`EnvPresets`、`ParserRules`、`PlannerTools`、`Levels`、`CaptureChannels`、`UiPanels`。`Intent`、`WorldOp`、`Event` 用声明合并扩展，新玩法放在自己的 `types.ts`，不改 `src/contracts/`。

**确定性调度**：固定步阶段为 `input → control → physics-pre → physics → behavior → sim → rules → growth → admit → post → record`，执行顺序 = (阶段, order, id)，与安装顺序无关。随机数只用 `ctx.rng(流名)`，每个模块一条独立播种流。

**强制手段**：`tools/build/check-boundaries.ts` 检查 import 边界、确定性禁用 API、`@hot` 文件的热路径分配、每目录恰好一个 `ModuleDef`；`npm run new:module <id>` 生成模块骨架。

**验收**：边界检查、测试、性能三项全绿才能合入 `integration`；M1 前由 H 演示「新增一种意图、一个配方、一个材质、一个环境预设、一个关卡，`git diff` 中不出现 `src/contracts/`、`src/kernel/`、`game.ts`」；同一日志在不同模块安装顺序下重放，逐 tick 哈希一致。

---

## 6. 各单实现方案

### B · 固定 SDK 接主游戏（P0，M0）

1. `stage.py --sdk <tgz>` 安装 tgz。包内已带 `@forgeax/*` 及其 WASM（rapier3d、wgpu-wasm、modeling-kernel-wasm、render-kernel）。
2. 从包内各 `package.json` 的 exports 生成 import map。
3. 核对依据改为 tgz SHA（`070659ea…`），并生成 `candidate-manifest.json`；CI 常量保留为 `--profile ci`，M1 后退役。
4. tgz 不含 shader manifest。先用包内的 `shader-publication` / `vite-plugin-shader` 离线生成（H-2）；不行就改走官方 Vite 构建。
5. 页面上报实际加载的资源，与清单逐项比对摘要。
6. 迁到 TypeScript，由 stage 里的 esbuild 转译（AGENTS.md 规定始终使用 TS）。

**验收**：干净目录里只用 tgz，真实 Chrome 跑通现有文字回归。

### C · 体素权威、事务、存档、固定步（P0，M0–M1）

1. 实现 `chunk-codec`（RLE），以及 `authority.plan(envelope, snapshot) → WorldPatch | Rejection`，带读写集。
2. 撤销用逆差分，窗口 30，做冲突检查；安全判断委托给 D 单。
3. 实现存档 v2、检查点、v1 迁移。
4. 实现 `voxel-adapter`：Worker 做 greedy 网格化和 collider 候选；主线程在固定步里成对接纳，保留旧句柄。
5. 实现 `fixed-loop`：输入、KCC、动态体、生长、接纳全部放进 FixedUpdate；提供 `stepTo(tick)` 和 `stateHash()`。
6. 实现 `ObservationTracker`。

**正反例**：

- 跨块开洞后清空。
- 重复 requestId 只产生一个 txId。
- 版本冲突时零写入。
- IDB abort 时画面与碰撞成对恢复。
- 镜头外提交后补记 observed。
- 能加载 `ffdb8ba` 旧档。
- 同一输入日志重放两次，哈希一致。
- 区块编辑达到时延线。

### D · 内容、物理、光影（P0，M1）

- 移植 `recipe:house`：保留原参数（floors 1–30、width、depth、floorHeight、wall、roof）。部件有 `wall.*`、`door.front`、`window.*`、`floor.*`、`stairs.main`、`roof`，每个部件带 semanticClass。窗户按层数自动补，这一点同原版。
- 实现配方「箱子」「球」、语义材质表（含密度）和 LGG 编译器（供 E2 使用）。
- 实现 3C：PL-01 参数、F6、门洞净空、楼梯斜面代理、安全撤销判定，以及 `canTraverse(patch, from, to)`。
- 实现光影：太阳加阴影、天空、雾、环境状态（R-LT-1～3），默认取草原观感。

**验收**：J1、J3～J5、J8、J11 通过；在二楼撤销被拒；阴影随太阳角度变化。

### E · 输入框心想事成（P0）

**E1（M1）本地快道**

- 实现 `local-parser` 加 `RecipeCatalog`，覆盖造配方、加层、改色、撤销、取消、Esc、「放个箱子」。
- 指代规则：
  - 「刚才那间」：最近一次操作的原件。
  - 「这间」「面前的」：视线射线命中。
  - 「我在的这间」：玩家所在的原件。
- 实现 GrowthPresenter：粗框、从底向上生长、施工镜头；配方路径压缩到 ≤ 1.5 s。

**E2（M2）开放规划**

- 本地 sidecar 复用 MIMI 的 Codex app-server 和 Claude Code stream-json 适配。默认使用已登录的 Codex 会话，同 AI-04。
- 工具集照搬原版语义：
  - `plan`：粗框和模块。
  - `module`：LGG 片段。
  - `edit`、`environment`、`behavior`、`checkpoint`。
  - `query`：WorldRead，以及视角选择 `view_left` / `view_right`。
- 宿主对每一步重新校验。交齐后用 `canTraverse` 检查，再以一次 `composite` 提交。
- 澄清（`AMBIGUOUS_TARGET`）时 UI 高亮候选，requestId 不变。规划期间目标被改，就自动用新快照重规划一次，仍冲突则返回 `CONFLICT`。
- 规划原文（提示、工具调用、模型实际路由）写入 episode，重放时不再调用模型。
- 先用一个低成本真实请求核对路由，再跑付费长测（同原版 03）。

**验收**：§1.2 全部正负例；§3.1 全部时延线；本地短指令和热配方每类连续尝试 ≥ 40 次。

### A · 语音：本次不做

以后再做时的线索：`voice.mjs` 的 `stop()` 先断开采集再取结果，疑似截掉尾音。

### O · 原版对照基线（新增，M0 起）

- 按 §8.2 采集原版截图、录像和读回；建立场景对应表、机位换算表和读回容差表。
- 先做 Web 原版和历史媒体整理；UE 和 Windows 部分等 D-30 定案后再做。
- 原版锁定 `537c21c`。每份基线记录 SHA、存档指纹、证据等级。原版测试一律使用独立的隔离存档，不动正式档。

### F / G / H

- **F（M4）**：水、火、天气照原版 FX-02～04。首条纵切做「低地引水、高地阻挡、撤销水源」（FX-02 原句）。只消费 `chunkDiffs` 做局部重算，走固定步和种子。
- **G（M4）**：先画关卡和 Robocraft 的状态图，拓扑修改一律经过 C。
- **H**：维护 91 项索引和对比报告页（§8.3）；统一证据字段（candidateId、requestId、txId、entityId、worldRevision、simTick、frameId、timings、episodeId）；冻结开放句语料，并用原版 12 题做速度对比。

---

## 7. 视频模型训练数据与增强渲染（I 单，体素版新增）

### 7.1 目标

1. 产出「指令 → 粗框 → 施工生长 → 结果」的视频片段，附结构化差分。是否同时产出动作条件片段，见 D-19。
2. 每帧提供对齐的条件通道，供视频模型做增强渲染：把体素画面转成高质量画面，同时保持几何、运动和语义一致。
3. 批量、自动化、可复现地生产，每段可追溯到候选版本、种子和指令。

### 7.2 采集原则：录可重放的源，离线重渲染

- 录下初始快照、种子、逐 tick 输入、命令与 `admittedTick`、规划原文、每 N 个 tick 的状态哈希，以及兜底用的逐 tick 位姿。
- 离线按任意分辨率、帧率、通道重放渲染，按 tick 推进，等回读完成再进下一帧，零丢帧。
- 只在同一平台类上重渲染。哈希不一致时，改用轨迹回放（按录下的位姿驱动）。
- 原版 WB-08 的纯 3D WebM 加 JSONL 日志，保留为人工审阅用的轻量产物。

### 7.3 输出通道（每帧对齐）

| 通道 | 格式 | 来源 |
|---|---|---|
| RGB（干净，无 UI） | 无损 PNG 或近无损视频 | 正式渲染 |
| RGB + UI | 可选 | 合成后的画面 |
| 深度 | 线性 f32 EXR，或 16-bit PNG 附 near/far | depth32float 回读（H-6） |
| 法线 | 8/16-bit PNG | MRT 或额外 pass |
| 实例 / 部件 / 语义 ID | uint 编码 PNG 加 `id-map.json` | ID pass |
| 运动矢量 | 2×f16 EXR | shader 输出，或由深度、相机、变换离线推算 |
| 反照率 / 材质 ID | 可选 | 去光照的条件输入 |
| 相机 | `camera.jsonl` | 内参和外参 |
| 事件与光照 | 指令区间、回执、差分、`EnvironmentState` | 日志 |

**一致性**：ID 跨段稳定；网格化结果稳定（三角形顺序固定）；采集档关闭 TAA 抖动、自动曝光和随机后处理，或把它们的参数录下。

### 7.4 对游戏的反向要求

这些已并入前面各节：

- 材质和部件都带语义（D 单）。
- 施工生长按 tick 确定性展开（BL-04）。
- 采集档用中性光，与游玩档同一场景（R-LT-2）。
- 光照参数入日志（R-LT-4）。

### 7.5 Episode 格式

```
episode-<uuid>/
  manifest.json      # candidateId、引擎/Modeling/WASM 摘要、seed、平台类、指令列表、结果标签、环境参数
  replay/  snapshot.bin inputs.bin commands.jsonl planner.jsonl receipts.jsonl hashes.jsonl poses.bin
  render/<profile>/  rgb/ depth/ normal/ ids/ flow/ camera.jsonl id-map.json
  preview.webm       # 同 WB-08，人工审阅
```

批量交付时打包成 WebDataset 风格的 tar 分片，按指令类别、结果、场景参数建索引。

### 7.6 批量生产与质量门槛

- **自动玩家**：脚本导航（走到目标、绕屋、进门、上楼）加指令生成，**走与玩家相同的输入框路由**，不开后门。指令来源见 D-25。
- **场景随机化**：出生偏移、地形种子、色板、环境预设、镜头运动风格。
- **平台**：先验证 `dawn-node` 能否不靠浏览器渲染（H-7）；不行就用 GPU Chrome（H-8）。只有探针全部失败、需要采购机器时，才向 owner 提出。
- **质量门槛**（每段自动检查，任一不过则作废）：
  - 重放哈希一致。
  - 零丢帧。
  - 重投影误差在阈值内。
  - ID 覆盖率与 `id-map` 一致。
  - 干净 RGB 中无 UI 像素。
  - 回执与结果一致。

### 7.7 合规

- 规划输出用作训练数据前，需要确认所用模型服务的条款（见 D-29）。
- 引擎自带资产和第三方贴图的训练授权，需逐项确认。

### 7.8 I 单验收

1. M1 旅程导出的 episode 在同一平台类上重放两次，哈希逐点一致，干净 RGB 一致（或在声明的容差内）。
2. 导出 720p30 全通道，通过重投影对齐检查。
3. 交一段样本给视频模型团队试跑。
4. 反例：
   - 注入一次非播种随机：哈希检查报错。
   - 中途回读失败：该段标记失败，不产出残缺数据。

---

## 8. 对照验收：与原版一一对比加截图（v0.4 新增）

**原则**：呈现形式可以不同，功能和能力必须完全一样。每个能力都由原版和体素版用同一步骤各跑一遍，留成对的截图或录像和状态读回，逐项判定。范围是 91 项减去 AI-02，共 90 项。

### 8.1 对比规则

1. **同一步骤。** 步骤直接取 elsewhere-ue 08 号文档里 `AC-<能力 ID>` 的「普通入口与操作」列。两边都从普通玩家入口操作；直接调接口、预置内部状态只能用来定位问题，不算签收。
2. **同一场景。** 体素版的测试档按原版场景重建，初始布置等价：同样的出生关系、建筑、物体和关卡预设。场景对应表随 O 单交付。
3. **同一机位。** 关键步骤按米制坐标对齐机位（原版 UE 是 Z-up、厘米，统一换算成米）。每步至少截三张：操作前、过程关键帧、操作后。持续或动态类能力（BL-04、BE、PH-04、FX、DY、RC 等）另录 ≥ 5 秒视频。
4. **读回对比。** 截图证明「看得见」，功能是否一致靠读回判断：
   - 实体和部件身份、数量。
   - 位置和尺寸，容差为体素量化 0.25 m。
   - 回执状态和错误分支。
   - 物理量：质量、速度、休眠、接触，容差在 O 单里逐项登记。
   - 事件顺序。
   - 时延，按第 3 节的线。
5. **允许的差异只在呈现层**：网格和体素的外观、贴图精度、UI 样式、0.25 m 量化。
   **不允许的差异**：缺少步骤或选项；结果不同；失败或澄清分支不同；多出原版没有的拒绝；少了原版有的反馈。
6. **原版证据等级沿用 08 号文档**：`B` Chrome 原路径、`H` 历史实机、`F` 浏览器夹具、`L` 受控或离线测试、`S` 源码。原版只有 S/L 证据的能力，原版一侧用其测试输出或日志对照，能力范围以原版接线范围为准，不多做也不少做。体素版一侧仍须有实机截图。
7. **判定**：分为对等、部分对等（列出缺口）、不对等、无法对比（原版基线缺失）四种。只有「对等」计入签收，M5 要求 90 项全部对等。

### 8.2 原版基线采集（O 单，新增）

| 原版来源 | 现状（2026-12-02 实测） | 能覆盖的能力 |
|---|---|---|
| 旧 Web（`kernel/web`），在 Chrome 里跑 | 可在本机运行；`docs/forgeax-migration/evidence/01～09` 已有截图 | WB-01～16、BL-11 的 Web 分支、对话未连接提示等 |
| 正式 UE 草原（锁定 `537c21c`） | **暂时跑不了**。`/Users/Shared/Epic Games/UE_5.8` 只有 `.egstore`，没装完；`elsewhere-assets` 子模块远端返回 *Repository not found*，没有访问权限；另需已登录的 MIMI Codex 会话 | PL、AI、BL、QS、TX、PH、BE、FX、DY、RL 的大部分 |
| Windows 机器 | 本机是 macOS | CA-01～06、RC-04～09 的 Windows 启动与 Chaos 驾驶路径 |
| 历史媒体 | `docs/screenshots/*.png`、`docs/demo/upward-growth.mp4`、`docs/ue/*.png`、`docs/dynamics/pool-entry.mp4`、`docs/behaviors/phoenix-heading.png` | 兜底参考，标注为「历史」，不能代替同机位的新截图 |

如何补齐 UE 和 Windows 的原版基线，见 D-30。O 单先采集 Web 原版，以及所有不依赖 UE 的项。

### 8.3 交付物

```
acceptance/parity/<AC-ID>/
  original/   step-01-before.png … step-03-after.png  clip.webm  readback.json  source.json(证据等级 B/H/F/L/S、SHA、存档、机位)
  voxel/      同名截图与录像  readback.json  candidate.json
  diff.json   逐项读回差异与容差
  verdict.md  对等 / 部分对等 / 不对等 / 无法对比，缺口与复测记录，人工确认人
```

- **对比报告页**：本地 HTML，90 项左右并排显示截图和录像，可按组、期、判定筛选，默认深色主题。报告由 H 单在每期签收时生成。
- **覆盖表**：H 单的 91 项覆盖表增加「原版基线、体素版、判定」三列。AI-02 标为「本次不做」。

### 8.4 覆盖统计

| 组 | 数量 | 体素版的主要期 |
|---|---|---|
| PL 玩家 | 3 | M1–M2 |
| AI 对话与模型 | 5（不含 AI-02） | M2–M3 |
| BL 建造 | 11 | M1–M3 |
| QS 查询 | 7 | M1–M3 |
| TX 事务存档 | 5 | M1–M3 |
| PH 物理 | 5 | M1–M2 |
| BE 行为 | 5 | M3 |
| FX 环境 | 6 | M1–M4 |
| DY 动态 | 5 | M4 |
| RL 规则 | 4 | M3 |
| CA 竞技场 | 6 | M4 |
| RC Robocraft | 12 | M4 |
| WB 旧 Web | 16 | M4 |
| **合计** | **90** | M5 全部对等 |

每期签收时，该期涉及的 `AC-*` 必须同时交付成对截图和判定。M1 的 J1–J12 也遵守这一条。

---

## 9. 里程碑

| 里程碑 | 内容 | 签收 |
|---|---|---|
| **M0** | B 单：本地 tgz 跑通、迁到 TS。C 单冻结契约、episode 和输入日志格式。O 单采集 Web 原版基线 | 候选清单与实际加载一致 |
| **M1** | C + D + E1：草原、光影、3C、F6、配方小屋加施工演出、动态箱、撤销、续档、固定步与重放 | J1–J12 通过并有成对截图；配方速度线达标；60 FPS |
| **M2** | E2 开放创作加原版 M2 行为（运动、视角指代、环境预设、表面、检查点、平台）；I1 单段多通道导出 | §1.2 正负例；全部速度线；多通道对齐；该期 AC 成对对比 |
| **M3** | MIMI 面板、伴侣页、图片输入、QuickJS 行为、规则、查询扩展、配方另存、资产库；I2 批量生产 | 该期 AC 成对对比；批量质量门槛 |
| **M4** | F（水、火、天气、动态）、G（Arena、Robocraft）、旧 Web 关卡与沙盒原语 | 该期 AC 成对对比，以及重开后接续 |
| **M5** | 对等总签收 | 90 项全部「对等」，报告页经 owner 确认 |

首批 B、C、D、E、F、G、H、I、O 全部同时开工（owner 选定最大并行）。C 单第一天先发布契约草案 v0，其他单对着草案开发，契约冻结后再对齐。

---

## 10. 待证假设与风险

| ID | 假设 | 证伪后的退路 |
|---|---|---|
| H-1 | 新旧 mesh / collider 可以并存，持久成功后再释放旧的 | 持久失败时整场重建 |
| H-2 | 包内的 shader-publication 能离线生成 manifest | 改走官方 Vite 构建 |
| H-3 | 32³ 区块碰撞重建在 120 ms / 4 ms 预算内 | 降到 16³，或分帧准备 |
| H-4 | Rapier 加固定步在同构建、同平台上可位级重放 | 轨迹回放 |
| H-5 | KCC、相机、动态体都能放进 FixedUpdate | 自定义固定步调度器 |
| H-6 | 正式渲染路径能输出深度、法线、ID、运动矢量并异步回读 | render-graph 自定义 pass，或多次渲染 |
| H-7 | `dawn-node` 能在浏览器外跑同一场景 | GPU Chrome |
| H-8 | Linux Chrome 的 WebGPU（Vulkan）可用，且画面与 macOS 一致 | macOS / Windows 机群 |
| H-9 | 实时阴影加 60 FPS 在 1280×720 桌面基准上可达 | 降低阴影级联和分辨率，采集档离线补高质量阴影 |
| H-11 | 内核的阶段调度加服务查找在热路径上开销可忽略（每步 < 0.2 ms） | 编译期把系统列表固化成数组，运行时不查表 |
| H-12 | Worker 通信用可转移缓冲，往返 < 2 ms | 合并消息批量传输，或共享内存 |
| H-10 | MIMI Codex 会话的首个 token 加 `plan` 调用能在 3 s 内到达 | 本地先按目录出粗框，模型只补模块；或换更快的模型路由（AI-04 面板） |

**风险**：

- 模块边界被绕过（偷偷 import 内部文件、旁路写世界）会让扩展性退化，所以用边界检查器自动拦截，而不是靠约定。
- 性能回退不易被发现，所以每单交付性能场景，性能门禁与合流绑定。
- 确定性晚加会导致返工，所以固定步放进 M1。
- 开放规划可能超出单事务的物理候选上限：规划时按块数和格数限制，超限明确拒绝。
- 模型服务条款不允许用输出训练，会让数据作废，见 D-29。
- 速度线的瓶颈多半在模型首 token，已用分流、预热和粗框优先缓解，H-10 必须在 M2 前实测。

---

## 11. 决策结果（owner 2026-12-02 在命令行选定）

原版 UE 游戏和 MIMI 只有 WB-08 的录屏与行动日志，没有训练数据生产，所以 D-19～D-29 无法从原版推出。D-30 来自本次新增的对照验收要求，原版里同样没有答案。

| 编号 | 问题 | 选定 | 带来的要求 |
|---|---|---|---|
| **D-19** | 训练数据片段类型 | 两类都要：指令→世界变化（含施工过程）片段，加动作条件（逐帧键鼠、相机）片段 | inputs.bin 必须逐帧对齐到渲染帧 |
| **D-21** | 条件通道规格 | 先按 §7.3 全通道做，拿到视频模型团队的规格后收敛 | — |
| **D-22** | 默认采集分辨率与帧率 | 1280×720@30，离线可重渲到 1080p | — |
| **D-25** | 自动生产的指令来源 | 脚本导航，加模板指令和 LLM 生成的中文指令，都走同一输入框路由 | 生成指令的 LLM 同样走 Codex（见 D-29） |
| **D-26** | 增强结果是否回到游戏 | 不回，只做离线增强用于训练 | — |
| **D-28** | 失败、澄清、拒绝片段 | 保留并打标签，作为负样本 | — |
| **D-29** | 训练数据的规划输出由哪个模型产生 | 全部沿用 MIMI Codex 会话 | **风险**：用 Codex 输出训练模型是否被服务条款允许，需法务确认。确认前，批量数据只能内部试用，不得进入正式训练集。I 单在 manifest 里记录模型实际路由，方便事后筛除 |
| **D-30** | 原版基线怎么补齐 | 补 UE，不补 Windows | **owner 待办**：开通 `elsewhere-assets` 读权限；装完 UE 5.8；登录 MIMI Codex。Windows 项（CA-01～06、RC-04～09 的 Windows 与 Chaos 路径）用历史证据加源码测试对照，判定栏注明「原版仅 S/L/H」 |

**开发组织**（同日选定）：

- 各工作单在本机用 git worktree 开发，一单一分支，不建远端。
- 规划文档放在单独分支 `plan/v0.4`，各单从它拉分支。
- 由一个专职合流会话负责 `integration` 分支和 H 单验收。
- 所有工作单同时开工，F 和 G 也立即开。派单文件见 `docs/dispatch/`。

---

## 附录 A · 已定案项

v0.2 里的问题，分两类定案。

**按原版定案**：

| 原编号 | 定案 | 依据 |
|---|---|---|
| D-02 | 语音本次不做（owner 2026-12-02） | — |
| D-08 | 固定出生点；被占时就近找安全点 | PL-01、TX-04 |
| D-09 | 撤销刚才的事务或指定 txId，窗口 30；另有命名检查点，恢复可撤销 | TX-02、TX-03、WB-06 |
| D-10 | 规划用已登录的 MIMI Codex 会话，保留 Claude Code 适配，模型面板可切换 | AI-04 |
| D-11 | 伴侣页进入同一会话，单所有者租约，按 request_id 查询 | AI-01、AI-06 |
| D-13 | F 单首条纵切做低地引水 | FX-02 |
| D-16 | 桌面 Chrome，macOS 与 Windows | 原版平台 |
| D-17 | 楼层 1–30，同原配方 | BL-06、`town.mjs` |
| D-27 | 不需玩家确认：先粗框、逐块生长、自动单次提交；Esc 跳过演出，取消撤作业 | BL-01、BL-02、BL-04 |

**技术选型，按推荐由实施方定案**：

| 原编号 | 定案 |
|---|---|
| D-03 | stage 直接安装 tgz，从 exports 生成 import map |
| D-04 | 以 tgz SHA 为准，CI 路径保留到 M1 后退役 |
| D-05 | 32³ 起步，实测后可调（H-3） |
| D-06 | 地形区块加原件局部占据两层 |
| D-07 | v1 自动迁移并保留只读备份 |
| D-12 | M0 一次性迁到 TypeScript（AGENTS.md） |
| D-18 | 首批 B～I 与 O 全部同时开工（owner 2026-12-02 选定最大并行） |
| D-20 | 录可重放源加离线重渲染，兜底为轨迹回放 |
| D-23 | 先做 dawn-node 探针，再 GPU Chrome；需要采购机器时再提出 |
| D-24 | episode 目录加 WebDataset tar 分片 |
| D-01 | 语音本次不做，不评估 |

**仍需 owner 另行确认，不属于本轮**：D-14（UE 与历史 Web 存档导入，本期不做）、D-15（远端仓库与凭证）。
