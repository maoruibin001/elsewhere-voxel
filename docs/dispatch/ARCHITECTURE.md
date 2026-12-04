# 架构规范 v0.5（模块化、可扩展、性能优先）

**优先级：高于 `implementation-requirements.md` §5 以及 COMMON.md 中与本文冲突的条目。** 所有工作单开工和每次 rebase 后都要重读本文。
适用范围：16 个单全部。已落地的 B、C、I 代码按第 9 节迁移。

## 0. 目标

1. **新增内容不改旧代码。** 加一个配方、材质、意图、行为、规则、环境预设、关卡、采集通道、UI 面板，都只新增文件并注册，不改核心。
2. **模块之间只通过契约通信。** 禁止 import 其他模块的内部文件。
3. **时序由调度器决定。** 与安装顺序、文件加载顺序无关，重放逐 tick 一致。
4. **性能是设计约束。** 预算写进调度器和门禁，不靠事后优化。

## 1. 分层与依赖规则

```
L0 contracts   纯类型与 token，无运行时逻辑        所有人可读，只有 C 可改
L1 kernel      模块宿主、服务、注册表、事件、调度、固定步、遥测、Worker 池   C
L2 modules     world / physics / player / content / render / command / behavior / sim / capture ...   各单
L3 levels, ui  关卡与界面，只消费服务                  各单
L4 app         game.ts：只是模块清单，不含逻辑          H
```

- 允许的 import：自己目录内部；`src/contracts/**`；`src/kernel/**`（只能经 `index.ts`）。
- **禁止**：import 其他模块的任何文件（包括它的 `index.ts`）；上层被下层 import；任何模块 import `game.ts`。
- 跨模块能力一律走服务 token（第 3 节），接口类型放在 `src/contracts/services/<name>.ts`。
- 每个模块目录结构固定：
  ```
  src/<module>/
    index.ts        只导出 `export const module: ModuleDef`
    internal/**     私有实现
    types.ts        本模块新增的 Intent / Op / Event 声明（见第 4 节）
    *.test.ts
  ```
- **强制手段**：B 单提供 `tools/build/check-boundaries.ts`（见第 10 节），并入 `npm test`，违规即失败。

## 2. 模块与装配

```ts
// src/contracts/kernel.ts（C 发布；本节为权威签名）
export type Disposer = () => void;

export interface ServiceToken<T> { readonly id: string; readonly _t?: T }
export const defineService = <T>(id: string): ServiceToken<T> => ({ id });

export interface ModuleDef {
  readonly id: string;                         // 全局唯一，如 'physics'
  readonly requires?: readonly ServiceToken<unknown>[];
  readonly provides?: readonly ServiceToken<unknown>[];
  readonly capabilities?: readonly string[];   // 负责的能力 ID，如 ['PH-01','PH-02']
  readonly deterministic?: boolean;            // true：受确定性扫描约束
  install(ctx: ModuleContext): void | Disposer | Promise<void | Disposer>;
}

export interface ModuleContext {
  readonly logger: AppLogger;
  provide<T>(token: ServiceToken<T>, impl: T): void;
  use<T>(token: ServiceToken<T>): T;           // 缺失即抛错
  tryUse<T>(token: ServiceToken<T>): T | undefined;
  extend<K extends string, V>(reg: RegistryToken<K, V>, key: K, value: V): void;
  schedule(system: SystemDef): Disposer;       // 固定步系统（第 5 节）
  onFrame(system: FrameSystemDef): Disposer;   // 渲染帧系统
  readonly events: EventBus;
  readonly telemetry: Telemetry;
  readonly workers: WorkerPool;
}
```

- `game.ts` 只写 `bootstrap([moduleA, moduleB, ...])`。内核按 `requires/provides` 拓扑排序；**缺依赖、环依赖、重复提供都在启动时报错并列出模块名**；排序并列时按 `id` 字典序，保证稳定。
- 开关模块只需改清单。关卡、验收档、采集档是不同的清单，不是不同的代码分支。
- 旧的 `AppContext.onFixedUpdate` 在内核落地后删除，不保留别名。

## 3. 服务（跨模块能力的唯一入口）

