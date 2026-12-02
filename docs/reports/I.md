# I 单交付报告

## 已交付

- 多通道采集元数据校验、世界重放摘要比对和逐帧通道摘要比对。使用 C 单的候选、相机、帧和 tick 哈希公开类型。
- Node 流式 WebDataset 归档器。按帧分片，清单保留实际模型路由与 D-29 内部试用标记，索引包含场景、指令类别及负样本标签。全段验证成功后发布，异常时移除暂存。
- 归档格式、接口及操作说明见 [视频采集归档 v1](../data-format.md)。复跑命令为 `node --test tools/batch/webdataset.test.ts`。I 单为 §7 基础设施，无独立 AC-ID。

## 离线证据与样本

720p30 两帧原创合成夹具有完整 PNG、EXR 和相机记录。独立 `tar` 解包核对二次运行的分片摘要、通道字节和整帧索引；单个 RGB 像素变更能定位到相应帧的 RGB 摘要。测试覆盖通道缺失、tick 错位、媒体尺寸错误、回读中断、漏帧、重放摘要分叉，以及同路径的并发发布冲突。

`EW_CAPTURE_BENCH=1 node --test tools/batch/webdataset.test.ts` 对两个合成帧重新打包。统计含输入校验、摘要、分片落盘同步、索引写入和目录发布，媒体预先编码。Node v24.14.1，macOS arm64，样本数 20，最近秩 p50 为 37.457 ms，p95 为 73.954 ms。

原始样本（ms）依次为 `23.726, 23.251, 52.383, 73.954, 42.272, 27.474, 41.182, 37.457, 30.841, 65.819, 178.059, 40.471, 32.608, 28.774, 39.087, 28.004, 49.059, 34.578, 33.250, 39.693`。

## 真实游戏验证与依赖

归档器尚未接入真实游戏帧。需要正式游戏的固定步、GPU 条件通道及可复现的玩家输入记录，才能测定在线与离线重渲的像素级对齐。全部通道的 10 分钟实机输出、正式 ID 覆盖、干净 RGB 完整验证、D-25 批量语料和真人旅程待验。模型调用 0 次，当前无契约变更请求。

## 普通根入口的 GPU 读回诊断

冻结游戏候选 `719fe62821e50e7b47de82656b9d23ca469456bc`，固定 SDK `aca315b7e93a50ce3266c2432e82171bde1073e0`。Chrome 158.0.8127.89，Apple M2 Pro / Metal，WebGPU。浏览器实际取得的 `game.mjs`、`scene.mjs` 和 shader manifest 摘要与候选一致。

两次普通鼠标拖动各触发一个现有 `presentMotion` 绘制。诊断断点只在 `propagateTransforms` 完成后、原 `renderer.draw` 调用前读取相机并订阅该调用的 GPU 帧回执。随后通过固定 SDK 的 `requestObservation(['final-display'])` 和同 receipt 的 `observe` 读回原始字节。帧 3 和 4 同为 tick 1、世界版本 0，实际游戏画布 1104×654，sRGB `bgra8unorm`，每帧原始 3,013,632 字节，行跨度 4,608 字节。两帧相机的 Scene presentation 矩阵不同，内参 `fx≈600.473, fy≈600.473, cx=552, cy=327`。去掉对齐字节与 alpha 后的 RGB SHA-256 也不同，依次为 `a2f0791e8e1953b80b692bc04a034d0493f249063a657964d11e27fbd35f3da2` 和 `d2ea7364f5be236d69fc8dede44e8150c9b313a462a8d6fad9506b96a7a013fb`。

两次 `observe` 兑现时间为 10.3 和 6.6 ms，样本量 2。原始 `candidate.json`、`readback.json`、`frame-3.bin`、`frame-4.bin` 位于本机 I worktree 的 `.runtime-cache/I-game-readback-719fe62/`。脚本接受固定候选目录与提交 SHA。

```sh
node tools/batch/probe-game-readback.ts \
  --stage /Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/sdk-stage-xWRiKq \
  --game-sha 719fe62821e50e7b47de82656b9d23ca469456bc \
  --out /tmp/elsewhere-voxel-readback-recheck
```

| 通道 | 固定 SDK 与当前根入口 |
|---|---|
| RGB | 同帧 `final-display` 真实原始 GPU 字节已验证。本次根入口的命令 UI 是独立 DOM，诊断读回的是场景输出纹理。 |
| 相机 | 从提交前的 `readPresentationWorldMatrix`、Camera 透视配置和原画布尺寸读取，已随同一绘制回执记录。几何重投影待验。 |
| 深度 | SDK 内部标准管线有深度附件。公开 `requestTargetReadback` 读取逻辑 RenderTarget 的颜色，虽可创建采样深度源，仍需深度线性化和可读输出 pass。当前入口未接线。 |
| 法线 | Deferred 有 GBuffer 法线与粗糙度附件，部分 Forward 场景法线按需生成。可选 debug viewport 供应可视化颜色。原始世界法线需正式视图附件导出或独立 pass。 |
| 三类 ID | 公开 `visible-surface` 可返回 GPU `rgba32uint` 和同帧行表，要求显式启用 profile，当前入口缺该配置。行表为渲染实体和绘制身份，仍需稳定实例、部件、语义映射并核实覆盖。 |
| 运动矢量 | SDK 内部按需构建 `scene-velocity`。当前公开观察域未提供原始矢量，仍需可读 pass 或由同帧深度、相机、对象变换计算。 |

本次证据为两次现有根入口的真实 WebGPU 读回与诊断相机记录，分辨率、样本数和流程均按现场记录。全通道逐帧和训练数据采集依赖正式接线。
