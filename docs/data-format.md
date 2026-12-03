# 视频采集归档 v1

`tools/batch/webdataset.ts` 的 `writeEpisodeWebDataset` 从渲染器交付的帧流写一个 episode。归档输入由采集模块内部的 `episode.ts` 定义，候选、帧、相机、通道及 tick 哈希采用 C 单公开契约。输出父目录须已存在，每个调用使用自己的新目标路径。

## 运行时通道

`src/capture/index.ts` 导出采集模块的 `ModuleDef`。通道提供者在安装时调用 `ctx.extend(CaptureChannels, channel, source)`，调用方通过 `CaptureService` 查询通道列表和请求指定帧。服务对照请求的候选、episode、帧号、tick、世界版本及尺寸验核返回元数据。提供者缺失或该帧暂不可读时返回 `null`，空字节或元数据不一致时失败。

新的运行时通道可以通过独立提供者登记。下文归档 v1 仍按 §7 规定验核七个图像通道和相机记录。

### 正式绘制的 RGB 与相机

场景采集模块声明依赖 `SceneCaptureEncoder`，安装时用 `ctx.use(SceneCaptureEncoder).pair(source)` 取得 `rgb`、`camera` 两个提供者，再登记到 `CaptureChannels`。采集方用同一 `FrameMetadata` 请求两个通道，等待两者完成后推进到下一帧。60 Hz 模拟生成 30 fps 片段时，每帧间隔两个模拟 tick。

宿主装配可使用 [ForgeaX 场景采集适配器](../src/capture/forgeax-source.ts)。宿主提供 renderer、world、显式选定的相机、render source 和画布，在同步 `prepare(frame)` 中确认实际模拟 tick 和世界版本，并准备该次相机。适配器调用 SDK `requestObservation(['final-display'])` 后提交一次 `draw`，按该 draw 的 ready receipt 读回显示像素，确认设备代际、图代际、帧号和尺寸，以及相机与同 receipt 的实际视图、投影相符。跨模块服务只接收适配器返回的 `SceneCaptureSource`。独立场景示例见 [I-rgb-capture](../perf/scenarios/I-rgb-capture.ts)。

同一请求共享一次提交及像素编码，整个流程最多两帧未完成。新帧在准确 tick 提交，可与上一帧的 GPU 回读重叠。每帧持有自己的 SDK receipt 与独立的 sRGB BGRA/RGBA 缓冲区。即使后提交的 GPU 读回先返回，编码器也按提交顺序验核并转移缓冲区到 Worker，移除行填充并产生不透明 RGB PNG。相机 JSONL 的 `renderer` 字段保存 SDK 帧号和设备、图代际。队列满、错 tick、跳帧、回读失败、相机或字节不合格时停止该段。源应把失败记录为负样本，并在上一段的请求结算后用新 episode ID 开始下一段。

宿主短程诊断可使用 [RGB 和相机采样会话](../src/capture/rgb-camera-session.ts)。准备完成后，从首个严格晚于 `startTick` 的偶数 tick 开始，每两 tick 请求一次。`advance` 返回 `true` 表示该次绘制已交给采集通道。会话按帧 ID 收集结果，全部通过才发布。漏 tick、未完成队列满或通道失败时，`result` 拒绝且释放部分样本。宿主可在事务开始或离开场景时调用 `cancel`。一次最多 60 帧、32 MiB 合计通道数据。

## 写入与验收