接口放 `src/contracts/services/`，由提供方起草、C 评审后冻结。实现方在 `provides` 里声明。

| 服务 token | 提供方 | 用途 |
|---|---|---|
| `WorldService` | C | 读区块和实体、空间查询（射线、盒、邻近）、`WorldRead` |
| `CommandBus` | C | `submit(envelope) → Promise<CommandReceipt>`，去重、校验、事务、撤销、检查点 |
| `StoreService` | C | 存档 v2、迁移、episode 存储 |
| `MaterialRegistry`、`PrototypeRegistry`、`RecipeRegistry` | D1 | 材质（含 semanticClass 和 density）、原型、配方 |
| `LggCompiler` | D1 | LGG → WorldPatch（压缩形式） |
| `PhysicsService` | D2 | 刚体、KCC、触发器、通行检查 `canTraverse` |
| `PlayerService`、`CameraService` | D2 | 玩家状态、相机状态机（含 F6、施工镜头接管） |
| `EnvironmentService`、`RenderService` | D3 | 环境预设、固定机位截图、帧通道输出 |
| `RouterService` | E1 | 本地解析，规则可扩展 |
| `PlannerService` | E2 | 流式规划，工具可扩展 |
| `PresenterService` | E1 | 施工演出、回执 UI |
| `BehaviorService`、`RuleService` | J | 行为和规则运行时 |
| `FieldService` | F | 水、火、天气场 |
| `LevelService` | W | 关卡注册和切换 |
| `CaptureService` | I | 录制、重放、多通道输出 |

规则：
- 服务接口只暴露稳定语义，不暴露引擎对象（Rapier、WebGPU 句柄不出模块）。
- 服务方法不得同步触发世界写入；写入只走 `CommandBus`。
- 需要新服务或改接口，提 `docs/contract-requests/`，不得自己在别处定义。

## 4. 扩展点（开闭原则）

所有扩展点是**注册表**。注册表由内核提供，key 为字符串，重复注册抛错，`list()` 按 key 排序，保证确定性。

| 注册表 | 登记者 | 登记内容 |
|---|---|---|
| `IntentHandlers` | 任何模块 | `type → { validate, plan }`，把意图编译成 WorldPatch |
| `OpAppliers` | C 及需要自定义 op 的模块 | `WorldOp.type → apply` |
| `Prototypes` / `Recipes` | D1、关卡模块 | 数据加编译函数，新增内容只加文件 |
| `Materials` | D1 | `MaterialDef`，必须带 semanticClass |
| `BodyKinds` | D2、G2 | 刚体类别和驱动 |
| `BehaviorKinds` / `RuleKinds` | J | 行为和规则类型 |
| `FieldKinds` | F | 水、火、天气 |
| `EnvPresets` | D3 | 环境预设 |
| `ParserRules` | E1 及关卡 | 本地短指令规则 |
| `PlannerTools` | E2 及关卡 | 规划工具集 |
| `Levels` | W、G1、G2 | `LevelDef { id, setup, rules, ui }` |
| `CaptureChannels` | I | 采集通道 |
| `UiPanels` | 各 UI 模块 | 面板 |

**Intent 和 WorldOp 改为开放，用声明合并扩展：**

```ts
// contracts/command.ts（C）
export interface IntentMap {}        // 核心意图在此声明
export type Intent = { [K in keyof IntentMap]: { type: K } & IntentMap[K] }[keyof IntentMap];

// src/sim/types.ts（F，自己的文件，不改契约）
declare module '../contracts/command.ts' {
  interface IntentMap { ignite: { target: Ref; radiusMeters: number } }
}
// src/sim/index.ts 里：ctx.extend(IntentHandlers, 'ignite', { validate, plan })
```

`WorldOp`、`Event` 同理（`OpMap`、`EventMap`）。核心集合（setCells、spawn、edit、undo 等）仍由 C 维护。**判据：新增一种玩法，不应出现对 `src/contracts/` 或他人目录的修改。**

事件总线：`EventToken<T>` 类型化；在固定步内 emit 的事件**在当前阶段结束时按注册顺序投递**，不得在 emit 处同步重入。

## 5. 确定性调度

