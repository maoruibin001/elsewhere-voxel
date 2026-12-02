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
2. 提供初始快照、已编码的逐 tick 输入、位姿备用流、命令、回执和两份独立生成的逐 tick 世界哈希。用 C 的 `replayInputLog` 生成重放哈希。快照和输入的序列化由采集适配器负责。打包器比对哈希从 tick 0 开始连续且覆盖末帧。
3. 逐帧提交七个图像通道和相机。帧 ID 从 0 连续，tick 为 `firstTick + floor(frameId × tickRateHz / fps)`，世界版本单调不回退。各通道和相机共用候选、episode、帧、tick、世界版本和分辨率。默认产品规格为 1280×720@30，打包器也接受 1920×1080@30 的离线档。
4. RGB、法线、整数 ID 使用非交错 RGB/RGBA 8 位或 16 位 PNG。深度使用非交错 16 位灰度 PNG，线性取值范围由同帧相机的 near/far 提供。运动矢量使用单部件 scanline EXR，`X`、`Y` 是原分辨率的两个半精度通道，data/display window 均从像素原点开始。相机每帧保存像素内参及列优先的 camera-to-world 矩阵。PNG 和 EXR 都检查格式头和尺寸，PNG 检查数据及终止块。
5. 写入逐帧的 `frame.json`，保留候选、tick、版本和八通道 SHA-256。相同编码设置下，把同一帧两侧读回的记录交给 `assertMatchingFrameDigests`，字节不同时会指明帧号和通道。压缩器或元数据差异也会导致字节摘要不同。几何重投影、像素对齐、UI 污染和 ID 覆盖仍需在真实渲染适配器验收。
6. 默认每 32 帧换一个分片，生产者可用异步迭代器保持逐帧背压。所有帧核验、归档和索引写完后才发布目标目录。漏帧、缺通道、回读异常或哈希分叉时调用失败，暂存目录会清理。

### 深度和运动矢量的离线编码

[离线通道编码器](../tools/batch/channel-encoders.ts) 接收已完成回执核验的原始读回，保留原始尺寸、像素顺序和左上原点。归档时仍须将通道关联到提供数据的实际帧及相机。

- `encodeDepthPng` 接收紧密逐行排列的 f32le 视轴米制深度和同帧相机的 `nearMeters`、`farMeters`。16 位灰度 PNG 的码值 `0` 表示无命中。有效码 `1…65535` 线性映射同帧 `[near, far]`，编码为 `1 + round(65534 × (z − near) / (far − near))`，解码为 `near + (code − 1) × (far − near) / 65534`。有限有效值的标量量化误差上限为半个量化步。编码器接受 f32 端点舍入，拒绝超出区间、负值或非数等坏数据。
- `encodeTemporalMotionExr` 接收固定 SDK 的 TemporalV1 RGBA16F 小端读回及其行步长。以屏幕左上为原点，`X = (currentU − previousU) × width` 向右为正，`Y = (currentV − previousV) × height` 向下为正，单位是像素。扫描线 EXR 使用两个完整分辨率的 half 通道 `X`、`Y`，有效位移舍入到最近的 half，正好一半时取偶。有效静止写为 `0, 0`。背景（B<0）及有表面但运动无效（A≥2）均写为双 quiet NaN（half 字 `0x7e00`），需要区分时结合该帧的深度通道。非法 TemporalV1 数值及超出可表示范围的有效位移使编码失败。

### 可见面几何法线和整数 ID 的离线编码

两种编码器接收 `visible-surface` 的同一 WebGPU 观测里的 RGBA32uint 原始像素及 `records`，保留原始尺寸、行顺序和左上像素原点。用固定 SDK 的 `resolveVisibleSurface` 验核每个有覆盖像素的行和 draw 内三角索引。背景的行地址为 0，且覆盖位清零。行地址与覆盖位矛盾或对应记录、三角无效时终止编码。

- `encodeVisibleSurfaceNormalPng` 将像素第三个 uint32 中的两个 12 位八面体分量解为世界坐标的几何单位法线。非交错 RGB16 PNG 的每个有效分量写成 `round((n + 1) × 65535 / 2)`，读回为 `2 × sample / 65535 − 1`。`R = G = B = 0` 为背景。单位法线不会得到该码，材质和光照不参与此几何通道。
- `encodeVisibleSurfaceIdPngs` 校验宿主绑定的归档帧标识、模拟 tick、世界版本，以及 SDK 绘制、设备、图和读回标识与原件对应。宿主从该帧世界身份快照为解析后的实例及部件返回稳定的实例、部件和语义 ID。三者各自须是 `1…4294967295` 的整数，并登记在 `id-map.json` 中各自的字典。有覆盖像素缺失任一绑定、登记或有效数值时拒绝输出。三个通道的背景 ID 为 `0`。
- ID 文件使用非交错 RGB16，无 alpha。`R` 保存 uint32 高 16 位，`G` 保存低 16 位，`B` 恒为 `0`。按原始 16 位通道样本还原 `id = R × 65536 + G`，两字都为零时为背景。数值解码须以原始 PNG 样本为准，图像查看器的颜色转换和位深转换不属于解码。

## 目录与文件名

- `index.json` 保存分片路径及帧范围，附候选、数据来源、指令类别、结果和场景参数。
- `shard-000000.tar` 等包含同键通道。帧键形如 `<episodeId>-00000000`，同帧通道名带 `.rgb.png`、`.depth.png`、`.normal.png`、`.instanceId.png`、`.partId.png`、`.semanticId.png`、`.motionVector.exr`、`.camera.jsonl` 和 `.frame.json`。
- 首片内 `<episodeId>-meta` 样本包含 `manifest.json`、`id-map.json` 和 `replay.*` 条目。帧加载器按键区分元数据样本与帧样本。清单的 `source: synthetic-fixture` 专用于测试输入。
