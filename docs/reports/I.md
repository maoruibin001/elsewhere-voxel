# I 单交付报告

## 已交付

- 多通道采集元数据校验、世界重放摘要比对和逐帧通道摘要比对。使用 C 单的候选、相机、帧和 tick 哈希公开类型。
- Node 流式 WebDataset 归档器。按帧分片，清单保留实际模型路由与 D-29 内部试用标记，索引包含场景、指令类别及负样本标签。全段验证成功后发布，异常时移除暂存。
- 归档格式、接口及操作说明见 [视频采集归档 v1](../data-format.md)。复跑命令为 `node --test tools/batch/webdataset.test.ts`。I 单为 §7 基础设施，无独立 AC-ID。

## 离线证据与样本

720p30 两帧原创合成夹具有完整 PNG、EXR 和相机记录。独立 `tar` 解包核对二次运行的分片摘要、通道字节和整帧索引；单个 RGB 像素变更能定位到相应帧的 RGB 摘要。测试覆盖通道缺失、tick 错位、媒体尺寸错误、回读中断、漏帧、重放摘要分叉，以及同路径的并发发布冲突。

`EW_CAPTURE_BENCH=1 node --test tools/batch/webdataset.test.ts` 对两个合成帧重新打包。统计含输入校验、摘要、分片落盘同步、索引写入和目录发布，媒体预先编码。Node v24.14.1，macOS arm64，样本数 20，最近秩 p50 为 37.457 ms，p95 为 73.954 ms。

原始样本（ms）依次为 `23.726, 23.251, 52.383, 73.954, 42.272, 27.474, 41.182, 37.457, 30.841, 65.819, 178.059, 40.471, 32.608, 28.774, 39.087, 28.004, 49.059, 34.578, 33.250, 39.693`。

## v0.5 采集模块与 Chrome 实测

- `src/capture/index.ts` 的唯一导出是 `ModuleDef`。模块提供 `CaptureService`，从 `CaptureChannels` 查找通道提供者，按同一个帧标识验核读回。归档 v1 的固定字段与既有打包工具保留。新增任意通道只需由一个独立提供者登记。回归用 `albedo` 验证新增通道可读取，并验证缺失通道、错 tick 和空读回。
- 定向严格 TypeScript、B 的模块边界检查及 6 项 Node 测试通过，覆盖上述 1 项服务测试与原 5 项归档测试。测试使用 B 工具链和 C v1 内核快照组成的隔离候选，全量合流门禁由 H 核对。
- `perf/scenarios/I-rgb-capture.ts` 经 B 的 Chrome runner 真实执行。Chrome 158.0.8127.89、macOS arm64、Apple M2 Pro、非回退 WebGPU 适配器。候选 `9f3d7868eb8af42b98cf210cf8f979e2ee744882` 为隔离组合。场景从 WebGPU 渲染纹理读取 1280×720 RGBA，经 C WorkerPool 转移缓冲区，在 Worker 中用 OffscreenCanvas 编码 PNG 并返回 `CaptureService`。预热 6 帧，采样 60 帧，p50 7.4 ms，p95 11.2 ms，最大 15.1 ms。p95 预算 33 ms，场景通过。验证第 6、7 帧解码后首像素分别为 `[0,255,0,255]` 和 `[255,255,0,255]`。

Chrome `captureMs` 原始样本按 0.1 ms 精度列出，共 60 项。完整报告见本机隔离验证目录 `/var/folders/dh/pwdlcl4144d8p11fh_skkzcm0000gn/T/ew-i-v05.IrX9Nq/test-results/I-rgb-capture.json`。

`7.4, 7.4, 11.2, 7.3, 8.7, 8.8, 7.6, 6.8, 8.1, 6.8, 13.4, 11.1, 7.5, 9.2, 9.4, 7.9, 10.6, 6.9, 7.1, 7.7, 15.1, 7.7, 9.0, 7.9, 7.0, 9.5, 8.5, 8.0, 7.6, 9.5, 6.9, 6.7, 7.7, 6.8, 7.1, 6.8, 6.4, 6.7, 6.6, 6.7, 7.2, 6.3, 6.6, 6.9, 8.4, 7.7, 7.6, 6.5, 6.4, 10.8, 8.7, 11.5, 7.2, 6.8, 6.3, 7.2, 7.4, 6.7, 7.0, 7.1`。

## 真实游戏验证与依赖