固定步阶段固定，**执行顺序 = (阶段序号, order, id)**，与安装顺序无关：

```
input → control → physics-pre → physics → behavior → sim → rules → growth → admit → post → record
```

```ts
export interface SystemDef { id: string; phase: Phase; order?: number; budgetMs?: number; run(step: FixedStep): void }
export interface FrameSystemDef { id: string; stage: 'pre-render'|'render'|'post-render'; budgetMs?: number; run(f: FrameInfo): void }
```

- 驱动器（C）：墙钟累加器，每帧最多追赶 5 步，超出丢弃并记 `dropped_steps`（不得死亡螺旋）；提供插值系数 `alpha` 给渲染；无头模式用 `stepTo(tick)`，两者共用同一份系统列表。
- 禁止在 `deterministic: true` 的模块里使用 `Date.now`、`performance.now`、`Math.random`、`setTimeout`、`requestAnimationFrame`、`for…in` 遍历对象顺序依赖。B 的边界检查器负责扫描。随机数只用 `ctx.rng(streamName)`，每个模块拿独立的播种流，避免一个模块多抽一次扰动全局。
- 模块之间的交互全部发生在阶段边界，系统内不得同步调用其他模块的写入接口。

## 6. 性能架构（硬规则）

### 6.1 数据形状
- **批量编辑禁止每格一个对象。** `CellEdit[]` 只允许用于 ≤ 64 格的小编辑。大编辑用压缩形式，由 C 在契约里提供：
  - `fillBox { aabb, materialId }`
  - `setChunkRuns { key, baseRevision, palette, runs: Uint32Array }`（RLE，可转移）
  - `setChunkCells { key, baseRevision, palette, cells: Uint8Array|Uint16Array }`
  - `ChunkDiff` 同样用脏盒加压缩数据，不带逐格对象。
- LGG 编译器、配方、关卡生成输出**盒和游程**，不输出逐格列表。
- 热路径（固定步、渲染帧）**零分配**：复用 Vec3、数组、typed array；热路径内不得有 JSON、字符串拼接、闭包新建、`Array.from`、展开运算符。日志写环形缓冲，批量刷出。

### 6.2 线程与预算
- 重活放 Worker：区块网格化、碰撞体合并、LGG 编译、采集编码、存档序列化。通信用可转移 `ArrayBuffer`，消息格式在 `contracts/workers.ts` 声明。内核提供 `WorkerPool`（大小默认 `min(4, hardwareConcurrency-1)`）。
- 主线程预算：接纳每帧 ≤ 4 ms；每个系统自带 `budgetMs`，超出由调度器记数并写入遥测；单步总预算 ≤ 6 ms（固定步 60 Hz 时），渲染帧 p95 ≤ 20 ms。
- 工作按**脏集合**驱动：模块订阅 `WorldCommitted.chunkDiffs`，只处理受影响区块；**禁止每帧或每步全场扫描**。查询走空间索引（实体网格加区块脏位）。
- 缓存必须有上限：区块网格、碰撞体、纹理用 LRU，远区块降级或驱逐；每类缓存声明容量。

### 6.3 渲染与物理
- 一个区块、一种材质一个 draw；视锥剔除；远处区块用合并网格；阴影级联数、分辨率走配置，档位可降。
- 碰撞体按区块合并成 box；不得每格一个 collider；休眠体不参与更新；CCD 只给快速物体。
- 着色器与管线在启动时预热，运行时不得出现编译卡顿。

### 6.4 遥测与门禁
- 内核提供 `Telemetry`：`mark(TimingPoint)`、`span(name)`、帧统计环形缓冲（帧耗、每系统耗时、draw call、三角形、活跃区块数、Worker 队列长度、丢弃步数）、一键导出 JSON。
- 预算统一写在 `perf/budgets.json`，条目取自需求文档 §3.1，由 C 起草、各单补自己的场景预算。
- `npm run perf`（B 搭框架）在真实 Chrome 里跑各单提交的**性能场景**（`perf/scenarios/<单号>-*.ts`），对照预算；超线即失败。
- **每单都必须交付至少一个性能场景**，覆盖自己最重的路径（例：D1 编译 30 层房、D2 200 个动态体、F 水场 10 万格、G1/G2 满编战斗、W 最大关卡）。
- H 每次合流必须跑边界检查和性能门禁；性能回退超过预算 10% 的合并退回。

