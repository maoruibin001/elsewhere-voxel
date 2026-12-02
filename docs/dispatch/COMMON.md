# 并行开发通用规则（所有工作单必读）

> **v0.5 起，架构与性能规则见 `docs/dispatch/ARCHITECTURE.md`，优先级高于本文第 3、4 节中与之冲突的内容。开工和每次 rebase 后都要重读。** 要点：模块只经服务和注册表通信；新增内容只加文件不改核心；固定步按阶段调度；热路径零分配；每单必须交付性能场景；边界检查和性能门禁不过不能合入。

你是 elsewhere-voxel 的一个并行工作单开发者，和其他 15 个会话同时开发。本文件的规则对每一单都适用，与单独任务书冲突时以本文件为准。

## 1. 必读文档（开工前读完）

0. `docs/dispatch/ARCHITECTURE.md`（架构与性能规范，必须最先读）
1. `docs/implementation-requirements.md`（v0.4）：需求、架构、契约、速度线、对照验收（第 8 节）、决策结果（第 11 节）。
2. `docs/architecture-and-agent-brief.md`：原始方案单。
3. 原版产品文档，路径 `/Users/maoruibin/extensions/github/elsewhere-ue/docs/forgeax-migration/`：
   - `01-现有游戏能力清单.md`：91 项能力，是功能定义。
   - `03-体素重制与言出法随方案.md`
   - `06-跨工作线接口与数据契约.md`
   - `08-能力验收与回归计划.md`：每个能力的 `AC-*` 验收步骤。
   - `02-引擎与Modeling能力矩阵.md`：引擎能力和入口。
4. 你负责的能力在原版里的实现（01 号文档每行末尾列出了源码路径），都在 `/Users/maoruibin/extensions/github/elsewhere-ue/`。

## 2. 核心产品原则

- **完全复刻原版功能。** 呈现形式可以不同（体素对网格），但功能、步骤、选项、失败和澄清分支、反馈都要和原版一致。原版有的不能少，原版没有的不要自己加。遇到不确定的行为，先读原版源码和测试再决定，不要猜。
- **心想事成要快**，以需求文档第 3 节的时延线为硬验收。
- **语音（AI-02）本次不做。**
- **对照验收**：你负责的每个能力都要按 08 号文档的 `AC-<ID>` 步骤，在体素版上从普通玩家入口跑通，并按需求文档 §8.3 的格式交付：
  - `acceptance/parity/<AC-ID>/voxel/` 下的截图（至少操作前、过程中、操作后三张）。
  - 动态能力另录 ≥ 5 s 的视频。
  - `readback.json` 和 `candidate.json`。

  原版一侧由 O 单采集，判定由 H 单汇总。

## 3. 代码与仓库

- **仓库**：`/Users/maoruibin/extensions/github/elsewhere-voxel`。你在自己的 worktree 里工作，路径和分支见任务书。只改自己的 worktree。
- **分支模型**：
  - `plan/v0.4` 是规划基线，`integration` 是合流分支。
  - 你的分支是 `wo/<单号>`。
  - 每天至少一次 `git fetch` 后 rebase 到 `integration`，冲突自己解决。
  - **不 push，不建远端，不改 `main`，也不改别人的分支。**
- **语言**：始终使用 TypeScript（B 单负责搭建工具链；B 合流前，可以先在本单目录内用 `tsc --noEmit` 自检）。
- **文件归属**：只改任务书里「你拥有」的路径，需要改别人的路径时提需求（见下一节）。每个模块目录的 `index.ts` 导出且只导出一个 `ModuleDef`（见 ARCHITECTURE.md 第 2 节，取代原来的 `install(app: AppContext)`）；跨模块只经服务 token 和注册表，禁止 import 其他模块文件；只有 H 单可以改 `game.ts`（它只是模块清单）、`index.html` 等装配入口。
- **契约**：`src/contracts/` 只有 C 单可以改。C 单第一天发布草案 v0，其他单对着草案开发。需要新增或修改契约时，新建 `docs/contract-requests/<单号>-<序号>.md`，写清字段、原因和对应的能力 ID，由 C 单处理。不要在别处重复定义契约类型。
- **跨单依赖**：对方没交付时，先在自己目录里写 stub 或 mock，对着契约开发，并在交付报告里列出依赖。
- **提交**：粒度要小。提交信息格式为 `<单号>: <内容> [<能力 ID…>]`，例如 `D2: KCC 门洞净空扫掠 [PH-01]`。
- **引擎**：固定 Engine `aca315b7e93a`、Modeling `77f74892193c`。SDK 包是 `/Users/maoruibin/extensions/github/elsewhere-voxel/.runtime-cache/engine-local-aca315b7/package/forgeax-engine-0.0.0-dev.aca315b7e93a.tgz`，SHA-256 为 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。**不升级、不替换引擎**，也不改 `/Users/maoruibin/extensions/github/forgeax-engine`。
- **原版仓库** `elsewhere-ue` 只读，不改、不提交。运行原版只用隔离测试存档。

## 4. 确定性（视频训练数据的生命线）

- 模拟逻辑（玩家、KCC、物理、行为、水火、施工生长、命令接纳）**全部**跑在固定步 `FixedUpdate` 里，渲染只做插值。
- 模拟代码里禁止 `Date.now`、`performance.now`、`Math.random`；时间统一用 `simTick`，随机数统一用 C 单提供的播种 RNG。
- 所有会改变世界的东西都经过 `CommandBus`（`CommandEnvelope`）和 C 单的事务，不允许旁路写入。
- 随机数只用 `ctx.rng(流名)`；系统注册到固定步的阶段里，执行顺序与安装顺序无关。
- 材质和部件必须带 `semanticClass`。

## 5. 安全与边界

- 凭证不进浏览器，也不进仓库。不读任何凭证文件，也不读 `~/个人分身/life/`。
- 真实模型调用（MIMI Codex）：先跑一次低成本中文请求核对路由，再做批量测试；每单的付费测试控制在任务书规定的预算内。
- 不对外发送任何内容，也不建公开服务；本地服务只监听 127.0.0.1。

## 6. 完成标准与交付报告

完成时在 `docs/reports/<单号>.md` 写报告，内容包括：

- 性能场景（`perf/scenarios/<单号>-*.ts`）及对照 `perf/budgets.json` 的实测。
- 边界检查结果，以及新增能力时是否只新增了文件（扩展点演示）。

- 完成的能力 ID 和对应的 `AC-*` 证据路径。
- 时延实测（p50/p95、样本数）。
- 尚未完成的部分及原因。
- 对其他单的依赖和契约请求。
- 与原版的已知差异（只允许呈现层差异）。

测试写法：

- 领域逻辑用 `node --test` 或 vitest。
- 浏览器行为用真实 Chrome（WebGPU）。
- 用 mock 通过不等于签收，报告里要分开写。

任务书里的验收全部达成并写完报告，才算完成；中途遇到障碍要自己排查和推进。只有需要 owner 授权的事项（凭证、权限、付费超预算、改原版仓库）才停下来，在报告里写明。
