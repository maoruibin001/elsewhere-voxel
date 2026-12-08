# 契约变更记录

## v1.87 · 2026-12-08

- `services/world.ts` 的 `StoredStructure.id` 增量兼容复合批同版本多实体后缀格式 `` `structure-${number}-${number}` ``（例如 `structure-42-2`），支撑单次 `world-batch` 事务中同时生成多个独立物理实体（如静态球场 + 可踢足球）并保持严格单调排序与一键原子撤销；既有 `` `structure-${number}` `` 存档与单次操作 100% 向后兼容。

## v1.86 · 2026-12-07

- 统一实体组件变更与可组合多原语批协议（v2.0 架构重构）：
  - `services/world.ts` 的 `StoredStructureMutation` 增量支持 `'patch'`，`BrowserWorldStore` 增量支持可选 `planUndoWorldBatch?` 以一键原子撤销 `'world-batch'` 复合事务；
  - `services/stored-structures.ts` 增量导出 `StoredStructurePatchRequest` / `StoredStructurePatchDestination` / `StoredStructurePatchRecolor` 及 `StoredStructureService.planPatch?`，统一支持对任意实体（含飞行器）组合修改位置、旋转、缩放、贴地降落（`snapToGround`）、升空高度（`altitudeMeters`）、物理模式（`static` / `pushable` / `flying`）、自主运动、染色与改名；
  - `services/planner.ts` 扩展 `ModelSceneObjectSummary`（可选 `ref`、`mobility`、`motion`、`altitudeMeters`），并在 `ModelResult` 增量新增可组合 5 原语批结果 `ModelWorldBatchResult`（`spawn` / `patch` / `delete` / `water` / `environment`），全部旧动作与旧存档保持 100% 向后兼容（详见 `docs/contract-requests/WO6-01-unified-entity-patch-and-batch.md`）。

## v1.85 · 2026-12-07

- 扩展既有结构编辑能力与多轮对话上下文：`services/planner.ts` 的 `ModelStructureEdit` 与 `services/stored-structures.ts` 的 `StructureEditRequest` / `StoredStructureEditCandidate` 增量支持 `motion` 操作（`static` / `walk` / `trot` / `orbit` / `figure8`），`services/world.ts` 的 `StoredStructureMutation` 增量支持 `'motion'`（沿原结构身份可撤销）；`ModelSceneContext` 增量补充可选 `recentDialogue?: readonly ModelDialogueTurn[]`，使模型能理解“让小马动起来”“新建一个”等多轮追问上下文（详见 `docs/contract-requests/WO5-04-motion-edit-and-dialogue-context.md`）。

## v1.84 · 2026-12-07

- `services/stored-structures.ts` 的 `ModelStructurePlacementContext` 增量补充可选 `indoorBoundsMeters?: Aabb`；`services/planner.ts` 的 `ModelSceneContext` 增量补充可选 `indoorContext?: ModelIndoorContext`。当玩家身处小屋或建筑室内时，障碍检测改为基于真实墙体而非整栋建筑的实心外包围盒，并优先将室内家具摆放在房间内部玩家面前（详见 `docs/contract-requests/WO5-03-indoor-room-placement.md`）。

## v1.83 · 2026-12-07

- `command.ts` 的 `LggPlan` 增量补充可选 `placement?: { forwardMeters: number; rightMeters: number }`，允许模型按玩家朝向、空间描述与场景已有结构自主估算摆放位置（不再强制写死 6.5 m）；`services/planner.ts` 增量补充脱敏玩家相对空间上下文 `ModelSceneContext`（`existingStructures`），所有旧结构与夹具保持完全向后兼容（详见 `docs/contract-requests/WO5-02-model-estimated-placement.md`）。

## v1.82 · 2026-12-07