## 7. 内容与关卡数据化

- 配方、材质、预设、关卡布局优先写成**数据（JSON/TS 对象）加一个小编译函数**，注册进对应注册表；新增内容 = 新增一个文件。
- `LevelDef`：`{ id, title, setup(world), rules, panels, spawn }`。Arena、Robocraft、旧 Web 关卡都是模块加 `LevelDef`，不允许修改 `game.ts` 或核心。
- 原版能力 ID 记录在 `ModuleDef.capabilities`，H 据此自动生成覆盖表。

## 8. 版本与兼容

- `src/contracts/CHANGELOG.md` 记录每次变更；破坏性变更需提前一个合流周期在 `docs/contract-requests/` 公告。
- 存档、episode、日志格式带 `schemaVersion`，只增字段不改义；迁移函数登记在 `StoreService`。
- 服务接口按语义版本（`id: 'physics@1'`）。需要并存两个版本时，旧版本保留一个里程碑。

## 9. 已落地代码的迁移（C、B、I）

| 单 | 动作 |
|---|---|
| C | **最高优先，24 小时内**：①`src/kernel/`：`defineService`、`ModuleDef`、`bootstrap`、`Registry`、`EventBus`、阶段调度、固定步驱动器、`Telemetry`、`WorkerPool` 骨架、`ctx.rng`。②`contracts/kernel.ts`、`contracts/services/*` 草案 v1。③`IntentMap/OpMap/EventMap` 开放化，增加压缩 op 与压缩 `ChunkDiff`。④用 `schedule()` 替换 `onFixedUpdate`，现有 `replay` 测试保持通过。⑤发布后在 `docs/contract-requests/` 通告所有单。 |
| B | 在 `tools/build/` 增加 `check-boundaries.ts`（第 10 节）、`new-module.ts` 脚手架（`npm run new:module <id>` 生成目录模板和测试桩）、`npm run perf` 框架（headless Chrome、读取 `perf/budgets.json`、跑 `perf/scenarios/*`）。`runtime/bootstrap.ts` 改为调用内核 `bootstrap`。 |
| I | `src/capture/` 导出 `ModuleDef`，提供 `CaptureService`；通道通过 `CaptureChannels` 注册表扩展，不在核心里写死八个通道。 |
| 其余 | 开工第一步：按 `ModuleDef` 建骨架并通过边界检查；内核落地前，先对着本文签名写 `src/<module>/types.ts` 和服务接口，不要等。 |

## 10. 边界检查器规则（B 实现）

1. 解析每个 `src/**/*.ts` 的 import，违反第 1 节规则的报错。
2. 对 `deterministic: true` 的模块（用文件头注释 `// @deterministic` 或 manifest 标记），扫描 `Date.now`、`performance.now`、`Math.random`、`setTimeout`、`setInterval`、`requestAnimationFrame`。
3. 对标记 `@hot` 的文件，扫描热路径内的 `JSON.`、`Array.from`、`...` 展开、`new Array`、`.map(` / `.filter(` / `.forEach(` 的新分配（白名单需注明原因）。
4. 每个模块必须导出恰好一个 `ModuleDef`，`id` 与目录名一致，`capabilities` 必须出现在能力清单里。
5. 非法的跨模块类型引用（`import type` 也算）一并拦截。

## 11. 验收新增项（H 把关）

- 边界检查、`npm test`、`npm run perf` 三项全绿才能合入 `integration`。
- 任意一个模块可以从 `game.ts` 清单里摘掉，其余模块仍能启动并通过自己的测试（依赖它的模块在启动时给出明确的缺失依赖错误）。
- 演示用例：新增一种意图（例如 `ignite`）、一个配方、一个材质、一个环境预设、一个关卡，各自只新增文件，`git diff` 里不出现 `src/contracts/`、`src/kernel/`、`game.ts` 的修改。由 H 在 M1 前验证并写入报告。
- 同一输入日志在不同的模块安装顺序下重放，逐 tick 哈希一致。
