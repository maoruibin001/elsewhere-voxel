# 契约变更记录

## v1.23 · 2026-12-03

- 发布 D3 的 `chunk-surface@1`。在固定步外由同一候选快照有序预备区块网格和局部半开碰撞盒，每批最多 1,792 个不同区块键。缺块也返回可用于卸载的结果。宿主统一接纳网格和碰撞。

## v1.22 · 2026-12-03

- 正式草原快照增加可选 `structureState` v1。按创建顺序保存稳定结构 ID、房屋撤销深度和经过编译的实心格点盒。普通旧档及最后一个结构撤销后的快照省略该字段。IndexedDB 仍为 v2。
- `stored-structures@1` 提供版本锁定的添加、与房屋历史交错的撤销和可重建的完整结构层 patch。总量限制为 32 条结构、256 盒、256 区块和 1,048,576 次格写入。正式存储、检查点和权威回放校验结构记录。

## v1.21 · 2026-12-03

- `planner@1` 的 `ModelResult` 增加平级 `{ kind: 'structure', plan: LggPlan, modules: readonly LggModule[] }`。原命令和澄清类型可用 `LegacyModelResult` 表达。从旧二分解析扩大到三分时，协议守卫与消费者须显式匹配结构分支。
- 接入方显式传 `{ accepts: 'structure-v1' }` 才允许结构回执，旧双参调用沿用命令与澄清。宿主将构建锚点相对的 0.25 m 整数格一次转换为世界格，再由内容编译器复核几何、版本和材质，最后走世界事务。

## v1.20 · 2026-12-03

- 发布 W-01 的 `level@1` 和 `levels@1`。关卡注册及存档身份使用精确 `id@revision`，目录按 ID 和数值版号排序。准备先核对版本化服务、材质、规则和面板，再返回绑定世界版本的压缩初始 patch 或空结果。出生位置采用米制，填充盒沿用半开整数格。关卡激活交由后续世界事务。

## v1.19 · 2026-12-03

- `chunk-patch@1` 增加 `inspectPrepared(handle)` 和 `cancel(handle)`。冷路径可在原发布器预读下一版快照及实际变更键，为绘制和碰撞预备。已删除区块列入变更键，净零变化区块省略。取消使句柄失效，当前世界版本不变。

## v1.18 · 2026-12-03

- 发布 F-01 的 `field@1` 与 `field-kinds@1`。宿主在首次 `sim` 前为单个有界水场提供格点、地形版本和高度单位。场按连续逻辑 tick 推进，采样复用输出对象，窗口外与干格可区分，会计读回保留水量守恒和边工作数量。
- 水场的地形种子由宿主显式提供。世界发布后的地形与水量编辑接纳、顺序、持久化和撤销需另行约定。

## v1.17 · 2026-12-03

- 发布 J-01 的 `rules@1` 和 `rule-kinds@1`。会话首步前配置规则，固定步按触发 tick 与规则 ID 顺序供接纳方复用对象取出请求；读回包含规则状态、待接纳请求和丢弃计数。
- 规则触发是待接纳请求。宿主按所属世界、会话、规则 ID 和触发 tick 确定请求身份，只有通过当前权限和动作绑定检查才提交现有 `CommandBus`。

## v1.16 · 2026-12-03

- 新增 `chunk-patch@1`。冷路径验证 `WorldPatch` 的世界版本、区块版本、精确区块清单与 `fillBox`，预备区块索引和差分。固定步发布只核对一次性句柄及版本，再切换已预备的快照。实际修改的区块取新世界版本；没有净变化的区块保留旧版本。区块差分的调色板解释该差分自身的格值。

## v1.15 · 2026-12-03

- 发布 E1-01 的 `router@1` 和 `parser-rules@1`。本地入口统一做一次 NFKC 与现有空白、标点处理，按注册表键顺序取首个匹配的 `ModelCommand`，无匹配返回 `null`。入口仍负责玩家所选路由、反馈和世界事务接纳。

## v1.14 · 2026-12-03

- `planner@1` 为已完成且通过路由校验的成功回执增加可选 `ModelPlanSuccess.rawOutput`。同一次回执的 `requestId` 和 `route` 标识来源。原文按观测保留格式与 Unicode，超出协议限制或不具备内部留存条件时省略。旧回执、失败返回和现有提议类型保持兼容。

## v1.13 · 2026-12-03

- `store@1` 新增 `saveEpisodeParts(slot, parts)`。归档部件经预校验后在 v2 的 `episodes` 表以一条事务全部写入。冲突键返回 `EPISODE_PART_EXISTS` 并回滚整组。成功的部件由既有 `loadEpisode(slot, id)` 逐条读取，原单文件 `saveEpisode` 保留覆写行为。

## v1.12 · 2026-12-03

- 发布 D1-02 的 `lgg-compiler@1`。`description.kind = 'grid-box-v1'` 显式选择 XYZ 世界整数格和半开包围盒，格长 0.25 m。现有 `LggPlan`、`LggModule` 和米制调用保留原义。未知描述返回 `INVALID_INPUT`。
- 宿主提供采样时的世界版本和允许的材质。编译结果使用 `WorldPatch` 与 `fillBox`，切口保留原世界，命中区块按 32³ 网格精确计算，`dependencies.worldRevision` 保留观察版本。编译不提交世界编辑。

## v1.11 · 2026-12-03

