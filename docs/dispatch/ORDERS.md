# 工作单任务书（16 单同时开工）

> **架构与性能规范见 `ARCHITECTURE.md`（v0.5），与本文冲突时以它为准。** 下表的「你拥有」路径之外，另有：C 拥有 `src/kernel/`、`src/contracts/services/`、`perf/budgets.json`；B 拥有 `tools/build/check-boundaries.ts`、`tools/build/new-module.ts`、`perf/runner/`；每单拥有自己的 `perf/scenarios/<单号>-*.ts`。每单的 `index.ts` 导出 `ModuleDef`，新增玩法只加文件不改契约。

- 每单的 worktree 是 `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/<单号>`，分支是 `wo/<单号>`。
- 先读 `COMMON.md`。
- 90 项能力（91 项减去 AI-02）在下表里分配，每项只归一单，不重叠。
- 下表的「你拥有」是唯一可写路径。另外每单都可以写：
  - `acceptance/parity/<你的 AC-ID>/voxel/`
  - `docs/reports/<单号>.md`
  - `docs/contract-requests/<单号>-*.md`
  - 本单的测试文件

## 分配总表

| 单号 | 主题 | 负责能力 ID | 你拥有 |
|---|---|---|---|
| B | SDK、工具链、stage | 无（基础设施，W0 门禁） | `package.json`、`tsconfig*.json`、`runtime/`、`launch.py`、`tools/build/` |
| C | 契约、世界、事务、存档、固定步 | TX-01、TX-02、TX-03、TX-04、QS-01、FX-01 | `src/contracts/`、`src/world/`、`src/store/`、`src/engine/`、`src/terrain/`、`world-state*.mjs`、`world-store.mjs` |
| D1 | 内容、配方、LGG 编译、材质、资产库 | BL-03、BL-05、BL-06、BL-07、BL-09、BL-10、TX-05 | `src/content/` |
| D2 | 3C 与物理 | PL-01、PL-02、PH-01、PH-02、PH-03、PH-04、QS-05 | `src/player/`、`src/physics/` |
| D3 | 光影、环境、截图评审 | FX-05、QS-06（以及 R-LT-1..4 的阴影、天空、曝光、AO） | `src/render/` |
| E1 | 本地快道、施工演出、回执 | BL-01、BL-04、BL-08、QS-03 | `src/command/local/`、`src/command/router.ts`、`src/presentation/`、`src/ui/input/`、`src/ui/receipt/` |
| E2 | 开放规划与 MIMI sidecar | BL-02、AI-04、AI-06、QS-07 | `src/command/planner/`、`server/mimi-sidecar/` |
| E3 | 伙伴、面板、图片、语义查询 | AI-01、AI-03、AI-05、QS-02、QS-04 | `src/ui/chat/`、`src/companion/`、`companion/`、`src/query/` |
| J | 行为与规则 | PL-03、PH-05、BE-01..05、BL-11、RL-01..04 | `src/behavior/`、`src/rules/` |
| F | 水、火、天气、动态 | FX-02、FX-03、FX-04、FX-06、DY-01..05 | `src/sim/` |
| G1 | 竞技场 | CA-01..06 | `src/levels/arena/` |
| G2 | Robocraft | RC-01..12 | `src/robocraft/` |
| W | 旧 Web 关卡与沙盒 | WB-01..16 | `src/levels/web/` |
| I | 视频训练数据 | 无（需求文档第 7 节，I 单） | `src/capture/`、`tools/batch/`、`docs/data-format.md` |
| O | 原版基线采集 | 无（采集原版一侧的 90 项） | `acceptance/parity/*/original/`、`tools/parity/original/`、`docs/parity/` |
| H | 合流与签收 | 无（汇总 90 项判定） | `game.ts`、`index.html`、`game.css`、`browser-acceptance.*`、`acceptance/`（不含 `original/` 和 `voxel/`）、`tools/parity/report/`、`integration` 分支 |