1. 提交候选、平台类、场景参数、种子、试玩或程序化来源、命令类别和结果。完整记录可以保留澄清、拒绝和失败标签。规划记录含请求 ID、实际 Codex 模型与路由、提示和原始输出。清单按 D-29 标记 `internal-evaluation-only`，法务状态是 `pending`。
2. 提供初始快照、已编码的逐 tick 输入、位姿备用流、命令、回执和两份独立生成的逐 tick 世界哈希。用 C 的重放系统生成重放哈希。快照和输入的序列化由采集适配器负责。打包器默认比对从 tick 0 连续至末帧的哈希。采用 C 单绝对时间窗时，提交 `replay.hashWindow`，下节定义其范围。
3. 逐帧提交七个图像通道和相机。帧 ID 从 0 连续，tick 为 `firstTick + floor(frameId × tickRateHz / fps)`，世界版本单调不回退。各通道和相机共用候选、episode、帧、tick、世界版本和分辨率。默认产品规格为 1280×720@30，打包器也接受 1920×1080@30 的离线档。
4. RGB、法线、整数 ID 使用非交错 RGB/RGBA 8 位或 16 位 PNG。深度使用非交错 16 位灰度 PNG，线性取值范围由同帧相机的 near/far 提供。运动矢量使用单部件 scanline EXR，`X`、`Y` 是原分辨率的两个半精度通道，data/display window 均从像素原点开始。相机每帧保存像素内参及列优先的 camera-to-world 矩阵。PNG 和 EXR 都检查格式头和尺寸，PNG 检查数据及终止块。
5. 写入逐帧的 `frame.json`，保留候选、tick、版本和八通道 SHA-256。相同编码设置下，把同一帧两侧读回的记录交给 `assertMatchingFrameDigests`，字节不同时会指明帧号和通道。压缩器或元数据差异也会导致字节摘要不同。几何重投影、像素对齐、UI 污染和 ID 覆盖仍需在真实渲染适配器验收。
6. 默认每 32 帧换一个分片，生产者可用异步迭代器保持逐帧背压。所有帧核验、归档和索引写完后才发布目标目录。漏帧、缺通道、回读异常或哈希分叉时调用失败，暂存目录会清理。

### 指定固定步的离线原件流

Node 宿主通过 [`writeRawEpisodeWebDataset`](../tools/batch/raw-episode-webdataset.ts) 提交 episode、`idMap`、真实重放证据及 `AsyncIterable<RawEpisodeFrame>`。生产者在每次拉取时推进到下一指定 tick、提交一次绘制，等待完整原件后交付。模拟时钟为 60 Hz，首帧及相邻双步间隔由 episode 定义。预热在首帧前完成。正式流中的渲染回执必须是同一设备上连续的 SDK 帧，以保留运动历史。归档校验后立即编码并写入分片，逐帧记录四个附件回执、五个原件摘要和覆盖像素数。输出不会保留中间原件 TAR 或媒体目录。运动矢量采用无损 ZIP。`encodeRawEpisodeFrames` 也可单独使用来检查和编码原件流。

`replay.hashWindow` 支持 C 的 `{ firstInputTick, endTick, scope: 'authoritative-world' }`。两组哈希都从 `firstInputTick - 1` 的初始快照开始，连续、完全相同地覆盖每个绝对模拟 tick，直到声明的 `endTick`。初始 tick 必须早于首个采样 tick，末 tick 必须覆盖最终采样 tick。清单保存 `replayVerification` 的作用域、初始 tick、首输入 tick 及末 tick。该作用域覆盖权威世界读写与快照，`physics` 与 `onlineOfflinePixels` 仍标记为 `unverified`。D-29 内部试用限制适用于这类档案。

正式重渲 CLI 可附带同一旅程的 `--player-state PLAYER.ewps --player-proof READBACK.json`，也可加 `--verify-only` 做 CPU 预检。原始 world JSON、EWPS 及两次实机离线轨迹的 SHA-256 必须相符，候选、固定 SDK、含初始边界的绝对 tick、逐 tick 行数及末态也须吻合。首片保存 EWPS 在 `replay.poses.bin`、实机报告原件在 `replay.poses-evidence.json`。`replayVerification.playerKinematics` 单独记录玩家运动验证方法、tick 范围与摘要。短渲染试验的 `renderScope` 仍为 `pilot`，同一源旅程的玩家运动证明可覆盖完整输入窗口。`physics` 和 `onlineOfflinePixels` 继续标为 `unverified`，D-29 内部试用限制继续适用。