- 调整 `services/stored-structures.ts` 中 `aircraftAltitudeMeters`（`6.5 → 3.8`）与 `aircraftOrbitRadiusMeters`（`5.5 → 3.2`），使玩家在默认第三人称镜头下即可直接看到低空盘旋的飞机（仍高于草原最高树冠 `3.16 m` 与玩家身高 `1.8 m`），详见 `docs/contract-requests/WO5-01-aircraft-low-sky-visibility.md`。

## v1.81 · 2026-12-06

- `services/world.ts` 的 `OpenWorldOptions` 增量补充可选 Web Locks 可中止排队字段 `signal`、`onLockWaiting`、`lockWaitNoticeMs` 与 `lockWaitTimeoutMs`，支撑双标签排他锁排队等待与超时/取消退出；所有既有字段与调用保持向后兼容（详见 `docs/contract-requests/WO4-01-world-store-lock-queue.md`）。

## v1.80 · 2026-12-06

- 新增 `autonomous-motion@1`（`src/contracts/autonomous-motion.ts`）与飞机模板几何契约（`src/contracts/aircraft.ts`），支持受约束地面四足步态（`ground-gait`）与低空飞行（`low-flight`）的固定步推进、跨刷新同槽快照绑定与静态负例零激活。
- `command.ts`、`services/world.ts` 与 `services/stored-structures.ts` 增量补充可选 `mobility`（`static` / `pushable` / `flying`）、`massKg`、`motionIntent`、`DynamicPropsArchive`、`saveSettledDynamicProps` / `loadSettledDynamicProps`、检查点动态姿态结转以及飞机空域与放置障碍/地形采样上下文；所有既有字段与旧存档保持向后兼容（详见 `docs/contract-requests/WO3-01-autonomous-motion-and-dynamic-props.md`）。

## v1.79 · 2026-12-06

- `construction-presentation` 升级支持 `schemaVersion: 2`（完整兼容读取旧 `schemaVersion: 1` 档案）：单一 `requestId` 下的 `ConstructionPresentationRun` 新增不可变 `segments[]`（`tentative` / `early-coarse` / `authoritative`）与每行 `segmentIndex`，保留重绑前的早粗框锚点、包围盒与模块名册，支持跨重绑改变锚点、模块数量、ID 与顺序且单调继承 `skipped`，同时维持同一 `requestId` 唯一提交与 `checkCommittedGeometry` 对最终权威段的严格校验。

## v1.78 · 2026-12-04

- `presenter@1` 补充 `ReceiptBannerService`（`receipt-banner@1`），支持普通玩家入口展示暗色回执阶段、模型路由、世界版本与时延。
- `capture@1` 补充 `LiveEightChannelCaptureService`（`live-eight-channel-capture@1`），把 720p30 八通道实时采集、逐帧哈希索引与 `internal-evaluation-only / pending-D29` WebDataset 导出接入普通玩家录制入口。

## v1.77 · 2026-12-03

- 合入 `E2-11`（`planner@1` 火源与罗盘风向/降雨提议授权及 `claude-stream-json` 路由类型）与 `I-04`（`fire-weather-episode.ts` 稀疏火雨回放伴随、检查点/撤销边界源龄快照与原生表面绑定名册）。
- 冻结全量缺口补齐阶段服务契约：`terrain-generator@1` / `turn-context@1`（FX-01、QS-01）、`structured-lgg-compiler@1` / `full-recipe-catalog@1` / `asset-library@1`（BL-03、BL-05、BL-07）、`physics@1`（PH-02..04、QS-05）、`view-selection@1`（QS-03）、`entity-change-stream@1`（QS-04）、`behavior@1`（PL-03、PH-05、BE-01..05、BL-11、RL-02..04）、`dynamics@1`（DY-01..05）、`arena@1`（CA-01..06）、`robocraft@1`（RC-01..12）与 `web-sandbox@1`（WB-01..16）。

## v1.76 · 2026-12-03

- 传送伴随允许为实际接纳的请求附加同号玩家原话、Codex 路由和完整模型原文，沿内部数据政策保留。已有无规划来源的伴随字节继续兼容，重放仍使用固定步原生位姿。