- 合计 6 + 7 + 7 + 2 + 4 + 4 + 5 + 12 + 9 + 6 + 12 + 16 = 90。
- 旧文件 `game.mjs`、`scene.mjs` 由 H 单在新入口接管后删除。
- `voice*.mjs` 不动，语音本次不做。

---

## B · SDK、工具链、stage（W0 门禁，所有单依赖）

**v0.5 新增（高优先）：** 实现 `check-boundaries.ts`（ARCHITECTURE.md 第 10 节）、`npm run new:module <id>` 脚手架、`npm run perf` 框架（真实 Chrome，读 `perf/budgets.json`，跑 `perf/scenarios/*`）；`runtime/bootstrap.ts` 改为调用 C 的 `bootstrap([...])`；三项并入 `npm test` 或独立门禁脚本。

1. 搭建 TypeScript 工具链，要求：
   - strict 模式。
   - 支持浏览器 ESM 构建。
   - `npm test` 能同时跑 node 和 vitest。
   - `npm run dev` 用 127.0.0.1 本地服务。
2. 用固定 tgz 安装引擎（`file:` 依赖），启动时校验 SHA-256 并核对引擎 commit。
3. 补齐 tgz 缺失的 shader manifest：从固定 commit 的源码生成，写进 `runtime/`。
4. 核对 Modeling WASM 的差异（本地 `09c99855…`，CI `6a4ad6bb…`），记录哪个产物在用、怎么复现。
5. 把 `runtime/stage.py` 和 `serve.mjs` 的打包流程改成可重复的脚本。
6. 提供 `AppContext` 的启动骨架：
   - 引擎实例、FixedUpdate 钩子、日志。
   - 给各单 `install()` 用的注册表。
   - 骨架只放 `tools/build/` 和 `runtime/` 侧；`game.ts` 的装配交给 H。
7. **24 小时内**先交付「空场景 + WebGPU 跑起来 + TS 构建通过」到 `wo/B`，并通知 H 合流。
8. 验收：
   - 干净 clone 后，`npm ci && npm run build && npm test` 全部通过。
   - 真实 Chrome 跑出 60 FPS 空场景。
   - SHA 校验失败时拒绝启动。

## C · 契约、世界、事务、存档、固定步

**v0.5 新增（最高优先，24 小时内先做）：** 落地 `src/kernel/`（ModuleDef、服务 token、注册表、事件总线、阶段调度、固定步驱动器、遥测、WorkerPool、`ctx.rng`）与 `contracts/kernel.ts`、`contracts/services/*` 草案 v1；把 `Intent/WorldOp/Event` 改成可用声明合并扩展；增加压缩编辑 op 和压缩 `ChunkDiff`；用 `schedule()` 取代 `onFixedUpdate`，保持现有重放测试通过；发布后通告所有单。起草 `perf/budgets.json`。

1. **第一天**在 `src/contracts/` 发布契约草案 v0。范围是需求文档 §5 的全部 TS 类型：
   - CommandEnvelope、WorldPatch、Receipt、MaterialDef（带 semanticClass 和 density）。
   - EntityDef 和稳定的 entityId/partId。
   - EnvironmentState、WorldRead 查询。
   - 帧通道元数据。

   之后每处理一个契约请求就递增版本号，并写进 `src/contracts/CHANGELOG.md`。
2. 世界模型：0.25 m 体素格、32³ 区块，加上实体和原型。还要提供播种 RNG 和 `simTick` 时钟。
3. 单写者 WorldHost 事务，顺序是：
   1. 去重（request_id 幂等，TX-01）
   2. 校验
   3. LGG 编译结果转成 WorldPatch
   4. Worker prepare
   5. 固定步成对接纳（保留旧句柄）
   6. 短 IDB 事务
   7. 发布
   8. 观察