带 `structureState` 的旅程使用候选内的结构场景宿主和同一原生接纳流程。初始快照在预热前恢复。每笔提交按日志顺序在其 `admittedTick` 的玩家输入之前完成；同 tick 多次替换依次接纳，清空以该提交的实际快照为准。首片 `id-map.json` 冻结初始场景与所有持久结构快照的稳定区块字典，未出现或已被遮挡的预枚举区块也可以在字典中。结构实例以区块为单位，逐帧活动绑定必须来自同一字典。

结构编译所需的实际 SDK 辅助准备帧记录回执、设备与图代际、事务 ID、持久版本和绝对 tick。初始准备记录出现在场景清单，采样间准备记录出现在对应 `frame.json` 的 `provenance.structurePreparationFrames`。它们必须逐号解释采样帧间的回执，漏记、重复、错事务或切换设备使归档失败。辅助准备不占媒体帧序，仍每两个模拟 tick 采一帧。结束边界如有未采样的结构准备，CLI 结果保留其回执。现有无结构旅程继续要求相邻采样的连续 SDK 回执。

包含显式水场状态的世界媒体任务在离线预检中拒绝。检查覆盖实际初始世界和每笔实际提交，含同 tick 创建又撤回的水场。未用于这次游玩的已有湿检查点仍可保留。C 的权威世界重放可独立核验这类记录，正式媒体归档须另有可恢复的水场模拟与同帧渲染证据。预检同时适用于 `--verify-only` 的媒体入口。

### 瞬态施工伴随原件

`node tools/batch/verify-construction-replay.ts WORLD TRACE` 在 CPU 上重放同一次持久世界日志并读取可选施工伴随原件。伴随原件绑定实际世界文件摘要、候选、60 Hz 和绝对时间窗。连续活动槽记录实际呈现阶段及模块进度，编译盒和锚点只记一次。成功项必须对应同请求的持久结构事务，世界占用盒也逐项匹配。取消或失败项必须没有该请求的持久事务。`createConstructionPresentationReplay` 可用这些记录驱动既有 D3 视觉租约，在消失或消费异常时清理。正式 WebDataset 的世界日志和现有命令继续独立使用。

正式离线命令 `replay-world-to-webdataset.ts` 可加 `--construction-trace FILE`，CPU 预检同时核对该伴随原件。浏览器使用冻结候选的 `openPrairieConstructionCapture(runtime, scene)`，在同一场景中生成原生施工几何。已录实心盒先以隐藏状态预热。30 fps 采样时按实际进度同步几何，在持久事务接纳前移除已结束的临时几何。每个临时构建实例按请求摘要命名，部件按模块摘要和原始盒序号命名，语义为 `structure/construction`。归档首片保留 `replay.construction.json` 原字节与清单中的摘要。RGB、几何通道和相机来自同一次包含原生施工的绘制，额外的施工辅助合成属于可选媒体。未传该参数的归档沿用现有行为。

验证命令可附 `--evidence ONLINE OFFLINE_FIRST OFFLINE_SECOND`，以比对同源同平台 720p30 中各自同一回执的干净八通道和独立施工合成 RGB。八通道统一使用相同编码的媒体摘要。相机摘要覆盖已规范化的实际校准与位姿，帧标识和 SDK 回执另核。报告记录真实出现的施工阶段。取消前后同一世界版本且相机摘要相同时校验清屏后的 RGB，未满足条件的记录注明缺少可比较样本。当前工具可校验记录，实际游戏采集生产者及 SDK 干净 RGB 与施工合成的双域连接见 [I-02 契约请求](contract-requests/I-02-construction-presentation-trace.md)。

### 深度和运动矢量的离线编码

[离线通道编码器](../tools/batch/channel-encoders.ts) 接收已完成回执核验的原始读回，保留原始尺寸、像素顺序和左上原点。归档时仍须将通道关联到提供数据的实际帧及相机。