## v1.75 · 2026-12-03

- 发布 `fire-weather-render@1`。D3 从同拍 F 完成态与确定性焦点同步原生地表火和风雨，返回附带实际实体的稳定采集身份，以便和随后提交的场景帧配对。

## v1.74 · 2026-12-03

- 存档可保存已求解的火场源龄。含天气或火源的检查点要求提交方提供当前版的运行快照。恢复及撤销恢复返回匹配目标世界的水场、火场快照，权威世界逐 tick 哈希独立于这两份运行态。

## v1.73 · 2026-12-03

- 冻结 `stored-fire-weather@1` 和可选的权威气象字段。用版本锁定同一笔火源和天气修改，保留源替换代际与可撤销的前态。派生地表和运行源龄由独立快照处理。

## v1.72 · 2026-12-03

- `chunk-surface@1` 可接收同版体素归属标签和需独立编辑的真实目标，返回实际可见绘制的部件及原生槽索引。每个槽保留原生唯一身份和底材 ID，多个独立槽可共享底材。省略归属选项保留旧调用。

## v1.71 · 2026-12-03

- 发布 `fire-weather@1`。火源与合并后的天气在固定接纳准备投影，下一次固定模拟读取同拍真实水面。运行快照保存已求解的源龄，由宿主以同版火源、天气、地形和水场重开。

## v1.70 · 2026-12-03

- `planner@1` 可读取玩家原话的材质授权，并协商最多八条有序的临时表面和预设配对。空配对只允许澄清。提议必须逐条复述配对，原话参数、真实目标、预设版本和提议转提交的确认均由宿主保留。

## v1.69 · 2026-12-03

- 添加传送回放伴随文件。仅记录固定接纳中已成功的原生传送，绑定确切世界文件、玩家姿态轨迹、候选和场景会话。既有 EWPI 和 EWPS 编码保持兼容。

## v1.68 · 2026-12-03

- 发布 `surface-render@1`。当前会话将耐久材质和临时预览映射到宿主绑定的真实独立材质槽，拒绝陈旧或无效批次。

## v1.67 · 2026-12-03

- 发布 `stored-surface@1`。材质覆写在稳定对象和部件引用上保存完整线性外观及精确预设版本，通过原有世界事务撤销、归档和恢复。

## v1.66 · 2026-12-03

- `planner@1` 可从玩家本人的指令读取传送授权，并以当次临时引用接收传送提议。零个或多个候选须澄清，实际落点及无支承授权由宿主确定。

## v1.65 · 2026-12-03

- 发布 `material-registry@1` 和 `surface-presets@1`。按确切版本读取命名预设，使用宿主授权选择生成可取消的表面预览，提交前复核会话、世界版本与选择。

## v1.64 · 2026-12-03

- 发布 `player-teleport@1`。宿主解析本轮授权对象的世界落脚点，固定接纳核对场景身份、原生胶囊净空和支承，并返回实际落点。失败保持原位置和速度。传送端口读取胶囊中心到脚底的距离，浸水端口读取胶囊总高。

## v1.63 · 2026-12-03

- `player-input@1` 可读取当前物理胶囊脚底和上一完成步的水场。运动端口可接收只影响水平移动的倍率，原有单参数调用和玩家输入日志格式继续兼容。

## v1.62 · 2026-12-03

- `planner@1` 可按请求协商水源提议。模型可提议在发令位置布水，也可用宿主临时引用提议编辑现有水源。宿主结合实际场区、位置和权限完成验证与事务接纳。

## v1.61 · 2026-12-03

- 发布 `water-authoring@1`。从真实玩家位置确定有限水场和本地水源落点，已有来源编辑需要宿主解析的稳定 ID，地形输入来自真实变更投影。

## v1.60 · 2026-12-03

- 发布 `water-surface-render@1`。原生区域水面只消费已完成水场的脏列，暴露可与同一帧配对的稳定实例、部件和语义标识。

