# C 单 · 确定性基础设施

日期 2026-12-02，分支 `wo/C`。

## 已交付

- [契约 v0](../../src/contracts/index.ts)，草案提交 `63ab2bd`。包含 `AppContext`、固定步回调、命令封包、事务差分、回执、世界读模型、体素记录、稳定实体和部件身份、材质语义、候选身份及八个帧通道。版本记录见 [CHANGELOG](../../src/contracts/CHANGELOG.md)。
- [固定步及重放 API](../../src/kernel/index.ts)。`createFixedLoop` 从 tick 0 开始，显式推进到目标 tick，逐步调用同步更新。`createSeededRandom` 使用无符号 32 位种子。`replayInputLog` 拷贝初始快照和输入，按日志顺序执行同 tick 事件，输出 tick 0 至结束 tick 的 SHA-256 序列。
- [重放测试](../../src/kernel/replay.test.ts)。同一日志各从初态独立重放，601 个哈希逐项相等。改变种子在 tick 0 产生哈希差异，交换 tick 10 的两条输入顺序在 tick 10 首次产生差异。另覆盖固定步分批推进、递归推进失败、RNG 的固定测试向量，以及无效输入和非法哈希数据。

## 独立验证

- 严格 TypeScript 通过，额外开启 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`。
- Node 24.14.1 运行 `node --test world-state.test.mjs src/engine/replay.test.ts`，7 项 C 新测试、3 项已有世界状态回归全部通过。日志中的模块类型告警来自 B 工具链合流前的 checkout。
- 实机 Chrome / WebGPU、实际世界逐 tick 重放、玩家操作时延、区块编辑与崩溃恢复均待集成验证，C 实机样本数为 0。

## 离线诊断样本

Node 24.14.1、macOS arm64，同进程预热 1 次后运行 20 次 64 格夹具。每个数值为一次完整 600 tick 重放（含初始和每 tick 共 601 次 SHA-256）的耗时，单位 ms。采样时本机也在运行 Node 回归。p50 35.272 ms、p95 49.938 ms，按最近秩取值。末 tick 哈希为 `e8d76be1d8ebda90e3f04eb03358e1b273c50368f451341c6249dcb8a7ce91c0`。

```json
[44.364, 49.938, 45.033, 51.226, 39.799, 37.023, 35.272, 33.801, 39.576, 46.25, 33.529, 34.832, 30.893, 34.792, 32.108, 30.171, 35.009, 45.805, 36.011, 32.271]
```

## 接线与剩余核验

- v0 的 `AppContext.onFixedUpdate` 曾给 B/H 提供同步固定步回调，首个实际更新为 tick 1。v1 的装配改为 `ModuleDef` 与 `ctx.schedule`。
- I 可用 `replayInputLog` 复验日志。日志的初始状态与输入须支持 `structuredClone`，投影须包含完整权威状态并使用有限数和普通 JSON 值。在线核验可用 `hashWorldState(projectState(), random.state)`，并按同一 tick 关联。采集与渲染、像素对齐、多通道导出仍需集成候选。
- C 原任务中的单写世界事务、Worker 网格化、持久化 v2、检查点、前版存档迁移，以及 `AC-TX-01` 至 `AC-TX-04`、`AC-QS-01`、`AC-FX-01` 对照均待处理。当前交付为通用契约与独立离线重放，证据目录未创建。

## v0.5 通用内核迁移

- `bootstrap` 验证模块 ID、缺失依赖、重复服务和循环依赖，以服务拓扑和模块 ID 排序。模块经版本化 token 读取服务、按 key 注册扩展；安装失败时倒序释放先前模块。
- 固定步按阶段、order 和系统 ID 排序。事件在当前阶段结束投递，监听过程中新增的事件等到下一阶段边界。模拟与渲染共用驱动，墙钟追赶每帧上限 5 步，其余记入 `dropped_steps`；`stepTo` 可独立重放。每个模块及命名流得到独立 RNG。
- 遥测保存固定步、系统运行和渲染帧的近 480 次样本及超额计数。帧统计可接收渲染侧传来的 draw call、三角形与活跃区块数。WorkerPool 有硬并发上限、可转移消息、错误和释放路径，实际负载接线仍待相关模块。
- 候选把重放实现和其测试迁到 `src/kernel/`，`TickHash` 由 contracts 提供；迁移前公告见 [C-01](../contract-requests/C-01-kernel-v1.md)。参考原有存档与 episode 的 schema 未改。
- 严格 TypeScript 通过，Node 16/16（新内核 6、旧重放 7、旧世界 3）。不同模块装配顺序及不相干随机流消耗下，同一组输入逐 tick 哈希一致。
- [C 性能场景](../../perf/scenarios/C-phased-step.ts) 在浏览器内排 11 个阶段、44 个系统，每 tick 5,632 次确定性缓冲更新，预热 120 tick 后保存 300 个单步样本，门禁为单步最大 6 ms。页面同时验证一份 Worker transfer。实际 Chrome 样本和新边界检查由联合候选执行，C 单暂未签收。正式 B、C、H、I 的样本口径见 [预算](../../perf/budgets.json)。
- 新内核未接入旧根页游戏。WorldHost、存档 v2、区块 Worker 管线、真实世界的重放与正式 AC 仍待实现或取证。

## 旧存档迁移与检查点

- [StoreService](../../src/contracts/services/world.ts) 通过 [存档模块](../../src/store/index.ts) 向 kernel 注册。数据库升级到 v2 时保留原有 `worlds`、`requests` 与旧快照内容，增加 `heads`、`log`、`checkpoints`、`episodes`。同槽位由 Web Locks 和持久化 writer epoch 保护。世界快照、幂等回执、编辑日志和存档头在同一短事务中提交。
- 命名检查点由 `saveCheckpoint` 保存、`listCheckpoints` 枚举。`planCheckpointRestore` 和 `planUndoCheckpointRestore` 产生可由游戏事务提交的新版本，带入玩家位置时会检查受影响的建筑范围。重新打开存档后，最近一次提交若是恢复检查点，可以撤销此次恢复。清空世界的恢复计划允许 `houseId: null`。
- 更新后的旧入口可以续写 v2 数据库，与 TypeScript 入口使用同一槽位和锁名。v1 历史操作保留旧回执，v2 日志始于升级之后的编辑。旧入口日志的 `admittedTick` 为空，普通玩家入口需要在画面与物理接纳后提供实际固定步 tick。
- [固定步玩家输入契约](../../src/contracts/services/player-input.ts) 随契约 v1.2 发布，按顺序保留拖动的 dx、dy 对，供 H 装配以及 D2 录制与回放。存档扩展随契约 v1.3 发布。

### 独立 Chrome 诊断

[C-idb-store](../../perf/scenarios/C-idb-store.ts) 在干净候选 `0159a21ca5e624370d35e3027b1f99cc29b2d036` 和固定 SDK 上运行，Chrome 158.0.8127.89、macOS arm64。`npm ci`、`npm run build`、`npm test` 和 `npm run perf -- --only C-idb-store` 通过。源码测试包含 43 项 Node、1 项 Vitest 和模块边界检查。

隔离浏览器用真实 IndexedDB 写入 v1 样本，验证旧世界与请求回执原样保留、并发打开同一槽位被拒绝、重复提交只返回旧回执，以及摘要与期望版本冲突。检查点覆盖同名拒绝、列表读回、缺失名称、恢复时的玩家位置保护和重开后撤销。诊断注入日志键冲突，使事务在写入世界与请求之后中止，读回确认世界、请求、存档头全部回滚，清除冲突后同一请求提交成功。另验证失效 writer 无法提交或查回执、旧入口对 v2 续写及 episode Blob 读回。证据为同一工作树 `test-results/C-idb-store/0159a21/readback.json`。

实测取 30 次门色编辑的持久层提交，从持有 Web Lock 的会话发起写入到收到严格事务确认。p50 0.600 ms、p95 1.100 ms，按最近秩统计。模型、玩家输入、画面或物理接纳待普通入口单独测量。原始样本单位为毫秒。

```json
[0.5,0.5,0.3999999761581421,0.3999999761581421,0.6000000238418579,0.5,0.3999999761581421,0.5,0.5,0.6000000238418579,0.6000000238418579,0.3999999761581421,0.5,0.6000000238418579,0.3999999761581421,0.7999999523162842,1.100000023841858,0.8999999761581421,0.6999999284744263,0.8000000715255737,0.8999999761581421,0.6000000238418579,0.5999999046325684,0.5,0.5,0.6000000238418579,0.5,0.7000000476837158,1.1999999284744263,0.7000000476837158]
```

### 待集成与签收

- H 装配 StoreService 并从普通入口验收编辑、重新加载、检查点恢复和撤销。没有玩家界面时延或真实模型样本。标签页强制终止后的恢复另待验证。
- 房屋快照仍为 v1 数据形状。通用区块、实体、环境、刚体动量独立表及全世界重放需对应的游戏系统提供实际状态。按指定事务 ID 撤销、固定 30 条通用撤销记录和区块编辑性能尚待完成。
- AC-TX-01 至 AC-TX-04、AC-QS-01、AC-FX-01 等待原版与普通玩家入口的配对证据。C 本轮的 Chrome 样本用于存档层诊断。

## I-01 采集契约与 D1-01 小屋配方

- v1.4 发布 [SceneCaptureEncoder](../../src/contracts/services/capture.ts)，由 I 将正式渲染器提供的同次绘制像素和相机转换为 `rgb`、`camera` 注册项。渲染提供者需要标注 SDK 帧与渲染代次，像素缓冲的所有权交给采集方。I 确认沿用 `I-rgb-capture` 的 60 样本和 p95 ≤ 33 ms 预算。
- v1.5 发布 [RecipeRegistry](../../src/contracts/services/content.ts) 和 `D1-recipe-storage` 预算。D1 负责配方库，C 负责世界放置。现有 TypeScript 装配可用 [世界计划器类型](../../world-state.d.mts) 调用 `planWorldCommand(before, {type: 'build', appearance}, context)`。请求只取楼层与门色，沿用限高、占地、玩家安全、房屋 ID 与撤销校验。已有 launcher 兼容入口和 v1 存档格式继续共用同一计划器，未带 `appearance` 仍建一层棕门房。
- TypeScript、`npm run build`、50 项 Node 测试、1 项 Vitest 和模块边界检查通过。[配方放置定向测试](../../world-state.recipe.test.ts) 覆盖格式错误、几何限高、占地冲突、玩家位置保护、独立身份、最小撤销以及旧默认值。
- Chrome 158.0.8127.89 在干净候选 `e902ed3db50d8b96b86c4aec90d5e5fbe52fd5a6` 上通过 [C-idb-store](../../perf/scenarios/C-idb-store.ts)。两层配方房只提交一次，重开仍保留独立 ID、锚点和小写门色，一次撤销恢复此前房屋集合。读回文件为 `test-results/C-idb-store/e902ed3/readback.json`。该场景中的 30 次门色写入 p50 0.500 ms、p95 0.900 ms，按最近秩统计。配方放置的普通玩家入口、模型、真实绘制采集，以及原版对照由各自集成候选另验。

```json
[0.5,0.40000009536743164,0.5,0.5,0.5,0.40000009536743164,0.5,0.40000009536743164,0.3999999761581421,0.5,0.5,0.3999999761581421,0.5,0.5999999046325684,0.6000000238418579,0.6000000238418579,0.6000000238418579,1,0.5,0.5,0.6000000238418579,0.5,0.6000000238418579,0.6000000238418579,0.3999999761581421,0.3999999761581421,0.5,0.6000000238418579,0.8999999761581421,0.5]
```

## D3-01 同回执表面读回预算

`D3-observation.captureMs` 从预热后的观测请求开始计时，直到同一 SDK 回执的 RGB 和 visible-surface 均读回。480×270 隔离场景至少采 8 个有效样本，p95 ≤ 20 ms。参考设备须支持 Standard Deferred、`primitive-index`、至少 7 MRT 和 52 B/sample。设备能力不足时，诊断记录原因，样本不足由门禁判失败。[预算](../../perf/budgets.json) · [D3-01 申请](../contract-requests/D3-01-observation-budget.md)

D3 在固定 SDK 与真实 Chrome 158.0.8127.89、Apple M2 Pro 上测得 8 个样本，p50 10.2 ms、p95 12.5 ms。C 用 D3 的原始样本复核门限，集成候选的 GPU 复验由 H 串行执行。720p30 全通道导出、应用帧时和 AC-QS-06 按各自标准验收。[D3 实测与原始样本](D3.md)

## 长输入轨迹 Blob

`encodePlayerInputEpisode(metadata, log)` 和 `decodePlayerInputEpisode(blob)` 是 [kernel](../../src/kernel/index.ts) 冷路径 API。EWPI v1 记录候选 ID、无符号 32 位 seed、tick rate、首末 tick，以及每 tick 显式编号、7 位按键掩码、暂停和按事件顺序保存的 Float64 dx/dy。旧五个按键位和独立的左右 Shift 均可存入。归档拒绝源日志缺 tick、乱序、重复、丢弃计数非零或格式无效的样本；解码拒绝未知版本、截断、乱序和尾部多余字节。保留现有 [StoreService](../../src/contracts/services/world.ts) 的 `saveEpisode` 与 `loadEpisode`，持久层 schema 沿用 v2。

冻结候选 `60f7cce75eaa46fdee57a151a8c0f9ce259be1f3` 的构建、67 项 Node 测试、1 项 Vitest、模块边界检查均通过。隔离 Chrome 158.0.8127.89 使用 `--disable-gpu`，按 60 Hz 的 tick 范围写入 **36,000 个合成样本**。370,081 字节的 Blob 写入真实 IndexedDB 后，重新加载页面，再由新 kernel 打开数据库并逐项核对全部 tick、按键、暂停及原序指针数据，包括 `-0`。截断数据被拒绝，输入投影 SHA-256 前后一致，为 `e28679f0044c74df13d04aa8bedee1ebbc5e82082ba33d407377dfe2b5487216`。同一 [C-idb-store 场景](../../perf/scenarios/C-idb-store.ts) 的 30 次独立门色提交 p50 0.500 ms、p95 0.600 ms，原始样本和诊断身份见本工作树 `test-results/C-player-input-episode/60f7cce/readback.json`。这份短时诊断覆盖数据层，实际 10 分钟游戏输入、逐 tick 权威世界哈希与在线/离线视频仍需分开验证。

### H 与 D2 接线

1. [D2-03](../contract-requests/D2-03-player-input-episode.md) 通过 `startEpisodeRecording()` 开启独立实录，从下一 tick 开始包含首尾共 36,000 tick。H 在推进函数之外调用，保留返回的区间、候选 ID、seed 和开始前的权威世界快照。`readInputLog()` 继续提供最近 4,096 tick 的常规历史。
2. 含末 tick 的推进成功返回后调用 `finishEpisodeRecording()`。未录满可继续。出现鼠标事件或固定步丢弃、频率偏离 60 Hz、tick 不连续时拒绝发布并释放。取消可显式释放实录。录满后新增 tick 继续进入普通历史，成功的实录日志与候选元数据可用 EWPI 编码和 `saveEpisode` 持久化。
3. D2-03 的 `startReplay()` 单次可接收完整的 36,000 tick 日志，起点仍须与下一 tick 对齐。完整世界重放还需同一权威初态和命令日志中已接纳事务与 tick，包括真实模型产生并提交的事务。世界哈希须另跑两次全程比较，既有 Blob 证据只覆盖输入投影往返。

## 权威世界编辑日志与固定步重放

[日志契约](../../src/contracts/world-edit-episode.ts) · [Kernel API](../../src/kernel/world-edit-episode.ts) · [定向测试](../../src/kernel/world-edit-episode.test.ts)

- `world-edit-episode` v1 保存候选 ID、uint32 seed、逻辑 tick 范围、初态、原 `PlayerInputLog` v1、持久事务及全段 SHA-256。EWPI v1 解码得到的输入可直接复用，按键、暂停和有序指针值保持原样。投影摘要包含世界版本和适配器提供的完整权威状态及 RNG，tick 编号单独对齐。
- 在线在 `store.commit` 持久确认后、下一次异步操作前登记非重复成功结果。登记时的 `moduleRuntime.simTick + 1` 为首个可观察该提交的逻辑 tick。SDK 物理时钟仅用于诊断。保存检查点在持久确认后单列登记并保持版本；恢复、撤销及其他编辑按持久版本逐次增加。失败、澄清及返回旧回执的重复请求没有新持久事务。日志和重放都校验唯一请求、严格记录序号及准确的基础版本。回放依据已持久的 payload，绝不重新调用模型。
- 记录初始逻辑边界和后续变化点的不可变权威投影，结束后用 `hashWorldEditTimeline` 每个观察区间计算一次摘要并展开成逐 tick 行。同一接纳 tick 内保存每笔事务，观察区间使用最后一笔之后的投影。计划 provenance 仅包含产品已具备的实际 Codex 路由及已获许可的原文。
- 离线在每 tick 消耗输入前，按记录顺序应用该 tick 的全部事务并等待完成。随后同步推进输入，核对实际持久版本及投影摘要后才推进下一 tick。开始前核验初态，遇摘要差异报告首个逻辑 tick。
- 当前投影限定于已持久权威状态。在线 `scene.apply` 可在存档确认前暂存画面和碰撞，RAF 仍可能产生暂停输入 tick；这些阶段、失败恢复、物理位姿和绘制像素需等等价时间线接入后验证。要声称完整的持久检查点投影，适配器还需获取录制开始前已存在的所有检查点状态。D1 配方库版本等其他持久化来源须由提供方明确纳入初态或用已解析的持久效果作重放。H 装配、真实游戏事务日志、模型、GPU 和归档导出均需独立证据。
- 严格 TypeScript 和 Node 定向测试 17/17 通过。覆盖同 tick 持久编辑和检查点顺序、旧 EWPI 往返、重复与版本冲突、失序拒绝、事务变化导致首次摘要差异、初态损坏和逐区间展开。付费调用和 GPU 样本均为 0。

## 回放基线的一致存档读回

`BrowserWorldStore.readAuthoritativeReplayBase()` 返回 `{ state, head, checkpoints }`。同一槽位的世界、head、每个检查点的名称及完整存档均来自一条经会话校验的只读 IndexedDB 事务。检查点按名称键排序；异常 slot 索引、未来版本或丢失的 head 引用会阻止返回快照。闭合或失效 writer 拒绝读取。数据库 schema 保持 v2，v1 世界仍走现有迁移，已有事务和检查点接口照常使用。[StoreService](../../src/contracts/services/world.ts)

装配方可用该基线初始化权威世界和录制前已有的检查点集合。返回的 slot 与 writerEpoch 只提供来源标识；重开会分配新的 writerEpoch，世界语义摘要排除它们。立即撤销恢复的历史日志与其他持久库不在这个读回范围内；回放仍应用已持久效果。

严格 TypeScript、91 项 Node、1 项 Vitest 和模块边界检查通过。[C-idb-store](../../perf/scenarios/C-idb-store.ts) 增加 v1 迁移读回、并发入队读写、v2 重开后完整检查点、事务中止和 writer 失效断言。固定候选的实际 CPU Chrome 回执路径为本工作树 `test-results/C-authoritative-replay-base/readback.json`。

## 存档世界日志适配器

`createStoredWorldEpisodeRecorder(metadata, base)` 收取一次已校验的权威存档读回，校验 seed 与初始版本。它在持久确认后接收 `recordCommit` 或 `recordCheckpoint`，保留同逻辑 tick 的完整顺序，忽略存档重复回执和末 tick 之后的确认。保存检查点要求与当时的持久版本完全相符，并复制该版本的世界。区间投影在同 tick 取最后一次持久结果，`finish(playerInput)` 封存后再计算 SHA-256 并返回 Blob。旧有检查点和后续保存的检查点都按稳定名称键序投影。[契约](../../src/contracts/stored-world-episode.ts) · [Kernel API](../../src/kernel/stored-world-episode.ts)

`replayStoredWorldEpisode(blob)` 核验 `{world, checkpoints}`，其中 `world` 包含存档已有的撤销数据。适配器按已持久效果推进，逐 tick 对齐输入并暴露首个权威摘要分歧。当前 head 的检查点指针、logTail、slot 与 writerEpoch 属于此投影之外的存档元数据，立即撤销恢复的事务历史也单独保留。玩家运动、Rapier 位姿、暂存 scene 和绘制像素需要各自的确定性回放和比对。

严格 TypeScript、95 项 Node、1 项 Vitest 和模块边界检查通过。[适配器测试](../../src/kernel/stored-world-episode.test.ts) 覆盖两个旧检查点、同 tick 的两次持久编辑和中间检查点、重复回执、末帧之后确认及首个分歧 tick。在单次 Node CPU 合成运行中，36,000 个输入 tick 加初态展开 36,001 条哈希，归档为 5,342,922 字节，封存 285.6 ms，权威验证 1,708.7 ms。此次没有 GPU 或模型请求。普通入口录制、实际十分钟事务轨迹和完整物理仍等待 H 的合流验收。

## 压缩格点发布内核

`chunk-patch@1` 提供相互隔离的区块发布器。[服务契约](../../src/contracts/services/chunk-patch.ts) · [实现](../../src/world/internal/chunk-patch.ts) · [Node 回归](../../src/world/chunk-patch.test.ts)

- 冷路径从当前索引预备半开整数盒填充。清单必须精确覆盖盒子的区块，单次最多 256 盒、256 块及 1,048,576 次格写入，重叠记入预算。按 patch 顺序后写覆盖，`null` 表示空气。仅改变的区块写入新记录，输出本地脏盒的 RLE 或紧凑整型格数据。
- 固定接纳阶段核对本发行方的一次性句柄、世界版本及触及区块版本，再一次换入私有只读索引。旧快照和未触及区块共享未变的索引路径，返回的副本和差分缓冲不能改写权威格值。区块删后重建使用新的世界版本号。没有净变化的有效 patch 也推进世界版本，原区块版本保留。
- 严格 TypeScript、模块边界和 7 项 Node 定向测试通过。测试覆盖真实 kernel 接纳阶段、负坐标、重叠、两种差分、旧缓冲、超预算与错版本拒绝、回滚保护以及两次重放的逐 tick 世界摘要。实机 Chrome、业务请求去重、完整 CommandBus、浏览器存档、网格和碰撞接纳及区块编辑性能均待宿主接线核验。

### 固定步发布前的候选读回

`inspectPrepared(handle)` 向冷路径返回下一版快照和按键排序的实际变更区块，含删块，排除净零变化区块。`readChunk` 仍返回独立缓冲，可交给渲染或碰撞 Worker。用 `cancel(handle)` 放弃预备后，原版本保持可读，句柄无法继续发布。发布阶段重查世界和区块版本并一次切换。

9 项区块 Node 测试覆盖候选与旧快照并存、克隆和转移缓冲隔离、删块与净零变化、取消、外部和陈旧句柄。需由接纳宿主在实际渲染与碰撞预备后再次核对并发布。本次未跑实机 Chrome。

## W-01 关卡目录契约

[LevelService 与 Levels](../../src/contracts/services/levels.ts) 定义精确关卡版号、不可变清单、以数值版号排序的目录，以及准备所需的服务、材质、规则与面板。准备结果带出生位姿、宿主所见世界版本和可选的格点 patch。精确版号丢失返回可读失败，供宿主保留旧存档。

严格 TypeScript 和 Node 联调使用 W 候选的实有清单和准备函数，核对版号 1、2、10 的顺序、版本缺失、依赖不符、五盒 patch 和空场景。W 负责注册，普通入口、物理出生校验和世界一次性激活由 H 后续接线。

## E2-02 结构规划契约

`ModelResult` 增加结构建议，沿用 `LggPlan` 和 `LggModule`。普通调用沿用命令与澄清，宿主传 `accepts: 'structure-v1'` 才接收结构。宿主在交给 D1 前将锚点相对的格点盒统一平移到世界坐标。

严格定向 TypeScript 和 7 项 Node 测试通过，其中 5 项为 E2 的既有 mock 回归。旧 E2 原文匹配器需将只解析命令与澄清的函数缩窄为 `LegacyModelResult`，或显式处理三分。用只改注解的临时副本核验了兼容修正。全量编译须等 E2 的对应提交，实际结构应用和真实模型由 E2、D1、H 继续接线。

## 草原存档的结构耐久桥接

草原快照只在已有结构时出现 `structureState` v1。每条结构保存创建版本派生的 ID、该时刻的房屋撤销深度及顺序实心整数格盒。完整层受 32 条结构、256 盒、256 区块和 1,048,576 格写入限制，重叠计入。以 `projectPatch(state, baseRevision)` 重建空结构层，后写覆盖；宿主按旧、新区块范围处理删除并预备渲染和碰撞。

正式存储在原事务内核对添加、撤销和旧房屋历史顺序。恢复检查点和撤销恢复保持完整快照；权威基础读回和 episode 校验结构内容。H 正常入口应依次尝试撤销检查点恢复、`planUndo`、旧房屋计划。旧启动器直连 IndexedDB 的入口仍需 H 在启用带结构档前处理，正式结构路径使用 TypeScript 权威存储。浏览器产品接线和真实模型另行验收。

Node 覆盖结构与房屋操作交错撤销、格点源重建、错误版本和汇总上限、结构快照的归档重放与无效字段拒绝。更新 C 的 IndexedDB 场景以覆盖正式存储混合撤销、检查点、撤销恢复和重开。

### 模型结构的放置与区块冷准备

`placeModelStructure` 接收米制锚点、当前玩家碰撞包围盒、宿主材质目录及公开 D1 编译服务。把计划、模块与切口一次平移到世界格后交 D1，再用编译后的实心盒检查玩家重叠。返回计划仍由原存档事务复核版本。已归档的结构层由 `prepareLayer` 冷读，返回真实区块快照、实际变化键以及需要更新的已占用共面邻块。无结构及纯房屋变化可跳过接纳，恢复旧检查点时可以完整清除结构层。

21 项定向 Node 测试和模块边界通过。用 D1 的实际格点编译器复测三段盒组成的开孔，开孔内的玩家包围盒允许放置，实心处的玩家包围盒拒绝放置。普通入口的物理与网格接纳、持久写入和真实模型由 H 验收。

### 同一编译结果驱动施工预览

`lgg-compiler@1` 可在原聚合 patch 上返回 `moduleRanges`。每条记录携带模块 ID、首个操作下标和盒数。D1 在输出实心盒的同一循环提供归属，留给 Worker 原样返回。粗框重叠时以该归属为准，允许插块位于另一模块的空洞中。

`placeModelStructure` 将归属转为冻结且独立的 `preview`，包含米制锚点、相对 0.25 m 格的计划和实心模块盒。D3 通过 `construction-preview-render@1` 接收并逐帧绘制这些盒，存档计划保留同批世界格。旧编译器可以继续只返回 patch。归属存在但缺项、重叠或不在模块范围时，放置失败。

C 严格 TypeScript、模块边界及 23 项定向 Node 测试通过。D1 编译器的临时完整副本加上拟议的归属字段后，经一次编译得到外壳六盒与插块一盒，C 预览和持久计划准确保留这七盒。正式 D1 编译器发出该字段、D3 注册和 H 普通入口整合仍待合流验收。

### 固定步施工伴随原件

[公共施工轨迹](../../src/contracts/construction-presentation.ts) 沿用 I 已实现的伴随文件形状。H 从同次编译的 `preview` 取锚点和模块盒，在准备固定渲染槽时复制呈现进度。I 用原始世界日志字节的 SHA-256 验证来源，并以渲染租约复播。视觉进度从独立伴随原件读取，权威世界摘要继续来自原世界日志。对齐验收需要真实读回回执；缺槽意味着该段对齐仍无证据。

固定 SDK `aca315b7e93a` 的标准输出在 `addLinearLdrExtensions` 中先执行 `addEditorAssistanceStages`，之后才捕获 `linear-ldr` 并编码 `final-display`。这两个域都可含施工辅助画面。`linear-hdr` 是不同色域，要作为干净世界图像需另证同提交回执、颜色映射和相同摄像机。当前施工 RGB 可作独立呈现诊断；它不提供辅助线条和临时网格的深度、ID 或运动真值。

严格类型、模块边界、I 原有 4 项伴随轨迹与回放测试，以及 C 原有 5 项世界归档测试通过。首个正常入口固定槽记录、同提交双域和在线与两遍离线的像素对照仍待实机验收。

### EWPI 相机输入兼容

EWPI v2 保留八字节前缀和身份 JSON。紧随身份头的相机块先写模式，缺省占一字节，角色模式附一字节水平视角，全景模式再附四个小端 Float64（XYZ 和偏航）。每行沿用 v1 的 tick、按键和暂停及鼠标计数，在鼠标 Float64 数据之前增加 F6 标志与有符号滚轮两个字节。已有无相机输入的编码仍走 v1，世界 JSON 和逻辑日志沿用原 schema。

定向测试覆盖从全景模式开始录制、退出后保留视角、同 tick 的 F6 与滚轮、边界滚轮、非法字段拒绝和有符号零。旧 v1 夹具的原始 173 字节摘要逐字节相符。世界 JSON 可保存新字段，相同权威状态仍产生相同逐 tick 摘要。未运行真实浏览器或模型。

- 旧真实档 `b2190b3` 在新验证器下读回 36,000 行无相机输入，36,001 条权威摘要全部匹配。

### D3-05 原生施工采集契约

[施工采集租约](../../src/contracts/services/render.ts) 从 `bindings()` 返回实际可见实体、模块 ID 和原编译盒下标。宿主在同一帧把它们绑定为本局稳定采集 ID，在关卡或施工变化时管理独立租约。施工采集服务只有渲染路径，Rapier 和权威存档不受施工中间状态影响。C 的严格定向 TypeScript 和模块边界通过。D3 的独立真机诊断与 H 的普通入口录制分别由对应工作单签收。

### W-02 关卡会话和版本 0 底图

[关卡会话契约](../../src/contracts/services/levels.ts) 提供可选 `createSession`，保留旧目录供应方。`prairie@1/default` 继续走 `prairie` 槽与原空世界快照。其他关卡槽由宿主冷准备，用 [耐久底图服务](../../src/contracts/services/stored-structures.ts) 验证初始 patch 精确区块清单、关卡身份和出生位姿。

- `prepareLevelInitialState` 只接收空世界和版本 0 patch。底图用可选 `levelBase` 留存精确内容修订、米制出生点及顺序格点盒，支持空气切口。`prepareLayer` 从真实栅格化获得版本 0 区块，加入玩家结构时先用底图，再用玩家结构覆盖。两者共享 256 盒、256 区块和 1,048,576 格写入上限。版本 0 既无提交日志，也无玩家撤销项。
- 当前 IndexedDB v2 单槽事务保存整个快照。显式传入底图时，认领已有槽会核对同一份底图。失配时保留原头，普通更新与检查点都保持底图不变。录制和离线重放校验同一底图下的检查点集合及事务。旧世界默认省略 `levelBase`，不改变摘要。
- 25 项定向 Node 测试和模块边界通过。回归包含负坐标、空气切口、初代区块版本、覆盖与撤销、超预算、候选快照隔离、不同关卡/出生位姿/地形改变摘要、两遍权威重放，以及旧真实档 `b2190b3` 的 36,001 条逐 tick 摘要。 [新增 Node 回归](../../src/world/level-base.test.ts)
- [浏览器存档诊断](../../perf/scenarios/C-idb-store.ts) 已编入 A/B 独立锁、版本 0 无日志、检查点恢复与撤销、底图失配保留头的实机断言，等待 H 在固定候选执行。普通关卡切换、Rapier 出生与八通道采集仍由 H 联合验证。本轮未启动 Chrome 或调用模型，因此没有新增浏览器时延或帧率样本。

### E1-03 结构移动、旋转、删除和撤销

`stored-structures@1` 的 `readPose` 返回持久格点 pivot 及累计朝向。旧结构用完整盒的最小 XYZ 作为编辑基准，只有首个成功位姿编辑才留存该位姿。新的模型建造从同一次编译保存对齐的锚点。`planEdit` 核对世界版本、完整旧结构和稳定 pivot，在保留实心半开盒原顺序及材质的条件下自行复算移动与九十度旋转。存档在原有事务内再次核对变换、回执及逆项。删除保留逆项，撤销按原创建版号排序恢复相同 ID。普通房屋撤销和结构撤销遵循操作顺序，最近一次检查点恢复须优先撤销。 [公开服务](../../src/contracts/services/stored-structures.ts)

快照保留有界逆项，最多 64 笔移动、旋转或删除，及合计 4,096 个逆项盒。超限保持原世界与记录。删除最后一件时，当前玩家结构为空，地形及回放摘要保留。位置冲突、几何被替换、目标消失及容量耗尽返回独立失败。宿主继续负责活体净空、支撑、选择有效期和删除确认，在伴随接纳中刷新网格和碰撞。

39 项定向 Node 检查覆盖原建造锚点、组合编辑、带空洞结构、材质和覆盖顺序、撤销、伪造候选、预算及重放摘要。新增 Chrome IndexedDB 断言覆盖编辑和删除重开、检查点及逆项读取，目前尚待 H 合流执行。本轮未使用 GPU 或模型。`structure-edit-v1` 的真实规划、菜单与普通入口交互需由 E2/H 单独验收，缩放和改名仍无交付证据。 [Node 回归](../../src/world/structure-edit.test.ts) · [浏览器存档诊断](../../perf/scenarios/C-idb-store.ts)

### AI-03 参考图与只读分析

`reference-images@1` 提供当前图片组的可提交状态、独立发送快照和提交标记。`planner@1` 允许宿主明确请求分析或创作，分析请求的回执范围是文本分析或澄清。图片编解码、临时文件交接和写权限分支由 E2/E3/H 核验。严格定向 TypeScript、4 项契约检查及模块边界通过。本轮未调用模型。 [规划契约](../../src/contracts/services/planner.ts) · [图片组契约](../../src/contracts/services/reference-images.ts)

### QS-02 当前世界的只读实体视图

`world-entities@1` 将当前存档中的房屋与玩家结构提供给只读消费者。H 以同一份已确认的储存状态、世界版本及场景观测调用 `world-entity-publisher@1.prepare`，在固定 `admit` 阶段验证场景已就绪后一次发布。失败或陈旧句柄保留旧视图。稳定 `Ref` 独立于名称，视图版号可供 E3 据此判定分页是否失效。W 更换存档槽时使用目标槽作为世界标识，结束旧会话时清除旧视图和候选。 [公开契约](../../src/contracts/services/world-entities.ts)

结构范围来自实际存储的有序格点盒，表示该结构本身的空间范围。房屋位置来自耐久档；部件、房屋精确边界、区域和关系需要宿主提供同一世界版本的真实来源。没有房屋边界的条目仍列出，并记入 `rootsWithUnknownBounds`。施工暂存箱体不进入视图。稳定名称更新已有只读入口，持久改名仍需要单独的编辑事务。

41 项 Node 测试覆盖仓内同代回归，新增测试使用实际固定内核核对接纳前后的可见性、世界切换、陈旧和跨发布器句柄、有效部件与关系、无效位置及名称变化时稳定标识。未启动 Chrome 或 GPU。E3 仍需实现查询、分页与通常玩家入口，H 仍需绑定真实部件和相关区域。当前证据覆盖只读世界源。 [Node 回归](../../src/world/world-entity-view.test.ts)

冻结候选 `bba67dd3a07c02696ca5af3f81f9ad0e652978c8` 的 Node 诊断装载正式 world 模块和固定接纳回调，使用可重建的 12 房屋、8 玩家结构、24 观测部件夹具。20 次预热后采 240 个样本。计时范围是冷准备、每次固定接纳内的指针发布及一次读取，尚无浏览器场景耗时。 [原始样本](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/C/test-results/C-world-entity-view/readback.json)

| 操作 | p50 | p95 |
| --- | ---: | ---: |
| 冷准备 44 行 | 0.060375 ms | 0.301417 ms |
| 固定步发布 | 0.000584 ms | 0.002459 ms |
| 读取同一只读视图 | 0.000083 ms | 0.000333 ms |

H 从已确认的活动存档读取一次 `state`，并在同一版本取得 `observations`。冷路径调用 `publisher.prepare({worldId: slot, sessionEpoch: head.writerEpoch, worldRevision: state.revision, simTick: moduleRuntime.simTick, state, observations})`。固定 `admit` 确认准备状态仍属于要发布的槽和耐久版本后，调用 `publisher.publish(prepared, simTick)`。E3 读取 `reader.read()`，以 `worldId`、`sessionEpoch`、`worldRevision` 和 `viewRevision` 分辨新快照。这里的逻辑 tick 来自模块运行时。

### BL-08 结构显示名

`StoredStructureService.planRename(state, {expectedRevision, structureId, name})` 返回现有耐久计划，由宿主固定接纳并提交一次 `rename-structure`。显示名使用可选字段保存，旧结构保持同样的序列化形状。改名使用原结构 ID 和逆项历史，只改变显示名；撤销可精确恢复原来无名称或已有名称的版本。移动、转向与删除仍保留持久名称。只读视图优先使用存档中的显示名，同一结构的引用保持稳定。 [服务契约](../../src/contracts/services/stored-structures.ts) · [定向回归](../../src/world/structure-edit.test.ts)

43 项定向 Node 测试、严格 TypeScript 和模块边界通过。旧 `b2190b3` 原 JSON 字节 SHA-256 保持 `6884907d50e78eb65edd3495b05f4bfb2526a54db36e11e38d63b8add473046a`，全部 36,001 条权威摘要匹配。新增真实 IndexedDB 诊断覆盖改名及检查点、安全重开、原回执查询与原结构撤销，仍待 H 在合流候选执行；本轮未启动浏览器和模型。 [持久场景](../../perf/scenarios/C-idb-store.ts)

### BL-08 精确格点缩放

`StoredStructureService.planScale` 沿原结构 pivot 接收版本锁定的正比例与同一场景实际玩家胶囊 AABB。以整数量复算每个半开实心盒，任一边界不能落到整数格时拒绝。缩放保留原材料、开口、名称、所处覆盖次序和稳定 ID，一次提交，并以约分比例和原结构保存逆项。缩放后任何实心盒与胶囊 AABB 相交时拒绝，允许贴面或位于开口内。H 继续用 `prepareLayer` 发布候选的真实几何与碰撞。 [缩放契约](../../src/contracts/services/stored-structures.ts) · [格点回归](../../src/world/structure-edit.test.ts)

绝对空间校验覆盖半开格边界、世界坐标范围和既有格写入预算。持久关卡底图保留生成格点。正常场景的旧草原平面顶部为 y=0，具关卡底图时使用 y=-0.75 的基底再叠加实际地形。D2 `player-spawn@1` 的原生扫掠可检查玩家胶囊净空及是否能落脚；检查一般结构的物理支撑仍需要对实际几何单独取证。C 不将某个固定 y 当作所有关卡的支撑面。 [关卡底图与候选](../../src/world/internal/prepare-structure-layer.ts) · [D2 胶囊查询契约](../../src/contracts/services/player-spawn.ts)

45 项相关 Node 测试涵盖非格点、超界、实际占据净空、空洞及贴边、伪造缩放比例、两次缩放和序列化后撤销。定向严格 TypeScript、模块边界和 IndexedDB 浏览器诊断的类型检查通过。已给现有 Chromium 存档诊断加入缩放后重开与精确撤销断言，实机与普通菜单由 H 核验。本轮未开 Chrome 或模型。

### FX-05 环境提交、命名预设与回放

`StoredEnvironmentService.planEdit` 用当前存档版本准备设置变更、单独命名或同时应用并命名。世界存储在原有 IndexedDB 事务中复算候选并校验回执。预览状态由 D3 会话独立管理。H 在固定 `admit` 发布计划，经持久确认后调用 `syncCommitted`。恢复、撤销或重开时使用快照中的 `current`，省略环境字段的旧档使用宿主原始环境。已有命名环境可通过 `previewState` 完整预览，包括清除上一预览独有的可选颜色或强度。 [公开契约](../../src/contracts/services/environment.ts)

存档仍使用原有版本。环境保存到各自世界的可选字段，进入检查点和权威世界摘要。撤销按耐久版本与房屋撤销深度跨环境、结构和房屋排序，检查点恢复优先。无效参数、陈旧版本、重名及历史上限会返回失败，保留上次提交。当前每个世界允许 32 个预设和 64 笔环境编辑。首次环境编辑撤销后恢复旧存档字段形状。 [持久校验](../../src/kernel/stored-environment.ts)

19 项定向 Node 检查通过，包含命名与撤销、房屋和结构交叉顺序、被篡改的快照以及两次环境世界回放。旧 `b2190b3` 存档的原字节 SHA-256 为 `6884907d50e78eb65edd3495b05f4bfb2526a54db36e11e38d63b8add473046a`，重放后 36,001 条权威摘要全部一致。在线固定步没有新增逐帧持久工作。新增 IndexedDB 诊断的重开、检查点、逆项及原地形断言等 H 在真实 Chrome 执行。C 本轮尚无浏览器时延、截图或原版对照判定。 [Node 回归](../../src/world/stored-environment.test.ts) · [浏览器存档诊断](../../perf/scenarios/C-idb-store.ts)

### FX-02 水源和地形列的世界事务

`stored-water@1` 在同一存档版本下保存稳定水源、定域参数和地形列投影，采用原有去重、版本校验与一次 IndexedDB 写入。水场历史记录有界变更，可精确逆恢复上一份来源与地形配置。四类编辑共用按版本排序的撤销，现有检查点恢复保持优先。普通撤销只恢复来源和地形配置，场中的残水由 F 继续求解。`projectDelta` 生成一次固定接纳要用的最小 F 变更，清除覆写时由宿主提供同一真实底图列。 [公开契约](../../src/contracts/services/stored-water.ts)

23 项定向 Node、严格 TypeScript 和架构边界通过。旧 `b2190b3` 的原字节摘要及 36,001 条权威摘要依然全部吻合。新权威 episode 保存水源/地形配置和精确撤销，场的瞬时水量与队列尚未接入单独的保存伴随项。本轮未启动 Chrome 或模型，尚无游戏入口证据。 [持久回归](../../src/world/stored-water.test.ts)

### FX-02 已求解水场的运行快照

`BrowserWorldStore` 可保存已求解的同版本 F 快照，保留水量、首达 tick 和真实活跃前沿。新世界提交后仍保存上一快照作为陈旧读回，等待调用方完成对应固定步并保存新快照。检查点或需要逆恢复的事务会拒绝使用陈旧快照。恢复和撤销恢复通过原 IndexedDB 事务将快照与新世界版本一并发布。运行数组不进入编辑权威摘要，也不会增加旧档字段；采集的 `.water.json` 是可与权威日志原子归档的独立候选伴随项。 [运行快照校验](../../src/kernel/stored-water.ts) · [世界存储 API](../../src/contracts/services/world.ts)

Chrome `158.0.8127.108` 的无 GPU 隔离诊断使用 C `1960b5c7d5d8e796da873324083d8063d793ecf0` 和 F `8a0e63890bf8d97a93ce78ef0f9f26423e565c84`。真实 IndexedDB 与 Web Locks 验证了版本 0–4 的建源、采集同版本检查点、删除水源、实际关闭重开、恢复和撤销恢复。删除后复开的真实固定场保有 160 单位残水。前后完整快照、7 条权威摘要和候选绑定的独立运行伴随项均通过校验。4 笔单次 IndexedDB 提交各耗 2.7、3.2、1.8 和 3.0 ms，样本量只用于诊断，正式性能门槛由 H 核验。另有 24 项定向 Node、严格 TypeScript 和架构边界通过。尚未从普通入口验收。 [浏览器原件](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/C/test-results/C-water-companion/1960b5c/readback.json)

### BL-10 材质的耐久事务与完整读回

`stored-surface@1` 用已解析的真实选中对象和精确目录版本验证 D1 的提交提案。每一批最多 16,384 条覆写，账本保留最多 64 次编辑和合计 32,768 条覆写。原事务锁定版本、检查同一槽和回执，完整保存线性 RGB、粗糙度、金属度、自发光、法线强度及湿度。存档缺省没有材质字段，覆写和检查点进入权威世界摘要。世界会话、选择令牌及原生网格句柄留在运行时。 [服务契约](../../src/contracts/services/stored-surface.ts)

`project` 按真实场景当前绑定提供有效材质。整对象覆写影响其部件，较新的部件覆写优先，同一笔编辑中部件优先。改名、移动或旋转保持稳定引用；删除对象或失去实际部件绑定时，其历史覆写不参与观察，撤销恢复同一引用后重新生效。材质、结构、天气、水场和房屋按同一顺序撤销，最新检查点恢复优先。 [统一撤销及投影](../../src/kernel/stored-surface.ts)

C `c40f8744fabfebe115f173470bb337535d8162a3` 和 D1 `26454d409da6a8b5e840a0ea8931d80cb02c3cc8` 在 Chrome `158.0.8127.108` 的禁 GPU 隔离测试中通过真实 IndexedDB 和 Web Locks。实际 D1 预览提案写入黄铜整对象及磨砂玻璃部件，关闭重开、请求去重、跨槽拒绝、检查点恢复、撤销恢复及普通撤销均通过。两次权威重放复核全部 8 条摘要，首次材质编辑撤销后恢复旧字段形状。7 笔诊断提交量得 0.9–8.7 ms，仅覆盖此小样。29 项定向 Node、严格 TypeScript、模块边界和旧 `b2190b3` 原字节摘要与 36,001 条重放摘要也通过。普通玩家菜单、实际部件材质槽、动态刚体密度和原版对照仍待合流验收。[浏览器原件](../../acceptance/infrastructure/c40f874/stored-surface/readback.json)

### FX-03、FX-04 火源、雨风与检查点恢复

`stored-fire-weather@1` 用独占版本一次写入火源和天气。停雨保留风，重复停雨返回 `NO_CHANGE`。显式替换同 ID 的火源会更新代际，触发求解器重置源龄，地表重新采样则沿用源龄。撤销和结构、环境、水场、材质、房屋共用已提交顺序，最新检查点恢复优先。旧档无火场字段，撤销首笔火场编辑可恢复该形状。31 项定向 Node、全仓 TypeScript 和模块边界通过。旧 `b2190b3` 的原字节摘要及 36,001 条权威重放摘要一致。[持久事务和读回](../../src/kernel/stored-fire-weather.ts)

Chrome `158.0.8127.108` 隔离测试基于 `23226ea`，用真实 IndexedDB 和 Web Locks 验证版本 0 至 5 的原子编辑、锁排他、请求去重、旧档重开、拒绝缺失或陈旧快照、优先撤销检查点恢复。检查点恢复和撤销恢复精确保留两份运行快照，火源龄分别为 20、3，水场本地 tick 分别为 40、54。8 次存储操作样本的 p50 为 1.1 ms，p95 为 2.0 ms。诊断关闭 GPU，运行快照来自固定夹具。普通玩家的真实求解和呈现由合流候选独立签收。[原始存档读回](../../acceptance/infrastructure/23226ea/fire-weather-store/readback.json)

### RL-01 成功传送的规划来源

传送伴随可为同号的真实成功请求保留用户原话、Codex 路由和原始回复。编解码保留 Unicode、前后空白与换行；仍按原候选、世界会话、源文件 SHA-256 和固定 tick 验证本次传送。18 项定向 Node、严格 TypeScript 和模块边界通过。既有两份无规划字段的伴随重编码与原字节完全相同。本轮使用规划协议夹具，未调用模型。普通入口及 WebDataset 规划来源接入由 H、I 验收。[传送伴随契约](../../src/contracts/player-teleport-episode.ts)