4. 撤销与检查点：撤销栈 30（TX-02），可以撤销最近一次，也可以按 txId 撤销；检查点见 TX-03。
5. IDB 存档 v2，库表为：heads、chunks、entities、environment、bodies（含刚体动量，TX-04）、log（admittedTick）、checkpoints、requests、episodes。刷新后状态要完全还原。
6. 地形区块生成（FX-01）：播种、确定性。Worker 网格化。区块编辑要求 p95 ≤ 120 ms，且主线程每帧 ≤ 4 ms。
7. 输入日志加种子，实现确定性重放 API，给 I 单使用。
8. 接管 `world-state.mjs` 和 `world-store.mjs`：迁移到 TS 后删除，保留并迁移原有测试。
9. 验收：
   - 6 项 AC 对照证据。
   - 同一份输入日志重放两次，世界哈希逐 tick 一致。
   - 断电（杀掉标签页）后重开不丢数据。

## D1 · 内容、配方、LGG 编译、材质、资产库

1. LGG 编译器（BL-03）：把模型输出的结构计划（LGG）编译成体素和实体 WorldPatch。**模型永远不直接输出体素。**
2. 配方要照搬原版 `kernel/src/recipes/town.mjs` 的参数：
   - house 1–30 层，默认 2 层，9 × 8 m，层高 3.2 m 对齐到体素后为 3.25 m。
   - 其余配方和别名全部照原版搬（BL-05、BL-06）。
3. 热配方路径：常用配方预编译成模块序列，满足「热配方粗盒 ≤ 500 ms，可进入 ≤ 2 s」。
4. 资产库（BL-07）、部件换色（BL-09）、表面与材质（BL-10）、配方另存与复制（TX-05）。
5. MaterialDef 表要覆盖原版全部材质，每项都要标 semanticClass 和 density。
6. 验收：
   - 7 项 AC 对照。
   - 每个原版配方都能编译出可通行结构，门洞净空经 D2 的扫掠测试通过。

## D2 · 3C 与物理

1. 玩家控制（PL-01）照搬原版：
   - WASD、鼠标视角、Space 跳、Shift。
   - 参数照原版：5 m/s，Shift 对应 24%（以原版源码为准）。
   - 碰撞用 Rapier KCC。
2. F6 俯瞰（PL-02）。
3. 物理照原版：
   - 静态、动态、触发器三类（PH-01..04）。
   - 质量 = 体积 × 材质密度。
   - 可以推、滚、掉落。
4. 通行检查（QS-05）：门洞、楼梯、净空扫掠，给 D1、E1、H 调用。
5. 物理全部在 FixedUpdate 内运行，刚体状态交给 C 存档（TX-04 要求的动量）。
6. 验收：
   - 7 项 AC 对照。
   - 推箱子旅程 J8 跑通。
   - 60 FPS，帧时 p95 ≤ 20 ms。

## D3 · 光影、环境、截图评审

1. 落实 R-LT-1..4：太阳方向光阴影（级联）、天空、曝光、AO 或等效方案。体素面要有可辨识的明暗。
2. 环境预设（FX-05）照原版：
   - 黄昏、夜晚、雾、太阳角度、曝光。
   - 操作流程为预览 → 取消 / 保存 → 撤销。
   - 状态写进 C 的 EnvironmentState。
3. 截图与评审（QS-06）：
   - 照原版的取景、截图和对比能力。
   - 同时提供 H 和 O 用的固定机位 API，参数为位置、朝向、FOV，用来成对截图。
4. 验收：
   - 2 项 AC 对照。
   - 所有预设下，帧时 p95 ≤ 20 ms。

## E1 · 本地快道、施工演出、回执

1. 三层路由：
   - 本地解析器处理短指令、别名、楼层和颜色等。
   - 识别不了的交给 E2 的开放规划。
   - 歧义走澄清；本地澄清 ≤ 350 ms。