## v1.59 · 2026-12-03

- 发布 `help@1`。只读帮助与案例包含审查状态和资料版本，搜索可区分未知主题与当前未安装工具。

## v1.58 · 2026-12-03

- 世界存储可以附带同版本已求解水场，检查点恢复可携带对应耐久确认的运行快照。水场采集伴随项独立于权威编辑 episode 摘要。

## v1.57 · 2026-12-03

- 发布 `stored-water@1`。水源和有界地形列随原有世界事务、统一撤销顺序及权威重放保存。水深和活跃传播队列属于独立模拟快照。

## v1.56 · 2026-12-03

- `planner@1` 可读取当前可选模型并传入明确的模型 ID。省略 ID 使用 owner 配置的现有默认项，原状态方法与实际路由回执保持兼容。

## v1.55 · 2026-12-03

- 发布 `water-world@1`。稳定水源、地形脏列、浸水与本地恢复快照走独立会话，保留 `field@1`。耐久世界接纳后在下一固定模拟步应用变更。移除水源会停止注水，已经流出的水仍由场管理。

## v1.54 · 2026-12-03

- `environment-render@1` 可预览一份完整已存设置，省略的可选字段恢复默认值。环境与命名预设进入既有世界、检查点及回放快照。

## v1.53 · 2026-12-03

- 发布 FX-05 的 `environment-render@1` 与 `stored-environment@1`。环境渲染提供独立可取消的预览及版本锁定读回，宿主仍沿世界事务发布正式环境。快照允许附加光照、雾颜色和命名预设，旧存档省略环境状态。

## v1.52 · 2026-12-03

- `planner@1` 可显式协商开放或纯只读语义查询。模型查询提议只表达名称、角色、区域、来源、排序和数量。宿主用当前权威视图及提交时的玩家位置执行查询，继续管理选择和事务权限。

## v1.51 · 2026-12-03

- 发布 `entity-query@1`。语义筛选、距离或稳定 ID 排序、翻页与选择基于同一权威实体视图。游标和结果绑定存档世界、会话及视图版号。结构化读取不授予编辑权限。

## v1.50 · 2026-12-03

- 发布 `scene-review@1`。宿主提供正在显示的已提交场景、原生视线检测及真实渲染帧 PNG。视线回执显式区分遮挡、可见和查询失败。固定截图以实际相机和提交标记核对版本，同投影的原件才能进入 A/B 评审。

## v1.49 · 2026-12-03

- `reference-images@1` 增加可选 `switchSlot(slot)`。宿主在切换耐久存档槽时选择对应的内存图片组，先前已交给请求的图片快照继续属于该请求。

## v1.48 · 2026-12-03

- `structure-menu@1` 支持可选 `scalePreflight`。宿主提供后显示缩放控件，按同一结构和世界版本预检精确比例。通过预检才请求确认，已确认动作沿原宿主事务执行。

## v1.47 · 2026-12-03

- 发布 `companion@1` 的宿主适配契约。同源伙伴页可读取活动快照并提交带存档槽、写入会话和世界版本的文字请求。重连以原请求 ID 查询回执。游戏宿主继续持有世界写权限。

## v1.46 · 2026-12-03

- `stored-structures@1.planScale` 接纳有界的精确均匀格点缩放。冷计划沿原有 pivot 计算压缩盒，非格点边界返回 `UNREPRESENTABLE_SCALE`，已提交的比例以约分后的整数对进入撤销历史。固定接纳、世界版本校验、实际网格和碰撞由宿主沿现有事务衔接。

## v1.45 · 2026-12-03

- `reference-images@1` 增加可选的 `modeFor(input)`，从用户主动提交的文字确定参考图分析或创作模式。宿主在能力缺省或文字未明确授权创作时采用 `analyze`。

## v1.44 · 2026-12-03