- `encodeDepthPng` 接收紧密逐行排列的 f32le 视轴米制深度和同帧相机的 `nearMeters`、`farMeters`。16 位灰度 PNG 的码值 `0` 表示无命中。有效码 `1…65535` 线性映射同帧 `[near, far]`，编码为 `1 + round(65534 × (z − near) / (far − near))`，解码为 `near + (code − 1) × (far − near) / 65534`。有限有效值的标量量化误差上限为半个量化步。编码器接受 f32 端点舍入，拒绝超出区间、负值或非数等坏数据。
- `encodeTemporalMotionExr` 接收固定 SDK 的 TemporalV1 RGBA16F 小端读回及其行步长。以屏幕左上为原点，`X = (currentU − previousU) × width` 向右为正，`Y = (currentV − previousV) × height` 向下为正，单位是像素。扫描线 EXR 使用两个完整分辨率的 half 通道 `X`、`Y`，有效位移舍入到最近的 half，正好一半时取偶。有效静止写为 `0, 0`。背景（B<0）及有表面但运动无效（A≥2）均写为双 quiet NaN（half 字 `0x7e00`），需要区分时结合该帧的深度通道。非法 TemporalV1 数值及超出可表示范围的有效位移使编码失败。
- motion EXR 默认无压缩。离线编码可以显式传 `{ compression: 'zip' }` 使用标准 OpenEXR ZIP。每组最多 16 行，压缩后更大时保存该组未压缩字节。量化后的 half 数值及无效标记保持逐位相同。

### 可见面几何法线和整数 ID 的离线编码

两种编码器接收 `visible-surface` 的同一 WebGPU 观测里的 RGBA32uint 原始像素及 `records`，保留原始尺寸、行顺序和左上像素原点。用固定 SDK 的 `resolveVisibleSurface` 验核每个有覆盖像素的行和 draw 内三角索引。背景的行地址为 0，且覆盖位清零。行地址与覆盖位矛盾或对应记录、三角无效时终止编码。

- `encodeVisibleSurfaceNormalPng` 将像素第三个 uint32 中的两个 12 位八面体分量解为世界坐标的几何单位法线。非交错 RGB16 PNG 的每个有效分量写成 `round((n + 1) × 65535 / 2)`，读回为 `2 × sample / 65535 − 1`。`R = G = B = 0` 为背景。单位法线不会得到该码，材质和光照不参与此几何通道。
- `encodeVisibleSurfaceIdPngs` 校验宿主绑定的归档帧标识、模拟 tick、世界版本，以及 SDK 绘制、设备、图和读回标识与原件对应。宿主从该帧世界身份快照为解析后的实例及部件返回稳定的实例、部件和语义 ID。三者各自须是 `1…4294967295` 的整数，并登记在 `id-map.json` 中各自的字典。有覆盖像素缺失任一绑定、登记或有效数值时拒绝输出。三个通道的背景 ID 为 `0`。
- ID 文件使用非交错 RGB16，无 alpha。`R` 保存 uint32 高 16 位，`G` 保存低 16 位，`B` 恒为 `0`。按原始 16 位通道样本还原 `id = R × 65536 + G`，两字都为零时为背景。数值解码须以原始 PNG 样本为准，图像查看器的颜色转换和位深转换不属于解码。

### 普通入口全通道短片

宿主调用 [浏览器原件归档](../src/capture/raw-episode.ts) 的 `openBrowserRawEpisode`。`startTick` 可以在专用 Worker 成功打开 OPFS 写句柄后读取。首个样本在 `startTick` 后的第一个偶数模拟 tick，此后每两 tick 提交一次。H 的固定步 `record` 调用 `advance(simTick, worldRevision)`。文件只在 Worker 确认全部写入、flush 和 close 后交给下载。下载消费完成后，宿主调用 `dispose` 删除临时文件。

`sample(frame)` 在指定 tick 同步提交正式场景绘制，随后返回同 SDK 回执的 sRGB RGB(A)、设备深度 R32F、TemporalV1、可见面 RGBA32uint 与其记录、相机和业务身份快照。通道通过回执编号、设备、图、分辨率和 readback identity 校验。`describeStableSurfaceBindings` 按类别和固定业务名称生成 uint32 ID，同类别不同名碰撞或重复 draw 绑定使快照编译失败。提供 draw 列表的实体必须列全覆盖 draw，适用于当前非实例化资产。录制冻结世界版本和 `id-map`。