2. 本地短指令时延：p50 ≤ 150 ms，p95 ≤ 350 ms；输入反馈 p95 ≤ 100 ms。
3. 施工演出照原版：
   - 先出粗盒（BL-01），再按模块生长，每个模块约 3 s，并行时合计约 5 s（BL-04）。
   - 完成后自动一次提交，不需要确认。
   - Esc 只跳过演出；取消会移除尚未提交的部分。
4. 编辑：移动、旋转、删除（BL-08）。
5. 视角相对选择（QS-03）：支持「左边那栋」「右边那个」这类说法（view_left/right），选择令牌有效期 120 s。
6. 输入框和回执 UI 默认暗色。
7. 验收：
   - 4 项 AC 对照。
   - 时延实测报告的样本数 ≥ 200。

## E2 · 开放规划与 MIMI sidecar

1. `server/mimi-sidecar/`：
   - 只监听 127.0.0.1，凭证只留在 sidecar，不进浏览器。
   - 复用本机已登录的 MIMI Codex 会话。
   - 另有 Claude Code stream-json 适配器（AI-04），带模型面板和设置。
2. 开放规划（BL-02）：
   - 模型以流式输出结构计划 LGG，不输出体素，由 D1 编译。
   - 先出粗盒，再按模块流式生长，最后一次提交。
   - 时延要求：粗盒 ≤ 3 s，首个施工 ≤ 8 s，整体 p50 ≤ 15 s、p95 ≤ 30 s，模型澄清 ≤ 3 s。
   - 会话要保温（warm session）。
3. 澄清、去重、断线恢复（AI-06）。
4. DSL 和规则查询（QS-07）。
5. 记录每次规划的模型原文、路由和模型名，写进 episode，供 I 单使用。
6. 付费测试预算：开发期累计不超过 200 次真实请求，其余用录制回放来测。
7. 验收：
   - 4 项 AC 对照。
   - 从原版基线 46.6 s → 38.8 s 的同一组提示词出发，达到上述时延线。

## E3 · 伙伴、面板、图片、语义查询

1. 伙伴页（AI-01）：
   - 与主游戏共用同一会话，用单一 owner 租约。
   - 照原版的同步行为（AI-06 的租约部分与 E2 协调，契约走 C）。
2. 图片输入（AI-03）：上传或粘贴图片，作为规划输入，经 E2 送给模型。
3. 聊天面板、悬浮球、头像（AI-05），默认暗色。
4. 语义查询（QS-02）、标签和变化流（QS-04），基于 C 的 WorldRead。
5. 验收：5 项 AC 对照。

## J · 行为与规则

1. 移动平台和乘坐（PL-03），确定性运动。
2. PH-05（以 01 号文档定义为准）。
3. 行为系统 BE-01..05：照原版的行为种类、参数和触发方式。
4. BL-11。
5. 规则 RL-01..04：照原版规则语义、冲突处理和反馈。
6. 全部在 FixedUpdate 内运行，用播种 RNG。
7. 验收：12 项 AC 对照，每个动态项都录 ≥ 5 s 视频。

## F · 水、火、天气、动态

1. FX-02、FX-03、FX-04、FX-06：照原版的水、火、天气等环境效果（以 01 号文档为准）。表现可以换成体素风格，但交互语义要一致。
2. 动态系统 DY-01..05：照原版。
3. 对 W 单（如洪水类关卡）提供 `src/sim/index.ts` 的场接口，经 C 发布契约。
4. 验收：9 项 AC 对照，动态项都录视频；开启效果后帧时 p95 ≤ 20 ms。

## G1 · 竞技场

1. CA-01..06：照原版 Combat Arena 的规则、单位、计分和流程。
2. 原版的 Windows/Chaos 路径不重跑（D-30），以历史证据和源码测试为基线。
3. 依赖 D2 的物理和 J 的行为，未交付前先用 stub。
4. 验收：6 项 AC 对照。

## G2 · Robocraft