- 发布 `structure-menu@1`。菜单在发起确认时复制槽、会话、世界版本及结构 ID。选择或菜单生命周期变化会取消当前确认。宿主在应用已确认请求前重新校验身份和版本，菜单只处理输入、确认结果和反馈。

## v1.43 · 2026-12-03

- `StoredStructure` 新增可选显示名。`stored-structures@1.planRename` 将成功改名作为一次版本锁定的耐久事务，沿原结构身份和撤销顺序保存逆项。只读实体视图优先显示已保存的名称。未改名的旧存档继续保留原字段与原摘要。

## v1.42 · 2026-12-03

- 发布 QS-02 的 `world-entities@1` 与宿主发布接口。视图绑定当前槽、会话、耐久版本及固定步，按稳定根实体与实际场景部件提供位置、区域和关系。未知的房屋范围或语义留空。先冷准备，固定接纳只切换准备好的视图。读取端用独立视图版号识别语义来源变化。

## v1.41 · 2026-12-03

- 发布 AI-03。`planner@1` 支持显式的参考图分析或创作输入，分析结果使用 `image-analysis` 并只带文本，分析模式仅可返回分析或澄清。`reference-images@1` 提供准备状态、发送时的图片组快照和提交标记，保留不带参考图的现有调用。

## v1.40 · 2026-12-03

- 发布 E1 的 `structure-edit@1`。宿主传入当前版本和可信目标，位姿编辑可附绝对位置或同帧锁定的视角相对锚点。E1 用权威结构的 pivot 准备现有存档计划，歧义带候选。删除确认、活动选择有效期和固定接纳由宿主管理。

## v1.39 · 2026-12-03

- 发布 E1-03 的结构编辑类型。`structure-edit-v1` 显式协商移动、九十度旋转和删除提议，沿用原澄清回执。模型只能使用宿主为当前请求准备的临时引用。权威存档候选用精确的旧结构、世界版本和整数格 pivot，现有 `stored-structures@1` 增加可选 `readPose` 与 `planEdit`。快照准备兼容可选 pose 和逆项，旧快照仍保持原形状。

## v1.38 · 2026-12-03

- 发布 D2-07。`player-camera@1` 增加可选 `resetForScene()`，供 W-02 宿主在关卡切换成功的固定 `admit` 阶段恢复角色跟随视角和全景默认缩放，清除旧场景待消费输入。正在进行的固定步、暂停状态和已记录输入继续保留。启用切换须使用提供复位能力的相机服务。

## v1.37 · 2026-12-03

- `stored-structures@1` 增加 `prepareLevelInitialState`。带关卡的存档可保存 `levelBase` v1，包括内容身份、米制出生位姿和有序的压缩格点盒。地形与玩家结构共享区块预算。世界和第一批区块从版本 0 开始，地形参与摘要并穿过撤销、检查点及重放。旧世界快照和已有 IndexedDB schema 保持兼容。

## v1.36 · 2026-12-03

- 发布 W-02 关卡会话、独立存档槽及固定 `admit` 阶段切换回执。`level@1` 增加可选 `createSession`，保留已有目录服务。草原默认槽继续用原 `prairie` 键，其他槽使用精确关卡及修订身份。宿主先准备场景和耐久头，W 仅在回调成功后更新活动目标。

## v1.35 · 2026-12-03

- 发布 D3-05 的 `construction-capture-geometry@1`。采集准备可同步原生施工盒并读取实际可见实体的模块和原始盒下标。宿主随后建立该帧的稳定应用 ID，施工几何维持独立渲染租约。

## v1.34 · 2026-12-03

- EWPI 新增可向后读取的 v2 线格式。含相机数据时，在身份头之后保存可选相机初态，每行保存独立的 F6 标志和有符号滚轮。无相机数据时继续产生原 EWPI v1 字节。逻辑玩家输入与世界 JSON 仍为原 schema，世界摘要保持为权威投影。

## v1.33 · 2026-12-03

