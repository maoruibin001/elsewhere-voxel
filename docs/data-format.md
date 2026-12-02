# 视频采集归档 v1

`tools/batch/webdataset.ts` 的 `writeEpisodeWebDataset` 从渲染器交付的帧流写一个 episode。归档输入由采集模块内部的 `episode.ts` 定义，候选、帧、相机、通道及 tick 哈希采用 C 单公开契约。输出父目录须已存在，每个调用使用自己的新目标路径。

## 运行时通道

`src/capture/index.ts` 导出采集模块的 `ModuleDef`。通道提供者在安装时调用 `ctx.extend(CaptureChannels, channel, source)`，调用方通过 `CaptureService` 查询通道列表和请求指定帧。服务对照请求的候选、episode、帧号、tick、世界版本及尺寸验核返回元数据。提供者缺失或该帧暂不可读时返回 `null`，空字节或元数据不一致时失败。

新的运行时通道可以通过独立提供者登记。下文归档 v1 仍按 §7 规定验核七个图像通道和相机记录。

## 写入与验收

1. 提交候选、平台类、场景参数、种子、试玩或程序化来源、命令类别和结果。完整记录可以保留澄清、拒绝和失败标签。规划记录含请求 ID、实际 Codex 模型与路由、提示和原始输出。清单按 D-29 标记 `internal-evaluation-only`，法务状态是 `pending`。
2. 提供初始快照、已编码的逐 tick 输入、位姿备用流、命令、回执和两份独立生成的逐 tick 世界哈希。用 C 的 `replayInputLog` 生成重放哈希。快照和输入的序列化由采集适配器负责。打包器比对哈希从 tick 0 开始连续且覆盖末帧。
3. 逐帧提交七个图像通道和相机。帧 ID 从 0 连续，tick 为 `firstTick + floor(frameId × tickRateHz / fps)`，世界版本单调不回退。各通道和相机共用候选、episode、帧、tick、世界版本和分辨率。默认产品规格为 1280×720@30，打包器也接受 1920×1080@30 的离线档。
4. RGB、法线、整数 ID 使用非交错 RGB/RGBA 8 位或 16 位 PNG。深度使用非交错 16 位灰度 PNG，线性取值范围由同帧相机的 near/far 提供。运动矢量使用单部件 scanline EXR，`X`、`Y` 是原分辨率的两个半精度通道，data/display window 均从像素原点开始。相机每帧保存像素内参及列优先的 camera-to-world 矩阵。PNG 和 EXR 都检查格式头和尺寸，PNG 检查数据及终止块。
5. 写入逐帧的 `frame.json`，保留候选、tick、版本和八通道 SHA-256。相同编码设置下，把同一帧两侧读回的记录交给 `assertMatchingFrameDigests`，字节不同时会指明帧号和通道。压缩器或元数据差异也会导致字节摘要不同。几何重投影、像素对齐、UI 污染和 ID 覆盖仍需在真实渲染适配器验收。
6. 默认每 32 帧换一个分片，生产者可用异步迭代器保持逐帧背压。所有帧核验、归档和索引写完后才发布目标目录。漏帧、缺通道、回读异常或哈希分叉时调用失败，暂存目录会清理。

## 目录与文件名

- `index.json` 保存分片路径及帧范围，附候选、数据来源、指令类别、结果和场景参数。
- `shard-000000.tar` 等包含同键通道。帧键形如 `<episodeId>-00000000`，同帧通道名带 `.rgb.png`、`.depth.png`、`.normal.png`、`.instanceId.png`、`.partId.png`、`.semanticId.png`、`.motionVector.exr`、`.camera.jsonl` 和 `.frame.json`。
- 首片内 `<episodeId>-meta` 样本包含 `manifest.json`、`id-map.json` 和 `replay.*` 条目。帧加载器按键区分元数据样本与帧样本。清单的 `source: synthetic-fixture` 专用于测试输入。