TAR 依次写 `episode.json`、`id-map.json`、每帧 `frames/<id>/frame.json` 及四种二进制附件和 `records.bin`。同时最多两帧 GPU 回读，整条管线最多四帧未写完。完整大缓冲移交给 OPFS Worker，遗漏固定 tick、超过容量、编辑或宿主取消均使片段失败，文件句柄释放后删除部分文件。每段上限为 60 帧。此路径适合采集有界短片。

显式传 `liveBurst: true` 允许 1280×720 短片最多八帧待写，且录制总帧数不得超过八帧。GPU 回读上限仍为两帧。开始时按附件、记录和元数据上界预留容量，TAR 总上限 256 MiB，含元数据、成员头和补齐。每帧记录最多 512 KiB、元数据最多 256 KiB、四附件上限为 720p 对应像素格式的实际布局。适配器只接受完整独立的原件缓冲，便于移交 Worker。进度中的 `buffered` 标记每帧实际入队，`bufferedBytes` 是尚未落盘的 TAR 成员字节，`archiveBytes` 含已入队成员、描述及终止块。

下载后执行 `node tools/batch/encode-raw-episode.ts INPUT.tar OUTPUT_DIRECTORY [--motion-zip]`。工具逐帧读原件，用同帧逆 Z 相机把设备深度转成米制，并核对深度、可见面和 TemporalV1 的前景覆盖完全一致。输出目录含 `manifest.json`、`id-map.json` 和每帧八个输出及回执摘要。完整片段核验通过后才发布目录。清单保留 `replayVerification: pending`。生成正式 WebDataset 时仍使用原有打包器提交初始快照、实录输入、计划记录及独立重放哈希。

## 目录与文件名

- `index.json` 保存分片路径及帧范围，附候选、数据来源、指令类别、结果和场景参数。
- `shard-000000.tar` 等包含同键通道。帧键形如 `<episodeId>-00000000`，同帧通道名带 `.rgb.png`、`.depth.png`、`.normal.png`、`.instanceId.png`、`.partId.png`、`.semanticId.png`、`.motionVector.exr`、`.camera.jsonl` 和 `.frame.json`。
- 首片内 `<episodeId>-meta` 样本包含 `manifest.json`、`id-map.json` 和 `replay.*` 条目。帧加载器按键区分元数据样本与帧样本。清单的 `source: synthetic-fixture` 专用于测试输入。

### 浏览器同源实时 WebDataset 接口

B 的本地启动器仅在 `http://127.0.0.1:<port>` 监听。可信启动配置提供目标目录、候选、episode、首个偶数采样 tick、帧数和稳定 ID 字典，由 Node 调用 `createLiveWebDatasetSink({ origin, destination, episode, idMap })`。B 可将该模块纳入现有 Node `serve.mjs` 的构建，先调用 `sink.handle(req, res)`，返回 `false` 时交还既有路由。服务器代码保留在 Node 侧。H 通过本次启动的同源引导配置给游戏页面传 `sink.sessionPath` 及对应采样计划，避免把会话地址写成静态常量。浏览器只收到临时路径和采样身份。目标文件系统路径和重放证明均由可信 Node 持有。服务要求已分配的随机路径、精确 `Origin` 和 `Host` 及连接的两端都在回环。 [Node 接口](../tools/batch/live-webdataset-sink.ts)

H 用独占采集绘制的能力调用 `openLiveWebDatasetCapture({ sessionPath, candidateId, episodeId, firstTick, frameCount, sample, onProgress })`。路径通过现有分割构建预编译为 `/src/capture/live-webdataset-capture.js`。首采样 tick 要在启动握手完成后尚未到达。H 从固定步 `record` 调用 `advance(tick, worldRevision)`，返回 `true` 时该 tick 的 `sample` 已接管正常绘制。相机和四附件必须对应同一原生绘制回执，每两 tick 采一帧，设备稳定，回执连续。宿主在丢步、切换失效场景、失焦或退出时调用浏览器 `cancel` 及 Node `abort`。同一次绘制需提供稳定的可见面身份绑定。 [浏览器接口](../src/capture/live-webdataset-capture.ts)