- `player-input@1` 发布 D2-04 的玩家状态轨迹契约。提供者可追加 `createStateTrace` 和 `compareStateTraces`，消费方在录制前核对两项能力。EWPS v1 按逻辑 tick 保存玩家位置、四元数、垂直速度、模拟视角和 grounded，支持初态与 36,000 次固定步，浮点比较区分正负零。轨迹独立于原 EWPI 输入档和持久世界日志。

## v1.10 · 2026-12-03

- 新增存档世界的录制和验证适配器。它将现有权威初态、持久编辑和检查点保存统一为 `world-edit-episode` v1 的 `{world, checkpoints}` 投影。既有存档和 EWPI 版本保持不变。

## v1.9 · 2026-12-03

- `store@1` 增加 `readAuthoritativeReplayBase()`。绑定同一写入会话的只读事务返回世界、head 与此槽全部检查点快照。slot 和 writerEpoch 用于识别源会话，世界语义哈希排除它们。数据库继续采用现有 schema v2。

## v1.8 · 2026-12-03

- 增加 `world-edit-episode` v1 日志，由候选、种子、初始权威快照、原 `PlayerInputLog` v1、顺序持久事务和逐 tick 权威投影摘要组成。可以读取 EWPI v1 后组合新日志，旧 EWPI 编码和持久存档格式保留。
- 事务接纳使用逻辑时钟。普通编辑增加 revision，保存检查点维持 revision，两者均校验准确的基础版本与唯一请求。模型路由及已许可保留的原文可随持久事务记录。

## v1.7 · 2026-12-03

- `player-input@1` 追加 D2-03 的 `startEpisodeRecording`、`finishEpisodeRecording` 和 `cancelEpisodeRecording`。一次从下一 tick 开始，按 60 Hz 实录包含首尾的 36,000 tick。成功推进完末帧后方可取出，末帧追帧丢弃也会使实录失败。旧按键位、日志 schema v1 和 4,096 tick 的常规历史继续适用。

## v1.6 · 2026-12-03

- `player-input@1` 登记 D2-02 慢行输入。第 0–4 位仍依次对应 W、A、S、D、Space。第 5 位（32）记录 `ShiftLeft`，第 6 位（64）记录 `ShiftRight`，任一按住即慢行。日志仍为 schema v1，旧轨迹的两个新增位均为 0。含 Shift 的轨迹需要更新后的回放读取器。

## 2026-12-03 · D3-01 性能预算

- `D3-observation.captureMs` 记录预热后的 480×270 同回执 RGB 与 visible-surface 读回，至少 8 个样本，p95 ≤ 20 ms。采用固定 SDK 的 Standard Deferred 参考设备，要求 `primitive-index`、至少 7 MRT 和 52 B/sample。共享采集接口版本仍为 v1.5。

## v1.5 · 2026-12-02

- 新增 `recipe-registry@1`（D1-01）。小屋配方以名称和不可变版本引用，数据仅含楼层、门色及复制来源。配方写入用当前版本作前置条件。

## v1.4 · 2026-12-02

- 新增 `scene-capture-encoder@1`（I-01）。正式渲染器提供同一次已就绪绘制的像素、相机及提交代次，I 把成对通道登记源交给装配方。原有 `capture@1` 与 `capture-channels@1` 接口保持兼容。

## v1.3 · 2026-12-02

- `store@1` 增加现有草原编辑器的浏览器存档会话、事务回执及检查点接口。IndexedDB 结构升级为 v2，原世界快照仍采用原有 schema v1。恢复和立即撤销恢复会产生普通递增的世界版本。

## v1.2 · 2026-12-02

- 新增 `player-input@1`。根页将输入交给固定步输入服务，按 tick 保存按键位、顺序拖动量及暂停状态。日志显式标记容量丢弃。

## v1.1 · 2026-12-02

- 新增 `planner@1` 服务。状态、实际模型路由、结构化提议和澄清回包沿用 E2 线路字段。提议在游戏侧接受事务校验，规划服务不执行写入。

## v1 草案 · 2026-12-02

- 增加模块、版本化服务 token、注册表、阶段事件、固定步及渲染帧接口，详见 [Kernel v1 迁移通告](../../docs/contract-requests/C-01-kernel-v1.md)。
- `IntentMap`、`OpMap` 和 `EventMap` 开放声明合并。增加盒填充、游程与紧凑区块数据。新 `ChunkDiff` 使用区块局部脏盒和压缩数据。
- 发布 World、CommandBus、Store、Capture 服务及 CaptureChannels 注册表草案。类型发布不代表服务端接线完成。
- `TickHash` 已进入 contracts。命令与 episode 已存 `schemaVersion` 不变。

## v0 · 2026-12-02

发布通用基础设施草案。公开入口为 `src/contracts/index.ts`，供工具链、装配和采集代码使用。应用契约版本与命令封包的 `schemaVersion: 1` 独立。

- `AppContext` 提供引擎、日志、同步固定步注册与注销。初始状态在 tick 0，首个回调跑 tick 1。
- 世界／事务协议包括稳定 ID、坐标、体素占据、材质与部件语义、命令封包、版本前置条件、补丁和回执。构造和撤销等意图由运行时编译成实际写入操作。
- 采集元数据把通道、相机、分辨率、tick、帧号与候选版本绑定。
- 采用右手系、米制、Y-up。体素缓冲以 x、y、z 的顺序索引，x 变化最快，0 表示空格。区块键与坐标仍需运行时校验。