- 发布 I-02 施工呈现伴随日志的公共类型。使用候选、权威日志原件 SHA-256 和绝对 60 Hz 采样槽绑定同一旅程。编译盒、阶段和进度仅供视觉复播；已提交结果通过请求 ID、接纳 tick 和世界版本引用原日志。持久世界 JSON、输入和逐 tick 哈希形状保持兼容。

## v1.32 · 2026-12-03

- 发布 D2-06 的 `player-camera@1` 只读接口。玩家输入可携带不占按钮位的 F6 与滚轮采样，并保存录制起点的相机模式与水平视角。旧输入结构及不提供滚轮的旧服务仍可使用。
- 上述字段的归档与重放启用需配合 EWPI v2 编解码。逻辑玩家输入 schema 继续为 v1。

## v1.31 · 2026-12-03

- 发布 D2-05 的 `player-spawn@1`。宿主以恢复并同步后的原生固体提供只读胶囊查询，保留安全固定点或在确定性邻域找有净空和支撑的中心。探针区分静止重叠、首批扫掠命中和截断；无安全中心或查询失效时返回原因，宿主保留恢复后的世界。

## v1.30 · 2026-12-03

- 发布 E2-03。`planner@1` 的 `ModelPlanOptions` 支持可选 `signal` 取消该调用的读取，`accepts` 可单独传入。取消沿用失败回执并携带原请求 ID 与 `MODEL_PLAN_CANCELLED`，世界接纳继续由现有事务管理。

## v1.29 · 2026-12-03

- `stored-structures@1` 的放置计划可返回冻结的 `preview`，包含规范化米制锚点、锚点相对计划及按声明顺序排列的模块实心盒。缺少归属时保留原存档计划，有归属时必须覆盖全部且互不重叠的盒。

## v1.28 · 2026-12-03

- `lgg-compiler@1` 的成功结果可附带 `moduleRanges`，以模块 ID、首个操作下标及操作数量声明同一次编译中每个实心盒的归属。聚合 `WorldPatch` 保留原形状。

## v1.27 · 2026-12-03

- 发布 D3-04 的 `construction-preview-render@1`。宿主把施工句柄、同源锚点和编译后的模块实心盒传给预览。D3 逐帧同步粗框和施工进度，取消、替换和退出通过预览句柄释放资源。

## v1.26 · 2026-12-03

- 发布 E1-02 的 `presenter@1`。以 60 Hz 的 `growth` 阶段推进粗框和模块进度，支持依赖顺序、同时施工、就绪后跳过及取消。宿主在 `admit` 阶段取得一次性许可后走现有世界接纳，采证使用句柄的实时视图。
- 登记 `E1-construction-growth` CPU 门禁。粗框排程 200 个样本，p95 ≤ 2 ms。固定步增长 3,600 个样本，p95 ≤ 0.2 ms。

## v1.25 · 2026-12-03

- `stored-structures@1` 增加 `placeModelStructure(state, result, anchor, context)`。将相对锚点的 0.25 m 整数格一次转为世界格，用宿主的材质目录和 D1 编译器编译，核对实心格与玩家碰撞包围盒后生成版本锁定的存档计划。
- 新增 `prepareLayer(state, before?)`，从权威或待接纳存档快照冷准备同版本的独立区块快照，返回实际改变键及影响的占用共面邻块。启动时可枚举全层，旧档或纯房屋更新可跳过接纳，清空会返回同版本的空快照。

## v1.24 · 2026-12-03

- 发布 `chunk-surface-admission@1`。宿主提供同一固定 SDK 场景及正常物理同步，D3 准备和成对接纳区块网格、碰撞或删除。宿主在固定 `admit` 阶段入队，按原生回执核认就绪，存档成功后清理旧资源。
- 回执区分 SDK 固定步和运行时逻辑 tick。拒绝时报告旧状态保留或需从权威世界重建。可见实体可交给采集的稳定绑定，渲染帧另行观察。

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