1. RC-01..12，照原版 M1/M2：
   - 原子 prefab 语言，34 个 prefab。
   - 体素伤害内核。
   - 可驾驶载具、加权操控混合、物理铰接。
2. 原版 RC-04..09 的 Windows/Chaos 路径以历史证据加源码测试为基线（D-30）。
3. 验收：12 项 AC 对照，动态项都录视频。

## W · 旧 Web 关卡与沙盒

1. WB-01..16：照原版 Web 版全部关卡和沙盒能力（含 WB-06 检查点、WB-08 录制 WebM + JSONL）。
2. 原版 Web 版可以直接运行，所以每项都要和原版行为逐步核对。
3. 依赖 F、J、D2，未交付前先用 stub。
4. 验收：16 项 AC 对照。

## I · 视频训练数据（需求文档第 7 节）

1. 逐帧对齐的通道：
   - 干净 RGB（不含 UI）、深度、法线。
   - 实例、部件、语义 ID。
   - 运动矢量、相机内外参。
2. 采集规格（D-19、D-21、D-22、D-26、D-28）：
   - 两类片段都要：游玩片段和程序化片段。
   - 先全通道采集，之后再收敛。
   - 720p30。
   - 不回放回游戏。
   - 失败片段保留并打标签。
3. episode 目录格式加 WebDataset 分片，manifest 记录：
   - 引擎 commit、种子、输入日志。
   - 规划原文与模型路由。按 D-29，路由一律为 Codex；在法务确认前，数据仅限内部试用，manifest 里要注明。
4. 离线重渲：用 C 的重放 API 从输入日志重渲，与在线采集逐帧比对，哈希一致。
5. 批量脚本 `tools/batch/`：提示词用模板加 LLM 生成（D-25，经 Codex），可以无人值守跑。
6. 验收：
   - 一个 10 分钟的 episode 全通道导出。
   - 重放一致。
   - 通道之间像素对齐，误差 0。

## O · 原版基线采集

1. 先做原版 Web 版：本机可以直接运行。用隔离存档，按 08 号文档的 AC 步骤采集截图、视频和读回，放进 `acceptance/parity/<AC-ID>/original/`。
2. 原版 UE 版（锁 SHA `537c21c`）：
   - **等 owner 授权**以下事项后才能做：`elsewhere-assets` 读权限、UE 5.8 安装完成、MIMI Codex 登录。
   - 授权前，先用历史媒体（需求文档 §8.2 列出的截图、视频、evidence 01–09）建基线，并标为「历史证据」。
3. 写 `docs/parity/scene-map.md`：
   - 每个 AC 在原版和体素版上的同场景、同机位映射，固定机位参数给 D3 和 H 使用。
4. 不改原版仓库。原版的任何失败都只记录，不修。
5. 验收：90 项都有 original 侧证据或「无法采集」说明，并写明证据等级 B/H/F/L/S。

## H · 合流与签收（专职合流会话）

1. 维护 `integration` 分支，每天至少两次合并各单的 `wo/*`，顺序为 B → C → 其余。每次合并后跑全量测试，失败就退回给对应单。
2. 维护 `game.ts`、`index.html` 装配入口，调用各单的 `install()`。负责删除旧的 `game.mjs`、`scene.mjs`。
3. 浏览器验收脚本：用真实 Chrome 跑 J1–J12 旅程，以及需求文档 §1.2 的 M2 用例。
4. 对照报告：
   - 汇总 `acceptance/parity/*`，生成 `diff.json` 和 `verdict.md`。
   - 判定为对等、部分对等、不对等或无法对比。
   - 生成 HTML 报告（默认暗色），按 §8.4 的 13 个分组计数。
5. 里程碑门禁按需求文档第 9 节：**M5 要求 90 项全部判为对等**。
6. 时延和帧率总表：汇总各单实测，对照需求文档第 3 节的硬线。
7. 每天在 `docs/reports/H-daily.md` 追加：合流状态、阻塞的单、契约冲突、owner 待办。