此前根入口的两帧 RGB 与同帧相机诊断由 H 归档至 [隔离诊断读回](../../acceptance/infrastructure/eacd066/gpu-readback/readback.json)，脚本存于提交 `b5773ac`。本次 RGB 性能场景使用独立程序化诊断源。完整游戏的通道适配、正式 ID 覆盖、无 UI RGB、10 分钟 720p30 全通道 episode、在线与离线逐帧对齐、D-25 批量语料及真人旅程待验。本次真实模型调用 0 次。模块沿用 C 的 v1 服务与帧契约。

## 固定 SDK 真实 3D 场景采集

- C 发布 I-01 的 `SceneCaptureEncoder` 后，I 的 `ModuleDef` 提供该服务。场景经现有通道注册表登记 `rgb` 与 `camera`，同一片段的同一帧共享一次正式 SDK 绘制和一次 Worker 编码。单元测试覆盖单次提交、忙时拒绝、跳帧、错误 tick、截断字节和重复 receipt。
- Chrome `158.0.8127.89`、macOS arm64、Apple 非回退 WebGPU 适配器。共享宿主适配器的 clean 候选 `2f1db3273d1219f19f98a3beb018b38e4fb3d0ea` 使用固定 SDK SHA-256 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。预热 6 帧，实测 60 帧 1280×720。采集耗时含正式提交、GPU 读回及 Worker PNG 编码，p50 14.1 ms、p95 16.4 ms、最大 17.4 ms，达到 `I-rgb-capture` p95 ≤33 ms 门槛。此前在候选 `3cf46da` 验证了同一服务的原型适配，p50 16.2 ms、p95 21.9 ms，两个候选的首尾 PNG 摘要一致。
- 隔离场景用 60 Hz 固定步推进，每两 tick 采一帧。样本帧 6 至 65 对应 tick 12 至 130，SDK 实际提交帧 9 至 68 连续。逐帧用同一次 receipt 的原生相机校验世界矩阵、实际投影和无畸变；核对最终显示读回的 frame ID、设备代际和图代际。首尾 PNG 确含蓝背景和红色 3D 物体，像素摘要随相机移动变化。
- 复测命令为 `npm run build` 后 `npm run perf -- --only I-rgb-capture --stage <构建输出目录> --out test-results/I-sdk-camera/retest/perf-report.json`。原始样本、60 行相机、首尾 PNG、候选及范围说明在本单的 `test-results/I-sdk-camera/2f1db32/`。所有采集均为内部诊断，真实模型调用 0 次。
- 已验证范围是隔离的 SDK 场景和正式采集服务。玩家根页的持续采集要由 H 接入正在显示的场景源并从正常入口复测。深度、法线、实例 ID、部件 ID、语义 ID、运动矢量，以及 10 分钟 WebDataset 和重放一致性仍待用真实通道证明。归档器继续要求全通道。
- 固定 SDK 的 `render-contract.d.ts` 还声明 `visible-surface`（含 `records: Uint32Array`）与 `feature-texture`（`FeatureTextureKey`）观测域。它们在本分支尚未接到真实场景，也没有针对上述六个条件通道验证格式、覆盖率和对齐。
- 供 H 装配的 `createRgbCameraSession` 验证首帧取点击后的第一个偶数 tick，每两 tick 调度一次，缓存限 60 帧、32 MiB。三项定向单元测试覆盖时钟和同帧请求、落后和回读背压、通道不可用与取消。短程会话从正常玩家界面的 Chrome 验收由 H 在合流候选上执行。

## 普通入口的两阶段采集

H 的根页候选 `6df79ac` 的一次真实预热从请求到 GPU 回读结算用了 28.9 ms，从 GPU 结算到 RGB／相机两通道结算又用了 38.2 ms。该次正式采样之前，RAF 从 tick 19 一次推进到 tick 21，错过目标 tick 20。预热单样本没有稳定态时延结论。

首版两阶段采集允许前一帧的 PNG 与下一帧的 GPU 回读重叠。H 候选 `ebbe477` 的根页 trace 中，固定步 tick 16 提交后 16.3 ms 才读回，RAF 追赶让 tick 18 在前一请求后 11.0 ms 就提交，单回读占用因此明确失败。D3 候选 `8db3362` 的固定 SDK Chrome 探针已有两帧叠加回读证据，SDK 帧 4 和 5 使用独立的 readback identity 2 和 3，画面摘要不同。

每帧现在独立在目标 tick 提交，整个流程保留最多两帧未完成。GPU 读回可反序结束，跨帧核验与 PNG 仍按提交顺序运行。会话等待本段所有帧，按帧 ID 发布。17 项定向 Node 测试通过，含同帧双通道、双回读反序、第三帧拒绝、回读和编码失败、发布顺序。固定 SDK、采样时钟和性能门槛沿用现有值。后继候选的普通入口和完整 Chrome 门槛由 H 复验。