每帧按 720p30 校验。浏览器最多同时等候 2 个 GPU 回读、4 帧的暂存确认；每帧按附件布局和原件尺寸校验，单一上传另有按 720p 布局计算的字节上限。Node 同时只接受一帧上传，确认前做完整八通道核验、编码并写入暂存分片；丢步、背压、附件损坏、能力缺失、非法顺序和超时会中止并清理。浏览器和 Node 的 `framesWritten` 表示帧已暂存。H 须先独立绑定并核验同一次录制的实际初始状态、输入、候选与绝对 tick 重放，再在可信 Node 调 `finish(replay)`。这一步需要完整权威世界哈希窗口。全部通过后才在首片加证明并原子发布。Node 退出前调用 `abort(reason)` 并等待 `result` 完成其清理。D-29 内部试用和未核验的全物理、在线对离线逐像素标记继续适用。

### 已成功传送的伴随原件

冻结游戏录制含原生传送时，原权威世界 JSON 和 EWPS 文件需要与同次录制的 `.teleport.json` 一起保存。只记录已成功接纳的传送。事件携带绝对 tick、当时的持久版本、稳定目标、原生中心和实际脚底位置、四元数与接地状态。

`node tools/batch/replay-player-teleport-proof.ts STAGE WORLD EWPS TRACE OUT WORLD_ID SESSION_EPOCH` 读取原录制的槽和写入会话，运行两次真实 Rapier，核对每个 tick 和整份 EWPS 摘要。生产 `replay-world-to-webdataset.ts` 接受 `--teleport-trace TRACE`，同时必需同次录制的 `--player-state` 和上述 `--player-proof`。届时首片保存原字节 `replay.teleport.json`，校验照旧保留 D-29 内部试用状态。确认持久世界版本后，在固定的 `admit` 阶段应用原生落点并验证脚底位置。传送证明有轨迹标记却未传源轨迹，或绝对 tick、原生位姿、候选、槽和写入会话不符，都会拒绝发布。

### 既存材质的离线采样

若冻结候选在主游戏启用了原生材质场景，离线使用同一个材质宿主和独立表面槽。存档中的持久覆写会在预热前恢复。没有表面模块的旧候选可以继续处理无材质覆写的旧日志。对有中段材质变化的记录，采集需要同一设备的真实准备回执，缺失时拒绝发布。

中段材质变更由冻结场景的原生准备接口确认。发生持久事务时，先应用该版本的材质槽，然后等待同设备准备绘制就绪，再采下一目标 tick。每条 `materialPreparationFrames` 含原生 renderer frame、device、graph、presentation 以及事务请求 ID、版本和绝对 tick。RGB 等八通道仍只来自目标采样绘制。准备绘制和同期结构准备按原生帧号合并核验，漏帧、重复、陈旧事务和未结束于 ready 的材料准备都会拒绝发布。旧档无需添加该字段。

成功的传送可以保存同号的 Codex 规划来源。CLI 先验证传送伴随的候选身份、原始世界和 EWPS 摘要、固定 tick 及真实姿态，再合并来源。按原请求号区分重复文本，同 tick 的持久世界事务先列，复用持久事务请求号会拒绝发布。同一传送只写入演员伴随和规划原件。清单的传送行保存来源、请求号、绝对 tick、实际路由及原文和回执 UTF-8 摘要。首片的 `replay.planner.jsonl` 保留可按摘要复核的完整原文和回执。没有规划来源的旧传送继续读取此前的伴随文件与空规划列表。

水层或火雨状态在实际初态、或由任一持久提交应用时，生产 CLI、离线浏览器宿主和玩家姿态证明会拒绝媒体路径，直至对应求解器伴随经过集成验证。未应用的带场检查点仍可随旧档重放。
