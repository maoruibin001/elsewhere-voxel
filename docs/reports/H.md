# H · 合流与独立签收

2026-12-02。首轮签收代码候选 `719fe62821e50e7b47de82656b9d23ca469456bc`。运行身份、后续诊断候选及各自门禁见下文。

## 合流

| 工作单 | 工作单提交 | `integration` 实测候选 | H 签收范围 |
|---|---|---|---|
| B | `c70ce08` 代码，`c5577e3` 最终报告与证据 | `c4b9ed3` | 固定 SDK 主游戏接入和独立 WebGPU 空场景，严格 TS/ESM 工具链 |
| C | `63ab2bd` 草案 v0，`9f5161a` 重放实现 | `e6e8d6e` | 通用契约、固定步、播种随机、逐 tick 哈希重放原语 |
| I | `c2bd65e` | `719fe62` | 八通道元数据和帧摘要验核，WebDataset 归档及异常清理 |

B 的报告修正与 C 代码一起合入 `e6e8d6e`。I 已 rebase 到该候选再合流。三次合流均运行 `npm ci && npm run build && npm test` 及真实 Chrome 空场景测试。Node 和 Vitest 通过数依次为 3+1、10+1、15+1。`npm ci` 的审计输出列出 5 个中等级项，安装退出码为 0。Git hook 输出提示 PATH 缺少 lefthook，显式门禁均实际执行。

## Chrome 和运行产物

- 固定归档 SHA-256 为 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`，Engine `aca315b7e93a50ce3266c2432e82171bde1073e0`，Modeling gitlink `77f74892193cbf5fc4f57b839b5450b6a0fb60bb`。三个候选都由干净 Git 树构建。Chrome 实际读取的 Modeling WASM 和当前候选清单一致，Rapier 走固定包的内嵌 WASM SIMD 模块，WebGPU 由实际呈现回执确认。[候选身份](../../acceptance/infrastructure/719fe62/webgpu/candidate.json)
- Shader manifest 由固定 SDK 生成。引擎的 shader builder 会把绝对安装路径带入一条 program 标识，每个候选对比自己的清单和运行字节。
- `c4b9ed3` 和 `719fe62` 都从 `/` 的正常文字入口走完 9 步。真实 KCC 进门，保留 `house-1` 加层并登楼，二层拒绝危险撤销，出屋后撤销，关闭浏览器再打开同一存档后改同一原件的门框，最终版本为 4。最终轨迹页面错误为 0，浏览器请求均在同一来源。[轨迹](../../acceptance/infrastructure/719fe62/legacy-text/journey.json) · [最终画面](../../acceptance/infrastructure/719fe62/legacy-text/08-painted-same-house.jpg)

## 时延和帧率

Chrome 158.0.8127.89，Apple M2 Pro，macOS 27.2。空场景为 1280×720，预热 60 帧后取 240 个呈现间隔。每次等待 WebGPU 帧回执。H 从原始间隔重新计算百分位。

| 范围 | 样本数 | FPS | p50 ms | p95 ms | p99 ms | 原始记录 |
|---|---:|---:|---:|---:|---:|---|
| `c4b9ed3` 空场景 | 240 | 120.01 | 8.3 | 9.1 | 9.2 | [原始帧时](../../acceptance/infrastructure/c4b9ed3/webgpu/readback.json) |
| `e6e8d6e` 空场景 | 240 | 120.05 | 8.3 | 9.3 | 9.3 | [原始帧时](../../acceptance/infrastructure/e6e8d6e/webgpu/readback.json) |
| `719fe62` 空场景 | 240 | 120.01 | 8.3 | 9.2 | 9.3 | [原始帧时](../../acceptance/infrastructure/719fe62/webgpu/readback.json) |
| `719fe62` 720p30 双帧合成夹具归档，媒体预编码 | 20 | — | 22.716 | 43.703 | — | [原始耗时](../../acceptance/infrastructure/719fe62/capture-benchmark.json) |

`719fe62` 根入口的文字建屋到已保存可见帧单次为 119 ms。该记录的终点是已保存的可见帧，样本量为 1。下方 200 次专项复测覆盖已有的门框改色。

### 普通入口门框改色专项

在同一个固定候选的根页，通过文字框和发送按钮交替提交红、蓝门框。隔离 Chrome 新档，预热 6 次后连续采样 200 次，两种颜色各 100 次。200 次均验证了同一原件 ID、新的请求 ID、仅一次版本递增、预期颜色及递增的渲染帧编号。页面错误为 0。

| 终点 | 样本数 | p50 | p95 |
|---|---:|---:|---:|
| 玩家输入回显位于可见区域，经过两次动画回调的保守代理 | 200 | 14.4 ms | 15.5 ms |
| 已保存且 WebGPU 帧完成回执后发布的 UI 回复 | 200 | 17.0 ms | 19.3 ms |

采样在 1320×858 的前台 Chrome 窗口执行，成功率 200/200。这组测试记录实际操作、回执、持久版本和渲染帧标识。首个屏幕合成帧的逐次像素测量、其他本地短指令、热配方、开放创作、澄清、区块编辑与完整游戏负载仍需按 §3 分别取证。[200 条原始样本](../../acceptance/infrastructure/719fe62/text-latency/readback.json) · [最终界面](../../acceptance/infrastructure/719fe62/text-latency/final.png) · [复现脚本](../../browser-acceptance.latency.ts)

## 确定性与归档

- H 另用 seed 762、60 Hz、180 条输入的离线夹具，从同一个初态独立重放两次。每次推进 36,000 tick，36,001 个哈希逐项相同。完整游戏世界、物理和渲染重放待验。[夹具读回](../../acceptance/infrastructure/replay-fixture.json)
- I 的 5 项归档测试在合流候选通过。独立 `tar` 读回完整的 720p30 双帧合成样本，重复导出的归档字节一致，改动一个 RGB 像素时报告对应帧和通道。缺通道、漏帧、回读中断、哈希分叉均拒绝发布。清单含 D-29 `internal-evaluation-only` 标记。真实渲染全通道采样 0 帧，真实模型请求 0 次。10 分钟全通道 episode 和在线、离线逐帧像素对齐均待验。[I 报告](I.md)

## 真实 WebGPU 颜色与相机诊断

I 单脚本提交为 `b5773ac`。H 在合流历史候选 `eacd066` 上重新运行 `npm ci`、构建、15 项 Node 测试、1 项 Vitest、Chrome 空场景和本诊断，均退出 0。空场景 240 帧，119.78 FPS，p95 9.2 ms、p99 9.3 ms。[空场景读回](../../acceptance/infrastructure/eacd066/webgpu/readback.json)

从普通根页用鼠标拖动触发实际绘制。Chrome 调试器在绘制点挂接只读相机与帧观察，WebGPU SDK 的 `final-display` 接口返回绑定实际回执的原始 BGRA。帧 3、4 均为 1104×654，sRGB、`bgra8unorm`，行跨度 4608。每帧原始数据 3,013,632 字节。H 重算 BGRA 和移除 alpha、行填充后的 RGB 摘要，二者都与记录相符。同一模拟 tick 与世界版本上，两帧相机矩阵和 RGB 摘要各自有变化，说明当前普通相机输入尚无足以从 tick 单独复现的记录。[候选](../../acceptance/infrastructure/eacd066/gpu-readback/candidate.json) · [相机与帧读回](../../acceptance/infrastructure/eacd066/gpu-readback/readback.json) · [帧 3](../../acceptance/infrastructure/eacd066/gpu-readback/frame-3.png) · [帧 4](../../acceptance/infrastructure/eacd066/gpu-readback/frame-4.png)

两帧跨的是相机输入，诊断不据此评价几何重投影或离线重渲。深度、法线、三类 ID、运动矢量和 720p30 连续采集均待正式接线和验收。RGB 原始读回以无损 gzip 保存。[帧 3 字节](../../acceptance/infrastructure/eacd066/gpu-readback/frame-3.bgra.gz) · [帧 4 字节](../../acceptance/infrastructure/eacd066/gpu-readback/frame-4.bgra.gz)

## v0.5 合流门禁

`d349e41` 合入 v0.5 架构规范。I 的诊断合流只通过现有 npm 与 Chrome 门禁，发布时未具备新边界检查和 `npm run perf`，由 H 在 `28b9a5f` 撤回。测试证据及 `b5773ac` 诊断提交仍可追溯。当前模块化迁移必须以 v0.5 §11 作为合流门禁。[架构规范](../dispatch/ARCHITECTURE.md)

### v0.5 门禁签收

H 将 B `2f9be73`、C `dc450fa`、I `5a66ca0` 和 H 的本地性能场景组装为候选 `97eeb59`。实际运行固定 SDK 安装、严格 TypeScript 构建、30 项 Node、1 项 Vitest、模块边界检查、全量 `npm run perf`、Chrome WebGPU 空场景和现有普通入口 9 步文字旅程，均通过。通过后将同一个提交快进到 `integration`。[全量测试](../../acceptance/infrastructure/97eeb59/test.log) · [候选身份](../../acceptance/infrastructure/97eeb59/empty-webgpu/candidate.json) · [原有旅程轨迹](../../acceptance/infrastructure/97eeb59/legacy-text/journey.json)

| Chrome 门禁场景 | 样本 | H 实测 |
|---|---:|---|
| B · 1280×720 空场景 | 240 帧 | 60.0015 FPS，帧时 p95 16.7 ms、p99 16.8 ms |
| C · 44 个阶段系统 | 300 步 | 单步最大 0.1 ms，浏览器 Worker 可转移消息核对通过 |
| H · 普通文本门框改色 | 200 次 | 200/200，收令回显代理 p95 30.6 ms，已保存且帧回执后的回复 p50 25.2 ms、p95 30.2 ms |
| I · 720p 单 RGB WebGPU→Worker PNG 场景 | 60 帧 | p50 9.7 ms、p95 18.8 ms，两帧的解码像素和帧标识通过 |

Chrome 158.0.8127.89。上表为 runner 的正式无头门禁，原始 JSON 记录 `scope: all`、固定 SDK 和候选全 SHA。另测有头的 1280×720 空场景 240 帧，120.006 FPS，p95 9.3 ms、p99 9.3 ms。[全量性能与原始样本](../../acceptance/infrastructure/97eeb59/perf-report.json) · [有头空场景帧时](../../acceptance/infrastructure/97eeb59/empty-webgpu/readback.json)

本批签收内核、工具和采集模块的交付范围。同一输入日志在不同模块装配顺序及无关 RNG 消耗下逐 tick 哈希一致。现有根页继续运行既有装配，常规入口的实时固定步、采集与规划尚需产品接线。游戏内八通道、十分钟 episode、原版与体素版 AC 签收仍待验证。

## 心想事成真实模型验收

用户确认心想事成能力需保留既有用户行为，并从正常玩家入口逐项证明真实模型调用和游戏结果。每次实测保留输入、实际 provider、模型与路由、请求关联标识、游戏回执及可观察结果。样本须绑定当前候选，规划内容按 D-29 处理。

在 `9d46ed4` 上，普通文字入口提交仍由 `game.mjs` 的本地解析处理，仓库未有规划客户端、MIMI sidecar 或其产品接线。本机计划所用的 18859、19450 均未监听。当前真实模型调用和正常入口成功验收均为 0；门框改色的 200 次记录可复核本地时延。真实调用的前置仍为可运行的产品入口、获授权的 MIMI Codex 会话和一次低成本真实路由确认。

### 真实模型接线候选

B 的私有同源端点、C 的 `planner@1`、E2 的 Codex app-server 适配以及 H 的普通入口已合入候选 `110120d`。模型路线目前覆盖现有建屋、加层、门框改色、撤销以及澄清。游戏以同一请求 ID 经过既有世界事务核验再提交。E2 的首个真实探针准备为单进程限一次调用，显式指定获授权的 MIMI 会话与低成本型号。[E2 报告](E2.md)

H 用真实 Chrome 在普通面板选「真实模型」，输入「造一间小屋」并点击发送。浏览器到达候选中实际编译的 E2 处理器，返回 HTTP 503 和 `MODEL_PLAN_NOT_CONFIGURED`，页面显示「真实模型尚未配置」，世界版本为 0、对象数为 0。空身份下的实际 Codex CLI 检查另证实未登录会中止。真模型回合及成功实机验收目前均为 0。现有入口的 9 步本地文字旅程全过。[普通入口失败读回](../../acceptance/infrastructure/110120d/model-unavailable/readback.json) · [画面](../../acceptance/infrastructure/110120d/model-unavailable/result.png) · [文字旅程](../../acceptance/infrastructure/110120d/legacy-text-journey.json)

首轮候选 `9fb3413` 的正式 B 空场景有一个 33.3 ms 间隔，平均 59.7535 FPS，保留红色证据。B 预分配采样并复用每帧回调，阈值及计时方法保留。新候选的全量 Chrome 性能门禁四项通过，B 空场景 60.0015 FPS。严格构建、43 项 Node 测试、1 项 Vitest、边界及有头 WebGPU 检查通过，H 快进实测候选至 `integration`。[首轮原样本](../../acceptance/infrastructure/9fb3413/perf-report.json) · [新候选原样本](../../acceptance/infrastructure/110120d/perf-report.json) · [测试日志](../../acceptance/infrastructure/110120d/test.log)

## 固定步、事务存档和旧档迁移

H 将 C `32f525c`、D2 `f7b3324` 与普通入口装配在 `f1104a9` 候选合流。干净候选的固定 SDK 校验、安装、严格构建、48 项 Node、1 项 Vitest、模块边界检查、六个正式 Chrome 性能场景和有头 WebGPU 验收通过。实际接受同一提交进入 `integration`。[候选身份](../../acceptance/infrastructure/f1104a9/candidate-manifest.json) · [有头 Chrome](../../acceptance/infrastructure/f1104a9/empty-webgpu/readback.json) · [性能原件](../../acceptance/infrastructure/f1104a9/perf-report.json)

- 在游戏首页使用键盘和鼠标走跳、落地、转向和向新朝向行进，浏览器记录了 71 个连续固定步输入。原有 9 步文字旅程也通过实际进屋、登楼、安全撤销及重开续档。慢行、台阶起跳和撞墙仍需取证。[输入读回](../../acceptance/infrastructure/f1104a9/fixed/readback.json) · [普通文字旅程](../../acceptance/infrastructure/f1104a9/text/journey.json)
- 通过历史固定候选 `110120d` 的玩家入口创建蓝门小屋并保存。Chrome 同一个来源及浏览器存档随后打开 `f1104a9`，IndexedDB 从 v1 迁移到 v2，小屋身份、门色和版本保留。新入口保存命名检查点，加层改门色后用菜单恢复，再用普通文字撤销恢复，重新打开仍保有第 6 版和检查点。通用动量、坏档、强制终止及伴侣双入口待验。[完整读回](../../acceptance/infrastructure/f1104a9/storage/readback.json) · [恢复画面](../../acceptance/infrastructure/f1104a9/storage/03-restored.png) · [撤销画面](../../acceptance/infrastructure/f1104a9/storage/04-undo-restore.png)
- 正常 UI 真实模型路线复测仍返回 `MODEL_PLAN_NOT_CONFIGURED`，世界保持空档，实际模型调用为零。旧 Python stage 继续兼容旧入口，普通 npm 候选已使用 C 的 TypeScript 世界存储与 D2 输入服务。[模型入口读回](../../acceptance/infrastructure/f1104a9/model-unconfigured/readback.json)

| Chrome 场景 | 样本数 | p50 ms | p95 ms | 其他读数 |
|---|---:|---:|---:|---|
| 1280×720 空场景帧时 | 240 | 16.7 | 16.7 | 60.0015 FPS，p99 16.8 ms |
| 真实 IndexedDB 提交 | 30 | 0.5 | 0.8 | 隔离存储层 |
| C 阶段调度步耗时 | 300 | 0 | 0.1 | 最大 0.2 ms，受 Chrome 计时分辨率约束 |
| D2 固定步输入处理 | 240 | 0.1 | 0.2 | 最大 2.3 ms |
| 普通本地文字门框改色提交 | 200 | 25.6 | 27.8 | 200/200 正确 |
| 同一组指令的可见回显代理 | 200 | 30.4 | 30.9 | 两次动画回调 |
| 程序化 720p RGB 采样与编码 | 60 | 6.7 | 8.6 | 单通道基准 |

Chrome 158.0.8127.89，Apple M2 Pro。所有计算使用原始记录，百分位取 nearest-rank。[全部六场景原始样本](../../acceptance/infrastructure/f1104a9/perf-report.json)

## 配方、同帧采集和表面读回

实际运行候选 `316fb254f1ccdb22329e00b6ef48216d49a2739a` 已快进到 `integration`。固定 SDK 安装与构建、63 项 Node、1 项 Vitest、边界、8 项 Chrome 正式性能场景与有头 WebGPU 通过。普通入口的文字旅程、固定步移动、旧档迁移和真实模型未配置分支复验通过。移动验收脚本将视角拖动时的玩家横向位置比较限定为 0.1 毫米物理舍入容差，记录的 Rapier 误差为约 0.00036 毫米。产品候选字节未因这个测试修订而变化。[冻结候选](../../acceptance/infrastructure/316fb25/candidate-manifest.json) · [完整日志](../../acceptance/infrastructure/316fb25/test.log)

- 普通根页的「小屋配方」完成保存第 1 版、重名拒绝、复制、占地冲突、相互独立的房屋 ID 与改色、发布第 2 版、放置新旧版本、撤销及重开。历史版本与旧实例保持原样。最后重开读回世界版本为 8。[原始步骤](../../acceptance/infrastructure/316fb25/recipes/readback.json) · [配方画面](../../acceptance/infrastructure/316fb25/recipes/02-versioned-placement.png)
- 游戏首页的「RGB 与相机试采集」在玩家实际行走时提交 30 帧 1280×720。模拟 tick 12–70 每两 tick 一帧，实际 WebGPU 提交编号 4–33 连续。首末提交相隔 966.5 ms，首末 PNG 摘要与相机矩阵均有变化。30 个 PNG 帧、相机 JSONL、同帧回执、计时及 1 秒视频已归档。[实际播放](../../acceptance/infrastructure/316fb25/capture/preview.mp4) · [相机 JSONL](../../acceptance/infrastructure/316fb25/capture/camera.jsonl) · [帧摘要](../../acceptance/infrastructure/316fb25/capture/readback.json) · [时间线](../../acceptance/infrastructure/316fb25/capture/status.json)
- 初始录制因回读跨 tick 停止。分阶段实测显示预热单次提交到 GPU 完成约 28.9 ms，随后 PNG 约 38.2 ms，且 RAF 将模拟从 tick 19 一次推进到 21。最终装配逐固定步在 `record` 阶段触发，保留一个 GPU 在途和两个总在途上限，PNG FIFO。错过 tick、GPU 忙或队列满均停止发布。[失败时间线](../../acceptance/infrastructure/316fb25/capture-debug/6df79ac.json)
- D3 的 480×270 隔离场景以同一真实 WebGPU 回执读出 RGB、引擎可见实体和几何世界法线，联测 p95 18.1 ms。部件和语义 ID 映射、深度及运动数据仍待生产接线。短程双通道用于诊断，生产视频目标仍为十分钟全八通道 WebDataset，加在线与离线逐帧一致性。按 D-29，使用 Codex 规划的训练数据在法务确认前限内部试用。[D3 报告](D3.md) · [采集规范](../data-format.md)

| Chrome 测量 | 样本数 | p50 ms | p95 ms | 其他读数 |
|---|---:|---:|---:|---|
| B 标准空场景帧间隔 | 240 | 16.7 | 16.7 | 60.0015 FPS，p99 16.8 ms |
| C IndexedDB 提交 | 30 | 1.1 | 1.8 | 隔离持久层 |
| C 内核阶段调度 | 300 | 0 | 0.1 | 最大 0.1 ms |
| D1 配方版本复制 | 30 | 0.4 | 0.6 | 隔离持久层 |
| D2 固定输入处理 | 240 | 0.1 | 0.2 | 最大 0.4 ms |
| D3 真实 RGB 与可见面双附件 | 8 | 12.1 | 18.1 | 480×270 WebGPU |
| H 普通文字门框改色 | 200 | 27.3 | 33.1 | 200/200 正确 |
| H 同组输入回显代理 | 200 | 29.4 | 30.6 | 两次动画回调 |
| I 独立 720p RGB 与相机 | 60 | 17.8 | 22.7 | 固定 SDK 3D 场景 |
| H 普通首页 720p GPU 回读 | 30 | 8.8 | 12.8 | 实际行走 |
| H 普通首页 720p RGB 与相机编码完成 | 30 | 20.1 | 25.8 | 最大 32.4 ms |

Chrome 158、Apple M2 Pro。表中八个正式场景及其原始样本在 [正式性能归档](../../acceptance/infrastructure/316fb25/perf-report.json)，普通首页采集另存 [分阶段原始样本](../../acceptance/infrastructure/316fb25/capture/status.json)。

## 左右慢行、对话和长输入基础

H 对固定候选 `0b97e6ee9548ccff4b2e32cbb3befb903da3daa7` 执行安装、构建、74 项 Node、1 项 Vitest、边界检查、9 项真实 Chrome 性能和有头 WebGPU，全部通过。普通入口另复验了 9 步文字旅程、固定步走跳、旧档迁移、配方、对话和持续采集。通过后，同一提交进入 `integration`。[冻结身份](../../acceptance/infrastructure/0b97e6e/candidate-manifest.json) · [测试日志](../../acceptance/infrastructure/0b97e6e/test.log) · [性能原件](../../acceptance/infrastructure/0b97e6e/perf-report.json)

- 普通首页从草稿中按 Escape 时收起对话并把焦点交给画布。世界指令、原选区和配置状态保留，展开仍能查询实际回执。实测双 Shift 与松左后仍按右键的速度分别为常速的约 24.02%。该比例由当前实现在水平移动上采用。真实实体墙前的玩家胶囊停在墙外约 0.24 m，继续向前只产生约 0.091 mm 舍入位移，反向退出约 0.612 m。单层台阶起跳以及原版特殊地面尚待签收。[逐步读回](../../acceptance/infrastructure/0b97e6e/interaction/readback.json) · [对话画面](../../acceptance/infrastructure/0b97e6e/interaction/02-restored-chat-and-receipt.png)
- 前一候选 `ebbe477` 的普通 Chrome 回归显示，RAF 追赶导致两个目标固定步实际仅隔 11.0 ms。前一帧 GPU 回读耗时 16.3 ms，下一帧因此按旧单在途限制被拒。固定 SDK 的读回方式经 D3 实测可同时持有两个不同画面的真实回执和独立缓冲。最终采集仍保留最多两帧在途总量，允许两次 GPU 请求并行，经提交顺序校验再由 PNG Worker 编码。`0b97e6e` 普通行走复验获得 30 帧 720p30，tick 10–68，回执 4–33。首末提交相隔 962.2 ms。该次普通行走未出现同时在途，以 D3 的独立实测验证并行情形。[前次失败](../../acceptance/infrastructure/0b97e6e/capture-debug/ebbe477.json) · [本次片段](../../acceptance/infrastructure/0b97e6e/capture/preview.mp4) · [逐帧计时](../../acceptance/infrastructure/0b97e6e/capture/status.json)
- D3 的单独候选 `6de98e2` 在真实 Chrome 用固定 SDK 从同一次提交读出 480×270 RGB 和线性米制深度。两个已知距离被读成 3.0 m 和 4.50000048 m，背景为无命中。H 重算 f32le 附件长度及 SHA-256，与读回一致。该深度尚未接入正式玩家录制。[读回](../../acceptance/infrastructure/0b97e6e/depth-diagnostic/readback.json) · [米制深度原件](../../acceptance/infrastructure/0b97e6e/depth-diagnostic/depth-metres-f32le.bin) · [深度预览](../../acceptance/infrastructure/0b97e6e/depth-diagnostic/depth-preview.png)
- 本候选在正式 C 浏览器场景验证 36,000 个合成固定步输入写入 IndexedDB，重开后逐个读取，截断档拒绝，输入投影摘要往返一致。D2 的独立真实 Rapier 测试对同一输入路径比较 174 个 tick，位置逐项一致。全局游戏状态、用户实际十分钟操作、事务时钟和在线与离线像素仍待完整重放串接。[输入、存档与性能原件](../../acceptance/infrastructure/0b97e6e/perf-report.json) · [分段接线说明](C.md)

| Chrome 范围 | 样本数 | p50 ms | p95 ms | 其他读数 |
|---|---:|---:|---:|---|
| B 空场景帧间隔 | 240 | 16.7 | 16.7 | 60.0015 FPS，p99 16.8 ms |
| C IndexedDB 提交 | 30 | 1.0 | 2.0 | 隔离持久层 |
| C 内核调度 | 300 | 0 | 0.1 | 最大 0.1 ms |
| D1 配方版本复制 | 30 | 0.4 | 0.7 | 隔离持久层 |
| D2 固定步输入处理 | 240 | 0.1 | 0.2 | 含左右 Shift 和墙碰撞场景，最大 1.4 ms |
| D3 RGB 与可见面双附件 | 8 | 9.7 | 10.8 | 480×270 WebGPU |
| E3 折叠与展开回显代理 | 24 | 33.3 | 33.5 | 两次动画回调 |
| H 普通本地文字门框改色 | 200 | 26.3 | 29.8 | 200/200 正确 |
| H 同批输入回显代理 | 200 | 30.0 | 30.7 | 两次动画回调 |
| I 隔离 720p RGB 与相机 | 60 | 16.0 | 21.5 | 固定 SDK 3D 场景 |
| H 首页实际 720p GPU 回读 | 30 | 10.1 | 13.5 | 玩家行走 |
| H 首页实际 720p RGB 与相机编码完成 | 30 | 19.7 | 24.9 | 最大 25.3 ms |

Chrome 158、Apple M2 Pro。表中九个正式场景的逐样本数据见 [性能原件](../../acceptance/infrastructure/0b97e6e/perf-report.json)，普通首页短片另有 [逐帧时间线](../../acceptance/infrastructure/0b97e6e/capture/status.json)。

## 十分钟实录与原生 Rapier 回放

`2240c9ddc4647863f980e4577f25ca3e70630656` 已作为固定实测候选快进进 `integration`。安装、构建、80 项 Node、1 项 Vitest、模块边界、9 项真实 Chrome 性能、有头 WebGPU 与普通入口回归通过。普通页面仍通过旧档迁移、配方、对话、左右 Shift、顶墙、正常文字旅程及 30 帧 RGB 与相机采样。[候选身份](../../acceptance/infrastructure/2240c9d/candidate-manifest.json) · [测试日志](../../acceptance/infrastructure/2240c9d/test.log)

- 从普通游戏首页打开「记录 10 分钟输入」，实际操作前进、慢行和拖动。连续记录 tick 10–36,009，通过真实 IndexedDB 保存和应用内下载，耗时 600.709 秒。密封原件为 360,186 B，包含 42 个前进 tick、其中 18 个 Shift tick、4 个转向 tick。未丢步，未丢鼠标事件，页面错误为零。[键鼠输入原件](../../acceptance/infrastructure/2240c9d/input-episode/player-input.ewpi) · [逐项核对](../../acceptance/infrastructure/2240c9d/input-episode/readback.json)
- 以该真实 `.ewpi` 在两个隔离 Chrome 游戏渲染实例按原种子重放，真实 Rapier 两条 36,000 tick 玩家位置流一致，864,000 B 的二进制保留每 tick 的三维位置。在 tick 10、70、36,009 三次正式 WebGPU 绘制，两次离线生成的 RGB 摘要和相机参数逐帧一致。首帧与后两帧的 RGB 摘要有变化。场景是没有施工编辑的草原，测试投影为玩家位置；仍需含已接纳命令的权威全世界哈希和同一次在线采集逐帧比对。[回放读回](../../acceptance/infrastructure/2240c9d/native-replay/readback.json) · [36,000 tick 哈希](../../acceptance/infrastructure/2240c9d/native-replay/rapier-pose-hashes.jsonl.gz) · [真实位置字节](../../acceptance/infrastructure/2240c9d/native-replay/rapier-poses-f64le.bin)
- D3 在固定 SDK 的 480×270 Deferred/TAA 诊断确认 RGB 与运动附件同帧。前景测得向右 18.7061 px、向上 12.4667 px，静止与无命中各自正确。只开启无 AA 的 GTAO 也能产生附件，但已知运动像素被标为无效，负例留存。I 对不同回执上的 D3 真实深度与运动样本分别离线编码并独立解码，深度 PNG 最大误差 0.343 mm，EXR 保留位移方向、静止与无效语义。[运动原件](../../acceptance/infrastructure/2240c9d/motion-diagnostic/readback.json) · [无 AA 负例](../../acceptance/infrastructure/2240c9d/motion-diagnostic/aa0-gtao-without-visible-surface.json) · [编码核验](../../acceptance/infrastructure/2240c9d/channel-encoders/readback.json)
- H 在同一冻结运行候选额外取一份普通首页短片和同次输入日志。用 tick 1–70 的实际输入做两次离线重渲，核对在线 tick 12–70 的全部 30 个输出。30/30 RGB PNG 摘要与相机内外参均相同。覆盖无编辑草原的这条 720p30 路径。在线与离线原帧及其摘要独立保存。[在线原件](../../acceptance/infrastructure/2240c9d/aligned-short/online/readback.json) · [逐帧配对](../../acceptance/infrastructure/2240c9d/aligned-short/offline/readback.json)

| 最新候选 Chrome 测量 | 样本数 | p50 ms | p95 ms |
|---|---:|---:|---:|
| 1280×720 空场景帧时 | 240 | 16.7 | 16.8 |
| 隔离 IndexedDB 提交 | 30 | 0.6 | 0.8 |
| 内核调度 | 300 | 0 | 0.1 |
| 配方版本复制 | 30 | 0.6 | 1.0 |
| 固定输入处理 | 240 | 0.1 | 0.2 |
| 480×270 RGB 与可见面双附件 | 8 | 9.8 | 11.8 |
| 对话回显代理 | 24 | 33.3 | 35.2 |
| 普通本地文字门框改色 | 200 | 26.0 | 29.8 |
| 同批可见输入回显代理 | 200 | 29.6 | 30.6 |
| 隔离 720p RGB 与相机 | 60 | 15.7 | 20.9 |
| 普通首页 720p RGB 与相机 | 30 | 20.1 | 23.6 |

空场景 60.0030 FPS，帧时 p99 16.8 ms。本地改色 200/200。普通首页同帧样本最大 23.7 ms。[正式性能原件](../../acceptance/infrastructure/2240c9d/perf-report.json) · [1 秒视频](../../acceptance/infrastructure/2240c9d/capture/preview.mp4) · [首页逐帧计时](../../acceptance/infrastructure/2240c9d/capture/status.json)

## 无抖动同帧八通道

`db34102927fcb2d5b69400607e5c9a7c3fae090f` 为包含 D3 无抖动读回探针与 I 编码器的冻结候选。固定 SDK 安装、构建、85 项 Node、1 项 Vitest、边界、9 项 Chrome 性能、有头 WebGPU 和普通入口回归全部通过。同一运行提交已快进至 `integration`。本批新增渲染内容为隔离探针，I 编码器属于离线工具。十分钟实录的独立验收仍以 `2240c9d` 原件为准。[候选](../../acceptance/infrastructure/db34102/candidate-manifest.json) · [完整测试](../../acceptance/infrastructure/db34102/test.log)

- D3 的 `df577af` 使用固定 SDK 的 Standard Deferred，开启 GTAO 时域过滤和 `visibleSurface`，相机 AA=0。真实 WebGPU frame 8、graph 2、device 0 内，四个源附件及相机相互对应，四附件回读单次为 9.9 ms。I 从它们生成了 **480×270 的同一帧八通道**，含 RGB、深度、几何法线、实例、部件、语义、运动矢量和相机。[真实回执与原始附件](../../acceptance/infrastructure/df577af/raw/readback.json) · [八通道清单](../../acceptance/infrastructure/df577af/channels/manifest.json)
- H 复核了八个输出和七个原件的 SHA-256，执行 FFmpeg 独立解码 129,600 像素。颜色逐字节与 GPU BGRA 一致，深度与可见面覆盖一致，前景 7,158，背景 122,442。深度量化最大误差 0.343 mm，单位法线和三个 ID 归属通过，两个 ID 绑定对应隔离夹具。I 另用 OpenEXR 验证 X/Y half 运动量化值和无效标记。清单保有 `internal-evaluation-only` 及法务待确认标记。[H 复核读回](../../acceptance/infrastructure/df577af/h-check.json) · [ID 映射](../../acceptance/infrastructure/df577af/channels/id-map.json) · [EXR 核验](../../acceptance/infrastructure/df577af/channels/flow-readback.json)

| 最新候选 Chrome 测量 | 样本数 | p50 ms | p95 ms |
|---|---:|---:|---:|
| 1280×720 空场景帧间隔 | 240 | 16.7 | 16.8 |
| 独立 IndexedDB 提交 | 30 | 0.5 | 0.8 |
| 内核调度 | 300 | 0 | 0.1 |
| 配方版本复制 | 30 | 0.3 | 0.5 |
| 固定输入处理 | 240 | 0.1 | 0.2 |
| 480×270 RGB 与可见面双附件 | 8 | 9.0 | 10.4 |
| 对话回显代理 | 24 | 33.3 | 33.5 |
| 普通本地文字门框改色 | 200 | 26.2 | 30.9 |
| 同批输入回显代理 | 200 | 29.1 | 30.1 |
| 隔离 720p RGB 与相机 | 60 | 15.7 | 18.4 |
| 普通首页 720p RGB 与相机 | 30 | 20.1 | 25.2 |

空场景 60.0015 FPS，帧时 p99 16.8 ms。本地改色 200/200。普通首页同帧样本最大 25.9 ms。全通道要接入普通游戏的稳定身份映射并跑齐逐 tick 世界状态和 720p30 十分钟端到端。[正式性能原件](../../acceptance/infrastructure/db34102/perf-report.json) · [首页逐帧计时](../../acceptance/infrastructure/db34102/capture/status.json)

### 普通游戏八通道短录调试

普通首页已接入八通道采集档。H 用真实 Chrome 打开首页、进入采集档、建造小屋并按住 W。`54a3371` 的前两次四附件 GPU 读回分别为 23.9 和 24.3 ms，第 72 tick 的写入队列达到上限。`44bfff6` 以独立 Worker 转存后，读回四次，耗时 24.8–49.2 ms。首个 29,492,864 B 附件批次开始写入后 86.8 ms 仍未确认，第 34 tick 达到存储队列上限。终止前两轮均无丢固定步与页面异常，也没有产出完整八通道短片。[首次原始时序](../../acceptance/infrastructure/54a3371/full-capture/status.json) · [独立队列复测](../../acceptance/infrastructure/44bfff6/full-capture/status.json)

`54a3371` 构建、93 项 Node、1 项 Vitest、模块边界、有头 WebGPU、九项 Chrome 性能和普通 RGB 与相机回归通过。240 个 720p 空场景帧间隔记录 60.0030 FPS，p95 16.7 ms，p99 16.8 ms。200 次本地改色全部成功，提交 p50 26.2 ms、p95 29.6 ms，回显代理 p95 30.8 ms。`44bfff6` 构建、94 项 Node、1 项 Vitest 和边界通过。两批均为 H 的候选诊断。[性能原始样本](../../acceptance/infrastructure/54a3371/perf-report.json)

### 普通游戏八通道短录通过

`69f598494aa5efe8e991aaef52d3a495560e7cbd` 从普通首页进入采集档，建造小屋并按 W 移动。Chrome 158.0.8127.108 在同一 720p30 样本记录 8 帧，固定 tick 为 28、30、32、34、36、38、40、42，WebGPU 回执连续为 9–16。正常下载得到 236,012,032 B 的原始 TAR，离线编码交付 64 个八通道帧文件。八帧的相机姿态和 RGB 摘要均有变化。该短片中的建造使用本地夹具指令。[画面预览](../../acceptance/infrastructure/69f5984/full-capture/preview.mp4) · [下载校验](../../acceptance/infrastructure/69f5984/full-capture/download.json) · [逐帧清单](../../acceptance/infrastructure/69f5984/full-capture/manifest.json)

H 独立核对每帧的 GPU 回执和八通道文件摘要，实读八帧部件 ID 图，确认小屋门框墙体和过梁分别映射。H 另逐像素核对首尾帧的 RGB、深度与可见面掩码，以及运动有效性。八帧平均媒体体积经 OpenEXR ZIP 从 3,870,209 B 降为 382,047 B。原生 OpenEXR 重读后，无压缩重建的八张运动图逐字节相同。短片主要用于同帧通道验收，实际 10 分钟分片需单独验证。[独立复核](../../acceptance/infrastructure/69f5984/full-capture/h-check.json) · [压缩和原生重读](../../acceptance/infrastructure/69f5984/full-capture/compression.json)

| `69f5984` Chrome 场景 | 样本数 | p50 ms | p95 ms |
|---|---:|---:|---:|
| 四附件 GPU 读回 | 8 | 24.0 | 41.8 |
| OPFS Worker 发出到确认 | 8 | 116.7 | 165.6 |
| 1280×720 空场景帧间隔 | 240 | 16.7 | 16.7 |
| 普通本地门框改色提交 | 200 | 26.5 | 30.4 |
| 同批输入回显代理 | 200 | 29.8 | 30.4 |

采集最多积压 7 帧，待写字节峰值 206,506,496 B，在 256 MiB 短录限额内。空场景 60.0015 FPS，p99 16.8 ms。本地改色 200/200。固定 SDK 校验、构建、97 项 Node、1 项 Vitest、边界、有头 WebGPU、九项 Chrome 性能、普通入口双通道和交互回归全部通过，代码候选已合入 `integration`。正式八通道在线与离线逐帧重放、持续写盘及完整世界哈希待验。[原始写入和读回时序](../../acceptance/infrastructure/69f5984/full-capture/status.json) · [性能原件](../../acceptance/infrastructure/69f5984/perf-report.json) · [候选身份](../../acceptance/infrastructure/69f5984/candidate-manifest.json)

### 同一实录的八通道离线重放

`b2190b3` 在普通游戏入口录下小屋存档、同次玩家输入和渲染前导。前导在 tick 40 重置相机历史版本，正式八帧为 tick 44–58，每两 tick 一帧。H 在独立 Chrome 渲染实例中真实重放两次，逐帧比较。两次各八帧的 RGB、米制深度、几何法线、实例 ID、部件 ID、语义 ID、运动图文件摘要以及 JSON 相机参数均与在线一致，共 128 项对照通过。各 renderer 单独核对前导到首帧的回执连续性。[线上输入与前导](../../acceptance/infrastructure/b2190b3/full-capture-replay/pre-roll.json) · [逐通道对照](../../acceptance/infrastructure/b2190b3/full-capture-replay/readback.json)

C 的世界日志已接到普通入口。`996713a` 实际走过一个旧检查点、加层、新检查点、改色、恢复和撤销。录制开始约 253 秒后检测到固定步丢失并中止。未发布不完整日志，先保存现场与诊断。[长录中止证据](../../acceptance/infrastructure/996713a/world-episode/status.json) · [实录界面](../../acceptance/infrastructure/996713a/world-episode/recording.png)

### 十分钟世界日志与两次摘要重放通过

H 用 `b2190b3` 在单独 Chrome 会话重测。开场载入重新打开的版本 2 世界和之前保存的「开场」检查点。600.711 秒内正常录得 36,000 个连续输入 tick，并记录实际加层、保存「二层」检查点、改色、恢复「开场」、撤销恢复五笔操作。起始摘要在 tick 18，末尾在 tick 36018。两次离线分别重建持久世界与检查点，36,001 条摘要逐 tick 和录制一致。普通入口下载的 5,346,131 B 原始日志用无损 gzip 归档。[完整原始日志](../../acceptance/infrastructure/b2190b3/world-episode/world-episode.json.gz) · [逐 tick 校验结果](../../acceptance/infrastructure/b2190b3/world-episode/readback.json) · [浏览器完成界面](../../acceptance/infrastructure/b2190b3/world-episode/saved.png)

`b2190b3` 通过固定 SDK、构建、109 项 Node、1 项 Vitest、模块边界、有头 WebGPU、九项 Chrome 性能、普通入口双通道和旧档迁移。240 个空场景帧间隔为 60.0030 FPS，p95 16.7 ms、p99 16.8 ms。200 次本地改色成功，提交 p50 26.3 ms、p95 29.8 ms，输入回显代理 p95 30.8 ms。代码和证据已合流。本次长录摘要覆盖持久世界与检查点，Rapier 运动全量状态和 18,000 帧媒体分片待验。[旧档迁移](../../acceptance/infrastructure/b2190b3/world-episode/storage-readback.json) · [性能原始样本](../../acceptance/infrastructure/b2190b3/perf-report.json)

### 玩家运动轨迹和直接分片合流

`83bdd99` 接入 C 的可选轨迹契约、D2 的 EWPS v1 和 I 的流式 WebDataset 写入。H 重新执行 D2 定向测试 6/6。隔离原生 Rapier 精确核对玩家运动状态，包含采用实际 `-0` 的数值比较，修改一个鼠标输入后定位到首个分歧 tick 和字段。输入和世界记录的普通入口均沿用现有数据格式。[D2 报告](D2.md) · [普通 Chrome 控制器回归](../../acceptance/infrastructure/83bdd99/fixed/readback.json)

I 的逐帧管线使用已有真机短录复核，同一批输出对应的 40 个源附件摘要和 64 个八通道摘要一致。WDS 支持按真实绝对 tick 核对权威世界，并在清单明确记录物理和完整在线与离线像素核验的状态。经过固定 SDK、构建、116 项 Node、1 项 Vitest、模块边界、有头 WebGPU 和九项性能，普通游戏控制、八帧短录均通过。空场景测得 60.0030 FPS，帧时 p95 16.7 ms、p99 16.8 ms。改色 200/200，提交 p50 26.1 ms、p95 29.3 ms，回显代理 p95 30.5 ms。[真实原件编码复核](../../acceptance/infrastructure/83bdd99/stream-69f5984.json) · [性能原件](../../acceptance/infrastructure/83bdd99/perf-report.json) · [候选身份](../../acceptance/infrastructure/83bdd99/candidate-manifest.json)

### 真实旅程的 30 帧与 120 帧 WebDataset 试跑

H 运行 `9ab271226486331f06b9eb61f6f521b5fcae457b` 导出驱动，使用 `b2190b3` 原实录与相同冻结游戏 stage。30 帧在 12.354 秒内写一片，120 帧在 47.724 秒内写四片，包含版本 2–6 和旅程记录的五笔事务边界。H 独立解包，核对绝对 tick、帧版本、八个媒体摘要、实际 GPU 回执及源文件的 36,001 条权威摘要。120 帧媒体总量 25,614,928 B。清单标注 `internal-evaluation-only`、D-29 法务待确认，以及全长物理和在线帧的核验状态。[30 帧复核](../../acceptance/infrastructure/b2190b3/webdataset-pilots/wds-pilot-30-check.json) · [120 帧复核](../../acceptance/infrastructure/b2190b3/webdataset-pilots/wds-pilot-120-check.json) · [试跑原始时序](../../acceptance/infrastructure/b2190b3/webdataset-pilots/wds-pilot-120.log)

完整导出已从同一输入启动，目标 tick 20–36018，720p30 共 18,000 帧。启动时本地可用空间约 56 GiB。按 120 帧试跑约需两小时。完成条件为完整分片目录成功发布且所有帧通过 H 独立解包校验。

完整导出前四片写完后，H 将其中前 120 帧与单独试跑再次逐帧核对。跨两次离线渲染，840 个像素通道摘要和 120 组相机参数一致，包含前五笔有效操作。[两次独立渲染对照](../../acceptance/infrastructure/b2190b3/webdataset-pilots/wds-long-prefix-vs-pilot.json)

### 格点结构编译和运动轨迹归档候选

`d3c8025` 通过构建、137 项 Node、1 项 Vitest 和模块边界。真实 Chrome 禁用 GPU 的服务验收在实际游戏模块清单取得 D1 的 `lgg-compiler@1`，Worker 将原创半开格点盒与切口编译成 3 个压缩 `fillBox`，按世界版本 7 锁定，非法材质返回 `INVALID_INPUT`。同一 Chrome 的真实 IndexedDB 事务成功保存两个归档部件；随后第二部件重名导致整组回滚，第一部件未留存，已有数据可读。E2 的 64 模块候选在 Chrome 合成输入测 100 次，解析 p50 0.1 ms、p95 0.2 ms。[模块 Worker 与原子存档](../../acceptance/infrastructure/d3c8025/module-services/readback.json) · [解析时延样本](../../acceptance/infrastructure/d3c8025/e2-grid-perf.json)

普通入口已接入玩家运动轨迹与世界日志成组保存，并进入实际记录。与全量离线渲染并发时，长录约 1.23 秒触发固定步丢失，中止且未发布归档。后续独立 GPU 环境复验此录制，记录丢步时的固定步、帧时间和可见状态。真实模型成功调用仍为 0。[并行长录诊断](../../acceptance/infrastructure/d3c8025/world-with-player-trace/status.json)

### 本地快道和模型回执联合候选

`0e19161` 将普通入口的显式「本地快道」接到 E1 的 `router@1`。公共服务对 6,326 个已有输入与旧解析结果逐条一致，实际 Chrome 建造与移动通过，同候选还复验了 D1 Worker 和 C IndexedDB 原子归档。151 项 Node、1 项 Vitest、固定 SDK 构建、架构边界、有头 WebGPU、11 项正式 Chrome 性能、正常交互和 30 帧双通道都通过。200 次普通门框改色提交 p50 25.9 ms、p95 28.7 ms，回显代理 p95 29.7 ms；240 个空场景帧间隔为 60.0030 FPS，p95 和 p99 均 16.8 ms。[路由等值对照](../../acceptance/infrastructure/0e19161/router-legacy-equivalence.json) · [正常玩家交互](../../acceptance/infrastructure/0e19161/interaction/readback.json) · [性能原始样本](../../acceptance/infrastructure/0e19161/perf-report.json)

E2 的成功回执可带同一次、已验证路由的 Codex 原文，H 把可用原文接到持久事务日志。对应的正向断言由侧车和客户端夹具验证。普通入口选「真实模型」再次取到 `MODEL_PLAN_NOT_CONFIGURED`，世界版本保持 0、没有启动付费请求。D1 编译器和 E2 结构候选仍需共同接入世界发布。[真实入口缺配置回执](../../acceptance/infrastructure/0e19161/model-unconfigured/readback.json) · [实际 Worker 与存档](../../acceptance/infrastructure/0e19161/module-services/readback.json)

### 固定步格点发布、周期规则与守恒水场

`b624391` 的真实 Chrome 服务验收把实际 D1 Worker 的三条盒差分交给 C，并在 `admit` 发布。世界版本 7→8，生成一个区块差分与 16 个填充格，旧快照仍为空。再次使用同一个句柄返回 `PUBLISH_REJECTED`。J 的周期规则两次重放核对 241 个摘要；F 的整型水场两次重放核对 91 个摘要，并分别验证顺序、边界和资源上限。J 的规则输出和 F 的水域仍在服务接线阶段。[真实格点发布](../../acceptance/infrastructure/b624391/module-services/readback.json) · [J 报告](J.md) · [F 报告](F.md)

固定 SDK、构建、171 项 Node、1 项 Vitest、边界、有头 WebGPU、13 项正式 Chrome 性能与普通玩家交互通过。此次与长档离线输出并行。空场景 60.0030 FPS，帧时 p95/p99 为 16.7/16.8 ms。200 次本地改色成功，提交 p50/p95 30.4/55.5 ms，回显代理 p95 29.9 ms。300 个规则调度样本 p95 0.1 ms，240 个水量输运样本 p95 0.2 ms。[性能原始样本](../../acceptance/infrastructure/b624391/perf-report.json) · [普通交互](../../acceptance/infrastructure/b624391/interaction/readback.json)

### 公共规则和水域服务的游戏装配

`f56e291` 游戏清单安装了 C `chunk-patch@1`、J `rules@1` 与 F `field@1`。真实 Chrome 启动同一清单并在试验里走一个固定步，两个按反序配置的周期规则按 ID 顺序出现。闭域水量保持 8 单位，其中 2 单位进入邻格，深度为 0.25 m。无效读取保留调用者对象。G1 原创对局时钟与计分通过独立固定步测试与性能场景，实际游戏模式入口待验。[公开服务读回](../../acceptance/infrastructure/f56e291/module-services/readback.json) · [G1 报告](G1.md)

安装、固定 SDK 构建、182 项 Node、1 项 Vitest、边界、有头 WebGPU、14 项 Chrome 性能及普通入口双通道回归通过。200 次本地改色提交 p50/p95 25.6/28.5 ms，回显代理 p95 30.4 ms。空场景 60.0030 FPS，帧时 p95/p99 为 16.7/16.8 ms。240 次水场样本 p95 0.2 ms，300 次规则样本 p95 0.1 ms。G1 的 Chrome 采样达到门槛，计时分辨率显示 p95 为 0 ms，独立 Node 样本 p95 0.003417 ms。[正式门禁样本](../../acceptance/infrastructure/f56e291/perf-report.json) · [运行候选](../../acceptance/infrastructure/f56e291/candidate-manifest.json)

### M5 与 Owner 待办

索引覆盖 90 项、13 组，有 14 项体素侧局部实现或诊断记录，正式判定仍为 0。16 份工作单报告已归档。精确复制原版游戏的专有内容和关卡超出本次可执行范围。原创通用能力仍按实际范围继续验证。[覆盖与证据索引](../../acceptance/report/index.html)

- 最后反查发现 UE 5.8.4 已有 Mac 可执行编辑器，arm64 与 x86_64 架构齐全，安装路径为 `/Users/Shared/Epic Games/UE_5.8`。原版当前本地 HEAD `a4b6489`，固定提交 `537c21c` 的 Git 对象仍缺失。`elsewhere-assets` 未初始化，目录内无素材。因此没有做指定版本的原版启动测试。[最终只读反查](../../acceptance/infrastructure/9b07462/original-ue-readiness.json)
- 需要 owner 提供固定原版的可读副本及固定素材版本的读权限，并在本机启用已授权的 MIMI Codex 会话和模型配置。普通模型入口最后实测为 `MODEL_PLAN_NOT_CONFIGURED`、世界无提交，末尾复查两项 MIMI 环境仍未设置，实际成功调用 0。D-29 法务待确认，相关数据限内部试用。[模型路线读回](../../acceptance/infrastructure/0e19161/model-unconfigured/readback.json)

### 原创格点装配性能与签收总表

`8346f7c` 汇入 G2，H 在 G2 工作树独立复跑 8 项装配测试并核对三份 Node 原始样本。真实 Chrome 的 8,192 格预检测 160 次，p50 0.9 ms、p95 1.1 ms、p99 1.2 ms，低于 4 ms 的局部预算。该测量覆盖装配占格、连通和质量，玩家界面、碰撞发布和关联原版旅程仍未验证。190 项 Node、1 项 Vitest、边界、有头 WebGPU、15 项 Chrome 性能、普通入口角色交互与 30 帧 RGB/相机通过。[时延和帧率总表](H-performance.md) · [G2 报告](G2.md)

### 90 项原版复采索引

O 提供 13 组 90 个唯一 AC 的原版场景、机位、证据等级和缺口。H 对照两份源文档逐行检查 90 个 ID，复算 14 份本地历史材料的 SHA-256。报告页按项显示这些复采依据。八张历史 Chrome 正常入口截图与一张注入回执夹具的来源分开登记。本轮完整原版包为 0/90，历史资料提供复采用的参照，能力继续待签收。[原版场景与证据索引](../parity/scene-map.md) · [O 报告](O.md)

### 原创关卡名册和数据完整性校验

`5be2b16` 汇入 W。H 独立复跑七项定向测试并核对两份原始样本。真实 Chrome 对 256 个压缩盒、256 个区块和 1,048,576 次格写的上限记录 160 个样本，场景准备 p50 0.8 ms、p95 1.1 ms。安装、构建、197 项 Node、1 项 Vitest、边界、有头 WebGPU、16 项 Chrome 性能、角色交互及 30 帧双通道通过。工作单报告已齐 16 份。关卡只有名册和压缩补丁准备，玩家入口与原版配对待接。[W 报告](W.md) · [原始性能](../../acceptance/infrastructure/5be2b16/perf-report.json)

H 的 WebDataset 校验命令读取固定游戏候选的原始日志和实际分片，核对八通道尺寸、逐帧摘要、GPU 回执连续性、相机、世界修订、输入、事务及 D-29 清单。在已归档的 30 帧和 120 帧实跑通过，将 30 帧副本的相机摘要改一位后正确拒绝。[校验器](../../tools/parity/report/verify-world-export.ts) · [30 帧复核](../../acceptance/infrastructure/b2190b3/webdataset-pilots/wds-pilot-30-ts-check.json)

### 同源网格、碰撞和 1080p 门禁

`759d619` 汇入 C 的下一世界快照冷读与取消，以及 W 的只读关卡公共契约。199 项 Node、1 项 Vitest、架构边界、固定 SDK 构建、有头 WebGPU、正常模块清单诊断通过。[实际模块清单](../../acceptance/infrastructure/759d619/module-services/readback.json)

`111bdb0` 汇入 D3。H 在真实 Chrome 用原创双区块墙做一次固定步提交。D1 Worker 出压缩盒，C 提供隔离下一快照，D3 Worker 由相同版本生成两份网格和碰撞。原生 WebGPU 两个几何回执均为帧 2，Rapier 角色由 z=6.5 m 穿过开口到 z=1.609 m，沿墙横移到 x=1.963 m，再朝实墙走时停在 z=2.760 m。取消句柄无法读取或发布，旧快照仍空。首轮 12 个失效区块全部派发，Worker 合计 129.2 ms。改为仅派发有旧或新几何的两个区块后，准备合计 23.4 ms，固定步内入队与交换指针为 0.2 ms。真实 Rapier 在下一次引擎 step 消化队列，两轮均在此后查验画面和碰撞。普通入口的耐久确认时序和性能分位数仍待实测。[首次原件](../../acceptance/infrastructure/111bdb0/chunk-admission/all-dirty.json) · [过滤后原件](../../acceptance/infrastructure/111bdb0/chunk-admission/occupied.json)

206 项 Node、1 项 Vitest、边界、有头 WebGPU、17 项正式 Chrome 性能与普通交互通过。仅变更探针画布尺寸的 1080p WebGPU 空场景复测 240 次，60.0030 FPS，帧时 p95/p99 均为 16.8 ms。[时延与帧率总表](H-performance.md)

### 结构建议协议与真实模型状态

`250573b` 联合 C 第 1.21 版契约和 E2 的 MIMI 协议。现有正规侧车可在显式协商后同时传回结构粗计划、模块和同一回合原文。H 跑通 218 项 Node、1 项 Vitest、边界、固定 SDK、有头 WebGPU、17 项 Chrome 性能与普通入口 30 帧双通道。真实 Chrome 解析合成的 64 模块严格回执 100 次，p50/p95 为 0.2/0.3 ms。模型回合使用本地进程夹具验真，实际 Codex 成功样本为 0。普通入口默认使用现有协议，耐久结构与正式网格接入前不会打开新能力协商。[正式原样](../../acceptance/infrastructure/250573b/perf-report.json) · [E2 报告](E2.md)

### 结构耐久存档独立验收

`e13cb2f` 汇入 C 的正式 `stored-structures@1` 服务和 `chunk-surface@1` 公共契约。H 用同一候选的真实 Chrome 和 IndexedDB 复跑，结构与旧房屋共用撤销顺序，旧栈越序写入失败，真实恢复检查点与撤销恢复可在关闭和重开后读回，旧档仍续读。30 次旧房屋持久确认 p50 1.2 ms、p95 2.2 ms。222 Node、1 Vitest、固定 SDK、边界和有头 WebGPU 通过。该场景以直接服务夹具驱动，普通玩家提交结构和渲染恢复还在装配。[集成复核](../../acceptance/infrastructure/e13cb2f/C-idb-store.json) · [C 单隔离读回](../../acceptance/infrastructure/e13cb2f/structures-cpu.json)

### 十分钟 720p30 八通道完整导出

使用 `b2190b3d3f9f890c99d7b322290b833bf00491ff` 的十分钟真实游玩和五笔操作原始日志，I 冻结的 `9ab2712` Chrome 驱动完成离线渲染。18,000 帧对应 tick 20–36018。目录含 563 个 WebDataset 分片和 3,491,875,304 B 媒体。导出总耗时 7,550.44 秒。H 独立解包全部分片，重新核对 144,000 个 RGB、深度、法线、实例、部件、语义、运动与相机通道记录。七个像素通道的尺寸及摘要正确，逐帧相机参数和世界版本正确，四个原始 GPU 读回同属各自帧。归档内 36,000 条固定输入、36,001 条权威摘要、完整事务和回执均与实录一致。[分片索引](../../acceptance/infrastructure/b2190b3/webdataset-full/index.json) · [清单](../../acceptance/infrastructure/b2190b3/webdataset-full/manifest.json) · [独立全量校验](../../acceptance/infrastructure/b2190b3/webdataset-full/wds-18000-check.json) · [完整导出日志](../../acceptance/infrastructure/b2190b3/webdataset-full/wds-18000.log)

实际 TAR 分片保存在本机工作树 `test-results/H/b2190b3/wds-18000/`。完整导出证明范围为持久世界和输入的离线八通道。此前同次在线短录与两次离线的八帧八通道逐帧一致；完整在线十分钟像素对齐及全物理状态仍需另外验证。此次原日志走显式本地路径，清单保留模型字段为空。D-29 为内部试用与法务待确认。[在线短片对照](../../acceptance/infrastructure/b2190b3/full-capture-replay/readback.json)

### 游戏清单的区块预备公开入口

`47fde26` 装配 D3 的 `chunk-surface@1`。H 在固定候选的真实 Chrome 从游戏模块清单读取 D1 Worker、C 冷快照和 D3 服务。返回顺序与请求一致，缺块无网格与碰撞；有块返回 copper 网格和三个碰撞盒。两者均标记预备版本 8，当前权威世界仍为版本 7，取消成功。修复 H 门禁补充脚本的一处 TypeScript 类型推断后，构建、228 项 Node、1 项 Vitest、边界、有头 WebGPU和实际游戏服务诊断均通过。[公共接线读回](../../acceptance/infrastructure/47fde26/module-services/readback.json)

### 十分钟同次实录的两次 Rapier 重放

在独占机器的真实 Chrome 中，`47fde26` 从普通入口记录 600.722 秒。36,000 个输入 tick 覆盖 20–36019，含移动、加层、保存检查点、门色修改、恢复和撤销恢复。游戏正常下载世界日志和同次 EWPS 原件，两者由 IndexedDB 成组保存。两次独立权威世界重放各与录制的 36,001 条摘要一致。两次实际原生 Rapier 重放各比对 tick 19–36019 的 36,001 条玩家运动轨迹。位置、朝向、落地、速度等字段一致，完整 EWPS 字节摘要也与在线记录相同，最终世界版本为 6。[普通入口读回](../../acceptance/infrastructure/47fde26/player-world/recording-readback.json) · [两次实机重放](../../acceptance/infrastructure/47fde26/player-world/replay-readback.json) · [游戏保存画面](../../acceptance/infrastructure/47fde26/player-world/saved.png)

两份源文件已无损压缩，可回取原始字节。该次证明覆盖当前草原、小屋和玩家原生运动，来自与先前完整 WebDataset 不同的一次实际游玩。[世界日志原件](../../acceptance/infrastructure/47fde26/player-world/world-episode.json.gz) · [玩家轨迹原件](../../acceptance/infrastructure/47fde26/player-world/player-state.ewps.gz)

I 的 `d02e100` 在相同 `47fde26` 固定候选试导 30 帧，实际 Chrome 耗时 12.375 秒。H 从首片解包，核对完整 EWPS 和原生双重放报告原件，字节均与下载和 H 签收报告相同。清单绑定候选、SDK、完整世界日志摘要及 36,001 行玩家运动证明。全物理和在线十分钟像素保持待验。[含真实运动证据的分片清单](../../acceptance/infrastructure/47fde26/wds-with-player-30/manifest.json) · [独立原件复核](../../acceptance/infrastructure/47fde26/wds-with-player-30/readback.json)

### 关卡公共名册与版本准备

`e5dc021` 的游戏清单装配 W `level@1`。真实 Chrome 读出原创碎石庭院 `gravel-court@1`，按宿主版本 13 准备五个压缩盒。缺少版本返回 `NOT_FOUND`，缺运行依赖返回 `MISSING_DEPENDENCY`，整个过程只读。160 个真实 Chrome 最大容量样本经公共注册服务准备 p50 0.8 ms、p95 1.1 ms。233 Node、1 Vitest、边界、固定 SDK、有头 WebGPU、17 个性能场景、玩家交互和 30 帧双通道通过。普通关卡切换和原版 WB 验收仍待完成。[游戏服务读回](../../acceptance/infrastructure/e5dc021/module-services/readback.json) · [正式性能原样](../../acceptance/infrastructure/e5dc021/perf-report.json)

### 同源结构图层的原生接纳与耐久验证

`9b07462` 的隔离真实 Chrome 独立走过 D1 Worker 编译 → C 下一世界快照 → D3 WebGPU 和 Rapier 原生确认 → C IndexedDB。原生确认之前存档保持前一版本。原创两区块先首建、再换一个区块的材质，最后恢复空检查点，耐久版本为 1、2、3，每步均重新打开数据库核对完整结构。两次有网格的真实回执分别同 WebGPU 帧 4、6，恢复后两个原生碰撞形状和实体均移除。独立冷准备各一批，21.5、12.2、0.1 ms。前两次由宿主各绘制一张旧场景帧推进 SDK 管线。该路径来自可复现诊断，普通玩家的真实模型创作和相同存档恢复仍有接线与验收工作。[实读回执](../../acceptance/infrastructure/9b07462/native-admission/native-durable-readback.json) · [验收脚本](../../acceptance/infrastructure/9b07462/native-admission/native-durable-run.ts)

`9b07462` 通过固定 SDK 校验、`npm ci`、构建、235 项 Node 测试、1 项 Vitest、架构边界和有头 WebGPU。真实 Chrome 17 项正式性能、游戏清单服务、正常玩家交互、30 帧 RGB 与相机配对通过。本轮本地改色 200/200，p50、p95 为 25.5、30.8 ms。720p 空场景 60.0030 FPS，帧时 p95/p99 均为 16.8 ms。[时延原件](../../acceptance/infrastructure/9b07462/perf-report.json) · [正常交互](../../acceptance/infrastructure/9b07462/interaction/readback.json) · [采集回归](../../acceptance/infrastructure/9b07462/capture/readback.json)

### 结构编辑的普通玩家入口

`e2fbb61` 的真实 Chrome 通过普通文本框和结构协议创建石墙、重开、恢复空检查点、撤销恢复、再撤销原处结构。石墙重开后稳定挡住正常移动，角色停在 z=0.490 m，恢复空地后穿过原处到 z=−1.040 m。与当前角色占用重叠的规划被拒绝，世界保持版本 0。E2 以明确标注的本地 HTTP 回执夹具验证这条路径。产品的正常真实模型请求仍实际返回 `MODEL_PLAN_NOT_CONFIGURED`，真实 Codex 成功 0。逐模块演出与动态澄清待验。[结构入口证据](../../acceptance/infrastructure/e2fbb61/structure-entry/readback.json) · [存档重开时的实墙](../../acceptance/infrastructure/e2fbb61/structure-entry/02-blocked-after-reopen.png) · [真实模型入口缺配置](../../acceptance/infrastructure/e2fbb61/model-unconfigured/readback.json)

固定 SDK 构建、239 项 Node、1 项 Vitest、边界、有头 WebGPU、17 个正式 Chrome 性能场景、普通玩家交互、两版正常入口的旧存档迁移和 30 帧采集通过。普通门框改色 200/200，p50/p95 为 26.4/30.7 ms。720p 空场景 60.0030 FPS，帧时 p95/p99 为 16.7/16.8 ms。[性能原件](../../acceptance/infrastructure/e2fbb61/perf-report.json) · [旧存档正常迁移](../../acceptance/infrastructure/e2fbb61/storage/readback.json)

普通入口的同一次十分钟游玩耗时 600.313 秒，包含四次已保存的结构事务，记录 36,000 个输入和 36,001 条世界摘要。两次实际 Rapier 离线重放均逐项匹配该次在线记录的 36,001 条玩家状态，最终持久版本为 4。压缩归档解包后与两个原始下载逐字节相同。[实录读回及原件](../../acceptance/infrastructure/e2fbb61/structure-episode/recording-readback.json) · [原生双重放](../../acceptance/infrastructure/e2fbb61/structure-episode/native-replay-readback.json)

I 的 `8482788` 从这次实录导出 60 个 720p30 帧。独立解包核对两个分片内 480 个通道记录、邻接绘制回执、两次用于准备原生结构的额外实际绘制以及全部五个持久版本。TAR 原件位于 `test-results/H/e2fbb61/wds-with-structures/`。证据覆盖结构编辑的八通道短片与完整实录的世界及玩家重放。长片八通道沿用 `b2190b3`，本片的在线八通道与离线逐帧对比仍待验。D-29 清单为内部试用。[媒体独立复核](../../acceptance/infrastructure/e2fbb61/structure-episode/webdataset-readback.json) · [分片清单](../../acceptance/infrastructure/e2fbb61/structure-episode/manifest.json) · [离线实墙](../../acceptance/infrastructure/e2fbb61/structure-episode/offline-with-wall.png) · [离线恢复](../../acceptance/infrastructure/e2fbb61/structure-episode/offline-restored-field.png)

### 固定步施工演出服务合流

`a574399` 联合 I 结构回放、C 的 `presenter@1` 和 E1 的固定步演出。H 在实际 Chrome 从正常游戏模块配置读取公开 token，验证底层模块先长、上层模块等待，以及取消释放且未进入接纳。CPU 预排程 200 样本 p50/p95 0.05000/0.06875 ms，固定生长 3,600 样本 p50/p95 0/0.00625 ms。252 Node、1 Vitest、边界、真实有头 WebGPU、18 项正式性能、普通角色互动、30 帧采集与结构存档回归全过。下一阶段接入普通命令流程的原生可见粗框、生长、跳过和取消。当前模型来源与原版对照缺口见前节。[实际 Chrome 模块读回](../../acceptance/infrastructure/a574399/module-services/readback.json) · [性能总表](H-performance.md) · [正式门禁](../../acceptance/infrastructure/a574399/full-ci.log)

### 普通入口的粗框、生长、取消与跳过

`b774ea8` 从普通文字框收到石门廊夹具回执，D1 一次编译的实心盒同时供 D3 预览与 C 持久事务。H 在 Chrome 看到同锚点粗框和从固定底面生长的柱脚。点击取消后画布 PNG 与同机位基线逐字节一致，重开保持版本 0。预览中断网没有写入。按 Esc 后一次提交到版本 1，整件撤销到版本 2。本次从点击发送一轮到见粗框 226.4 ms，从 Esc 到持久版本可见 305.3 ms，各 1 个夹具样本。真实 Codex 成功仍为 0。先前的绘制未完成与粗框停留过短问题分别保留原样，当前就绪取自实际原生绘制回执，并在固定步保留粗框。[普通入口读回](../../acceptance/infrastructure/b774ea8/preview-ui/readback.json) · [粗框](../../acceptance/infrastructure/b774ea8/preview-ui/01-coarse.png) · [逐段显露](../../acceptance/infrastructure/b774ea8/preview-ui/02-growth.png) · [取消后的画布](../../acceptance/infrastructure/b774ea8/preview-ui/03-cancelled.png)

固定 SDK 构建、259 Node、1 Vitest、边界、普通角色交互、结构完整演出和重开、30 帧双通道通过。有头空场景 120.0300 FPS，p95/p99 9.8/10.2 ms。无头正式空场景的两次 240 样本记录为 59.0174 和 59.5061 FPS，p95/p99 均为 16.7/16.8 ms，其余 17 项正式 Chrome 性能通过。这个冻结候选当时留在 `wo/H`。B 后续在有头 Chrome 使用同一正式场景和相同门槛取得 119.504 FPS。瞬态演出尚需写入可回放记录，正式对照仍待 90 项成对验收。[正式性能](../../acceptance/infrastructure/b774ea8/perf-report.json) · [独立空场景原样](../../acceptance/infrastructure/b774ea8/B-empty-isolated.json) · [有头同场景正式复测](../../runtime/evidence/w0/frame-pacing/b774ea8-headed.json)

### 默认真实规划、取消与持久体素上的安全出生

`2094372` 从普通入口默认发送 Codex 规划。实测未配置返回 HTTP 503 和 `MODEL_PLAN_NOT_CONFIGURED`，世界停在版本 0。用本地规划回执夹具从同一入口点击取消，Chrome 读回 `net::ERR_ABORTED`，世界仍为版本 0。E2 的同编号多读者和最后读者断线回归用真实本地 HTTP 与明确标注的进程夹具验证。真实 Codex 成功仍为 0，服务提供方计费与终止时刻待授权后核对。[默认入口回执](../../acceptance/infrastructure/2094372/model-unconfigured/readback.json) · [正常取消读回](../../acceptance/infrastructure/2094372/planning-cancel/readback.json) · [E2 报告](E2.md)

在真实 Chrome 保存了占住固定出生点的石台。两次重开均落在同一个屋顶坐标 `(0.125, 2.540039, 6.5)`，普通行走时原生胶囊接触屋顶，保存结构和两个原生区块仍在。初版重开失败原因是固定 SDK 的体素重叠有交叠确认但缺接触见证。H 仅把这项零位移证据解释为净空查询不完整并跳过该候选，移动支撑仍须取真实原生回执。I 的离线宿主接入相同的初始快照钩子，瞬态伴随记录通过合成校验；新施工演出的在线几何与单独合成 RGB 尚待真机同帧验证。[重开读回](../../acceptance/infrastructure/2094372/safe-spawn/readback.json) · [屋顶截图](../../acceptance/infrastructure/2094372/safe-spawn/01-safe-reopen.png) · [修复前实际失败](../../acceptance/infrastructure/2094372/diagnostics/before-native-overlap-fix.json)

只读复查确认正在运行的 UE 5.8.4 载入了 elsewhere-ue 项目模块和 `Prairie.umap`。本地 checkout 为 `a4b6489`，锁定提交 `537c21c` 的 Git 对象仍缺失，`elsewhere-assets` 对应子模块尚未初始化。这份运行证明用于未锁定环境诊断。所需的锁定源码和素材、真实 MIMI 配置以及 D-29 法务确认仍登记为 owner 待办。[实际进程](../../acceptance/infrastructure/2094372/original-readiness/process.txt) · [已打开的项目文件](../../acceptance/infrastructure/2094372/original-readiness/open-project-files.txt) · [锁定对象查询](../../acceptance/infrastructure/2094372/original-readiness/pinned-object.txt)

本次固定 SDK 安装、构建、273 Node、1 Vitest 和边界通过。实际有头 Chrome 的 18 项正式性能全部达标，720p 空场景 119.934 FPS，p95/p99 为 9.6/10.1 ms。本地门框快道 200/200，p50/p95 为 16.4/20.8 ms。普通角色互动、30 帧双通道、结构重开、检查点和 v1 至 v2 的正常存档迁移均通过。90 项中已有 16 项体素局部证据，正式对等 0 项，90 项待成对签收。[正式性能总表](H-performance.md) · [旧存档迁移](../../acceptance/infrastructure/2094372/storage/readback.json) · [暗色对照页](../../acceptance/report/index.html)

本候选另一次普通游戏的 720p30 八帧在线短录，与两个独立离线渲染实例分别逐帧对照。七个像素通道及逐帧相机共 128 次对照全部相同。实际 TAR 保存在 `test-results/H/2094372/`，其摘要和前导回执已归档。范围为已有小屋和真实玩家移动，施工演出期间的瞬态条件仍在接入。[八通道原件摘要和双重放](../../acceptance/infrastructure/2094372/full-capture-replay/readback.json)

### 全景与固定步相机档

`369054a` 在真实 Chrome 普通入口按 F6 进入全景，前推镜头 4.667 米，滚轮将水平视场角从 90° 调至 86°，角色位置保持。退出后画布与进入前逐像素相同，重新进入保留视场角，退出后角色继续正常行走。实际 45 条输入包含四次 F6 和一次滚轮，EWPI v2 编解码逐值相等。普通走、跳、转向另外回读 74 条输入。C 的 v1 兼容验证复查历史十分钟档，36,000 条输入及 36,001 条世界摘要一致。[普通入口读回](../../acceptance/infrastructure/369054a/overview/readback.json) · [全景画布](../../acceptance/infrastructure/369054a/overview/03-panned-and-zoomed.png) · [C 兼容报告](C.md)

在真实小屋场景启用 F6、滚轮缩放并移动全景镜头。普通采集入口生成 720p30 八帧在线八通道。两次独立离线实例复用游戏相机，前导高度一致，32–46 tick 内 128 次通道和相机比较全部相同。固定 SDK 构建、286 项 Node、1 项 Vitest、边界和有头 Chrome 19 个正式性能全过。全景控制每批 16 个固定步与相机读取，200 批 p95 0.100 ms。正式配对仍待 90 项，体素局部证据 17 项。[全景八通道双重放](../../acceptance/infrastructure/369054a/overview-capture-replay/readback.json) · [有头 Chrome 原样](../../acceptance/infrastructure/369054a/perf-headed.json)

### 普通施工的十分钟固定步视觉记录

`49bdb26` 的普通游戏入口同次保存世界、玩家运动和施工伴随记录。首轮无头 Chrome 因固定步丢失中止。相同冻结候选改用实际有头 Chrome 后完成 600.364 秒录制，日志覆盖 tick 14–36013，含 36,000 条输入和 36,001 条权威摘要。两次离线 Rapier 回放逐项匹配同次实录的 36,001 条玩家采样，最终世界版本为 4。真实模型成功仍为 0，录制用实际 UI 和明确标注的本地回执夹具。[首轮失败](../../acceptance/infrastructure/49bdb26/construction-episode/headless-dropped-step.log) · [成功实录](../../acceptance/infrastructure/49bdb26/construction-episode/readback.json) · [两次原生回放](../../acceptance/infrastructure/49bdb26/construction-episode/native-replay.json)

同次 `construction-presentation.json` 用原始世界日志 SHA-256 绑定版本和绝对 tick。取消运行保存 48 个固定槽且无同编号权威事务，完成运行保存 379 个固定槽，最终同编号在 tick 449 一次提交。D3 先在 480×270 隔离场景确认原生几何可供同源 RGB、深度、法线、可见面与运动，H 核对五份附件摘要。固定 SDK、289 项 Node、1 项 Vitest、边界、19 个有头 Chrome 正式性能、普通施工与结构存档回归均通过。[施工伴随原件](../../acceptance/infrastructure/49bdb26/construction-episode/construction-presentation.json) · [D3 真机附件](../../acceptance/infrastructure/49bdb26/d3-native/readback.json) · [性能原样](../../acceptance/infrastructure/49bdb26/perf-headed.json)

I 从同一次实录离线导出 250 帧 720p30 干净 RGB、深度、法线、实例、部件、语义、运动及相机，含 8 片 WebDataset。H 独立解包核对全部 2,000 条通道记录、五个持久版本及附带的世界原件和 EWPS 证据，并解码逐帧部件 ID。取消前识别到临时几何 15 帧，完整施工识别到 183 帧。临时部件只在对应运行及已显露的固定槽出现。清单标注 D-29 内部试用。真实 TAR 在 `test-results/H/49bdb26/wds-construction/`。本段验证了实际施工轨迹的离线干净八通道，普通入口施工期间的在线干净像素仍待同帧对照。[独立全帧复核](../../acceptance/infrastructure/49bdb26/construction-episode/webdataset-readback.json) · [分片清单](../../acceptance/infrastructure/49bdb26/construction-episode/wds-manifest.json) · [正式接纳前](../../acceptance/infrastructure/49bdb26/construction-episode/finished-before-admit.png) · [正式接纳后](../../acceptance/infrastructure/49bdb26/construction-episode/durable-after-admit.png)

## 关卡选择与独立存档

`7a2f387` 的普通玩家下拉入口实际进入草原和原创碎石庭院。A 档的建造与命名检查点恢复成功，B 档保持版本 0 并独立保存自己的检查点。一次目标素材返回 503 后玩家留在原 A 档，重新选择便进入 B 档。页面重开后仍能从正常入口选中原存档。F6 全景、滚轮、场景切换后回玩家镜头并重置缩放均经过真实 Chrome 回归。固定 SDK、300 项 Node、1 项 Vitest、边界及 19 项有头 Chrome 正式性能通过，v1 旧存档迁移后的最终版本为 6。[实景读回](../../acceptance/infrastructure/7a2f387/levels/readback.json) · [旧档证据](../../acceptance/infrastructure/7a2f387/storage/readback.json) · [全景证据](../../acceptance/infrastructure/7a2f387/overview/readback.json) · [构建原样](../../acceptance/infrastructure/7a2f387/full-ci.log)

原庭院出生点在原生区块接缝上。固定 SDK 的向下扫掠返回缺少接触证据，D2 按候选拒绝后由固定顺序搜索，重复选择实际有支撑、初始和落定胶囊都净空的 `[-0.5, 0.5400390625, 2]`。另四次普通入口切换读回为 1.294–1.842 秒。WB-01 和 WB-05 更新为体素侧局部证据。90 项中共 19 项有体素侧记录，正式判定全为 0，90 项待签收。[Rapier 原始查询](../../acceptance/infrastructure/7a2f387/spawn-native/actual-rapier.json) · [复验](../../acceptance/infrastructure/7a2f387/spawn-native/safe-fallback.json) · [90 项报告](../../acceptance/report/index.html)

## 普通采集档的施工八通道对照

`9d2792e` 在真实 Chrome 的普通采集档用文字提交石墙建造，在逐段施工时点击「采集 8 帧」。规划回包来自本地测试夹具。原生施工几何只在捕获场景的标准不透明通道中显露，采集未写权威世界。8 帧从固定 tick 74 到 88，彼此间隔两步。部件 ID 解码确认临时几何每帧有 7,293–8,997 个像素。两次独立浏览器用相同输入、相机预滚和施工固定步读回重新渲染，RGB、深度、法线、实例、部件、语义、运动和相机共 128 项逐帧核对一致，稳定 ID 清单摘要也一致。在线原始 TAR 为 236,003,840 字节，保留于 `test-results/H/9d2792e/construction-online/`。[在线与离线读回](../../acceptance/infrastructure/9d2792e/construction/replay-readback.json) · [末帧 RGB](../../acceptance/infrastructure/9d2792e/construction/eighth-frame-rgb.png) · [同帧部件 ID](../../acceptance/infrastructure/9d2792e/construction/eighth-frame-part-id.png)

同一候选复核了庭院档位对话与草稿。A 档建造后切到 B，B 从自己的开场对话开始。切回 A 恢复原聊天和草稿，目标资源失败时也保留原对话。对话草稿作用域为本次页面会话，世界和检查点继续由 IndexedDB 持久化。300 项 Node、1 项 Vitest、架构边界、有头 Chrome 真 WebGPU 及 19 个正式性能场景通过。19 项体素侧记录，正式对等 0/90。连续十分钟在线全通道、真实模型成功、固定原版配对均待签收。[档位与会话读回](../../acceptance/infrastructure/9d2792e/levels/readback.json) · [正式性能](../../acceptance/infrastructure/9d2792e/perf-headed.json)

## 结构移动、旋转和删除

`8fe4b6b` 的普通文字入口在真实 Chrome 使用本地规划回执夹具，将 `structure-2` 移到小屋入口右侧并转 90°。原位置的角色阻挡在 z≈4.239 m，编辑后角色走到 z≈3.474 m 并在新位置被真实 Rapier 阻挡于 x≈7.263 m。继续侧移 22 个固定步，位置仅变 2.2 mm。无效锚点和取消删除保持世界版本及 ID，确认删除后重开仍为空，撤销后再重开恢复同一个 `structure-2`，最终版本 5。[普通入口读回](../../acceptance/infrastructure/8fe4b6b/structure-edit/readback.json) · [位姿编辑前](../../acceptance/infrastructure/8fe4b6b/structure-edit/01-before-move.png) · [实际移动后](../../acceptance/infrastructure/8fe4b6b/structure-edit/02-after-move.png)

使用固定 SDK 的 336 项 Node、1 项 Vitest、架构边界、真实 Chrome WebGPU 与 19 个有头正式性能场景通过。普通文字无模型配置实测返回 `MODEL_PLAN_NOT_CONFIGURED`，世界版本为 0，成功真实模型调用 0 次。BL-08 有体素侧局部证据，对象菜单改名、缩放和实际模型待验。20 项有体素侧记录，90 项仍待成对签收。[无配置真实入口](../../acceptance/infrastructure/8fe4b6b/model-unconfigured/readback.json) · [全量验证](../../acceptance/infrastructure/8fe4b6b/full-ci.log) · [正式原样](../../acceptance/infrastructure/8fe4b6b/perf-headed.json)

## 参考图与对象菜单

`4b0ea74` 用普通入口拖入含文字与门洞的图。分析回合保存了尺寸未知的说明。另一次分析模式收到试图建造的夹具回包后拒绝执行，两次都保持版本 0 且画布 PNG 摘要与发令前一致。用户输入「按这张做个入口」后进入创作模式，使用两次分析时已提交的同一份 8,535 字节归一图，随后施工并接纳一个真实可见门洞。三次 HTTP multipart 的附件摘要相同，规划来自本地回执夹具。[逐回合读回](../../acceptance/infrastructure/4b0ea74/images-and-menu/readback.json) · [分析结果](../../acceptance/infrastructure/4b0ea74/images-and-menu/01-analysis.png) · [明确授权后的建造](../../acceptance/infrastructure/4b0ea74/images-and-menu/02-authorized-entrance.png)

对象菜单将同一个结构改名为「参考图门廊」，重开后继续读出同一名称与 ID。菜单取消删除保持版本，再确认删除并撤销恢复同一个原件及名称。体素侧局部记录 21 项。固定 SDK、346 Node、1 Vitest、边界、有头 WebGPU、19 项正式性能、已有结构编辑及庭院回归通过。首轮画布断言同时比较了 CSS 焦点外框，复验在同样输入焦点条件下保存了三份逐字节相同的画布 PNG。缩放普通入口、有效的真实模型回合和原版配对仍待验。[重开后的改名](../../acceptance/infrastructure/4b0ea74/images-and-menu/03-named-and-reopened.png) · [全量构建](../../acceptance/infrastructure/4b0ea74/full-ci.log) · [正式原始样本](../../acceptance/infrastructure/4b0ea74/perf-headed.json)

## 对象缩放与原生通行复验

`808d7eb` 用实际普通菜单对建好的门廊输入 150%，世界保持版本 2，反馈说明比例无法保留格点边界。输入 200% 后生成版本 3，原 ID 与名称不变。在 x≈1.755 m 的同一路线上，角色在原门洞被阻于 z≈0.990 m，放大后实际走到 z≈−0.285 m，撤销后两次接触位置仅差 0.0001 m 以内。重开保留放大后的原 ID 和名称，撤销、取消删除、确认删除及恢复通过。关卡切换后 Escape 实际把焦点交给已连接的新画布。[缩放及碰撞读回](../../acceptance/infrastructure/808d7eb/scale/readback.json) · [放大重开](../../acceptance/infrastructure/808d7eb/scale/04-scaled-and-reopened.png) · [换场焦点](../../acceptance/infrastructure/808d7eb/levels/readback.json)

固定 SDK、348 Node、1 Vitest、架构边界、真实 Chrome WebGPU 和 19 项有头正式性能通过。施工建造来源为已标注的本地回执夹具，未产生真实模型成功回合，正式对等仍为 0/90。缩放功能的实景校核使用有效门廊和实际玩家碰撞，其他地形上的通用结构支撑另待测。[全量构建](../../acceptance/infrastructure/808d7eb/full-ci.log) · [性能样本](../../acceptance/infrastructure/808d7eb/perf-headed.json)

## 同源网页伙伴与参考图隔离

`252cf79` 从普通主游戏建出 `house-1`，再打开网页伙伴按正常输入「给刚才那间加一层」。主游戏与伙伴的请求编号相同，原件 ID 保留，持久版本从 1 到 2。伙伴发令期间主游戏的可见性为 `visible`。取消另一次指令时，实际同源 HTTP 返回 `net::ERR_ABORTED` 并保留版本 2，主游戏未发送的草稿仍在。随后让伙伴页离开、主游戏把门刷蓝并持久化到版本 3，再关掉主游戏。从原伙伴页回去并重开主游戏后，按原请求编号查得已存回执，整个旅程 4 次夹具 POST，断线后的提交重发为 0。[伙伴实景读回](../../acceptance/infrastructure/252cf79/companion/readback.json) · [原件续改](../../acceptance/infrastructure/252cf79/companion/01-companion-same-house.png) · [重连接回执](../../acceptance/infrastructure/252cf79/companion/02-reconnected-original-receipt.png)

固定 SDK 在普通入口另验证了草原和碎石庭院 A/B 的三组参考图。三份浏览器归一图摘要不同，目标素材失败保留 A 图，成功换档取回各槽原图与草稿，页面完全重开后本页图片草稿为空。351 Node、1 Vitest、边界、固定 SDK 真 WebGPU、19 项有头正式性能以及普通无模型配置回归通过。真实模型成功仍为 0。22 项有体素侧记录，90 项待原版成对签收。[按槽读回](../../acceptance/infrastructure/252cf79/level-image-slots/readback.json) · [正式性能](../../acceptance/infrastructure/252cf79/perf-headed.json) · [真实配置检查](../../acceptance/infrastructure/252cf79/model-unconfigured/readback.json)

## 普通入口场景评审

`7815636` 用正式根页的场景评审发出真实 Rapier 视线检查。房屋 `house-1` 的实际命中为距相机 7.151 m、坐标约 `[-1.197, 1.378, 2.750]` m。无遮挡线段记录终点 `[6, 1, 2]` m 和全距 9.776 m。查看不同视角并切换四个实际机位后，原生 WebGPU 帧 5 和 9 分别记录世界版本 1 和 2 的同投影 720p PNG，相机数据一致，门颜色在真实画面中有变化。取消截图未产生 B 原件，普通入口导出 193 份帧间隔。[真实评审读回](../../acceptance/infrastructure/7815636/scene-review/readback.json) · [截图 A](../../acceptance/infrastructure/7815636/scene-review/view-A.png) · [截图 B](../../acceptance/infrastructure/7815636/scene-review/view-B.png) · [游戏内帧间隔](../../acceptance/infrastructure/7815636/scene-review/frame-times.json)

固定 SDK、355 Node、1 Vitest、架构边界及伙伴页回归通过。初次空场景帧时 p95 为 23.6 ms，单独保存了未达标的原样。在同机负载变化后从相同冻结包复测，空场景探针 p95 9.8 ms，随后 19 个有头正式场景均通过。正式样本空场景 119.994 FPS，p95/p99 10.0/10.2 ms。QS-06 仍须固定原版同机位对照。22 项有体素侧记录，正式对等 0/90，真实模型成功 0。[首轮样本](../../acceptance/infrastructure/7815636/contended-empty-probe/readback.json) · [同包复验](../../acceptance/infrastructure/7815636/verified-empty-probe/readback.json) · [正式性能](../../acceptance/infrastructure/7815636/perf-headed.json)

## 实际场景对象查询

`91472f7` 在普通场景从真实已接纳的家屋碰撞和几何绑定发布四面墙。玩家用角色、区域、距离和每页两条检索，实际顺序为南墙、西墙、东墙、北墙，翻页及返回无重漏。加层后旧页和旧选择失效，重新同步仍返回四个原部件 ID。普通文字发令经本地模型回执夹具得到只读查询，范围取发令时实际玩家位置。提交包含伪造世界版本的查询后被拒绝，两次模型请求都保持版本 2。真实模型未配置，已证实的成功数仍为 0。原版院内语义全量、改名选择以及真实模型查询待纳入同场景对照。[查询读回](../../acceptance/infrastructure/91472f7/entity-query/readback.json) · [分页界面](../../acceptance/infrastructure/91472f7/entity-query/01-live-paged-walls.png) · [自然语言页](../../acceptance/infrastructure/91472f7/entity-query/02-model-query.png)

固定 SDK、367 Node、1 Vitest、严格 TypeScript、架构边界、真实 Chrome WebGPU、普通结构编辑及伙伴页回归、19 项有头正式性能通过。23 项有体素侧记录，正式对等 0/90，90 项均待原版配对。[全量构建](../../acceptance/infrastructure/91472f7/full-ci.log) · [正式性能](../../acceptance/infrastructure/91472f7/perf-headed.json)

## 环境预览与模型设置

固定候选 `10c05b0` 从普通环境面板预览黄昏。雾浓度从 0.018 调至 0.1，曝光分别从 −0.25 调至 +10 和 −0.20 EV，同一机位均有实际像素变化。越界值 1001 m 给出反馈。取消恢复初始 PNG，世界预览保持版本 0。命名保存后重开与已保存 PNG 逐字节一致。应用夜景版本 2 后撤销到版本 3，恢复已保存的黄昏画面。先前的曝光无差异原样也已保留。该问题由固定 SDK 的线性色调路径修复。[普通环境读回](../../acceptance/infrastructure/10c05b0/environment/readback.json) · [修复前原样](../../acceptance/infrastructure/e8205d0/strong-preview-readback.json)

普通模型设置用本地回执夹具验证 B 建小屋、A 给同一小屋加层、所选 B 收到 A 的回执而拒绝、B 下架后明确重新选 A 再改门色。与所选 B 不兼容的参考图请求零出站。E2 另用本地 Codex 协议夹具验证了同源包内侧车的模型申请及取消替代回合。真实模型成功 **0**，正常无配置请求返回 503，仍需获授权的低成本探针。没有其他思考档位和 Claude 设置证据。[主游戏设置](../../acceptance/infrastructure/10c05b0/model-settings/readback.json) · [侧车原件](../../acceptance/parity/AC-AI-04/voxel/fixture-readback.json) · [无配置读回](../../acceptance/infrastructure/10c05b0/model-unconfigured/readback.json)

固定 SDK、382 Node、1 Vitest、严格 TypeScript、架构边界、真实 Chrome WebGPU、环境与伙伴复验通过。19 项有头正式性能都通过，RGB 采集 p95 23.4 ms。之前环境候选的同一场景 p95 33.5 ms，原样保留。体素侧记录 24 项，正式对等 0/90。[正式原始样本](../../acceptance/infrastructure/10c05b0/perf-headed.json) · [首次超线](../../acceptance/infrastructure/05a8cc9/perf-headed.json)

## 玩家创作帮助与环境八通道重放

`c5c7254` 从主游戏打开创作帮助，按主题查部件结构和几何规则，再按「入口」打开「双柱雨棚」。案例标出原创、来源文件、版本和待审核状态。返回列表恢复按钮焦点。停用的旧工具明确提示不可用，未启用的传送规则及其他未知主题没有可选择案例。全过程版本 0、真实模型请求 0。已准备的普通入口可与模型创作并用，原版对照待验。[普通入口读回](../../acceptance/infrastructure/c5c7254/creation-help/readback.json) · [实际打开案例](../../acceptance/infrastructure/c5c7254/creation-help/01-relevant-case.png) · [E2 原始操作录像](../../acceptance/parity/AC-QS-07/voxel/fixture-help-session.webm)

同一冻结候选在普通入口建立小屋、保存黄昏并调至 −0.20 EV，在版本 2 原生采集 720p30 八帧。实际样本 tick 为 80、82、84、86、88、90、92、94。由玩家输入和已保存环境驱动的两次有头 Chrome 独立短档重渲，128 个媒体与相机摘要全部一致。末帧 PNG 已独立逐字节比较。该验证覆盖已保存环境的短档与八通道，完整生产批处理按环境事务切换的证据另行归档。[八通道逐帧对照](../../acceptance/infrastructure/c5c7254/environment-replay/readback.json) · [在线末帧](../../acceptance/infrastructure/c5c7254/environment-replay/eighth-frame-online.png) · [重渲末帧](../../acceptance/infrastructure/c5c7254/environment-replay/eighth-frame-offline.png)

C/F 水场恢复和固定步源、地形及浸水服务已合流。C 独立 Chrome IndexedDB 使用真实 F 固定步，复验水源删除后保留残水、存档重开以及检查点恢复和撤销。主游戏可见水面、实际玩家速度和普通指令入口继续装配。395 Node、1 Vitest、严格 TypeScript、架构边界、旧档迁移版本 6、模型设置回归及全部 19 项有头正式性能通过。25 项有体素侧记录，90 项待原版配对。[C/F 存储原件](../../acceptance/infrastructure/c5c7254/worker-water-store/readback.json) · [全量验证](../../acceptance/infrastructure/c5c7254/full-ci.log) · [正式性能](../../acceptance/infrastructure/c5c7254/perf-headed.json)

## 已提交环境的生产批量重放

I 单的生产驱动已合流。H 在冻结候选 `f695c14` 用合成权威世界日志，从正式命令导出 720p30 的 14 帧 WebDataset，原生 Chrome 批次耗时 4.973 秒。重新读取归档并计算 112 个实际通道摘要。tick 22 为已保存黄昏、tick 30 撤销回默认、tick 42 恢复检查点。固定机位的初始与恢复 PNG 字节一致，默认 RGB 摘要不同，场景深度、法线及三类 ID 保持一致。归档清单标明 D-29、内部试用和法务待确认。I 另在上一冻结候选两次重渲 14 帧，另验旧的真实无环境档。普通玩家的同次在线与离线证据见上一节。[H 生产归档读回](../../acceptance/infrastructure/f695c14/production-environment/production-readback.json) · [I 两次生产重渲](../../acceptance/infrastructure/f695c14/production-environment/worker-two-replays.json)

固定 SDK、397 Node、1 Vitest、架构边界、普通创作帮助与全部 19 项有头 Chrome 性能通过。空场景 120.018 FPS，p95/p99 9.9/10.3 ms，RGB 采集 p95 22.1 ms。25 项有体素侧记录，90 项待原版成对签收。十分钟在线八通道需新增持续写入和核验路径，I 已开始实现。[性能总表](../../acceptance/infrastructure/f695c14/perf-headed.json)

## 普通游戏恢复水场

`8625937` 从通过正式存储和求解服务预备的有效 IndexedDB 存档进入正常游戏首页，恢复稳定水源 `historic-spring`、原生区块 `water/historic-prairie/0,0` 及实际 WebGPU 水面。干地和涉水场景的同机位截图有差异。玩家用正常撤销入口提交版本 2，原水源移除，残水 1,280 单位。页面重开后残水仍为 1,280 单位。用普通检查点菜单恢复后落在版本 3，取回原水源和可见水面。测试的初始存档为可复验的夹具，正常发令引水与运行时浸水减速另行验证。[普通首页读回](../../acceptance/infrastructure/8625937/recovery/readback.json) · [无水画面](../../acceptance/infrastructure/8625937/recovery/01-initial-dry.png) · [旧存档水面](../../acceptance/infrastructure/8625937/recovery/02-historic-water-restored.png)

D3 隔离原生水面录像为 201 帧、6.613 秒。注水和地形编辑在相同机位改变实际画面，关闭场后恢复干地 PNG。480×270 隔离场 449 个帧时样本 p95 10.3 ms。H 冻结联合候选的 402 Node、1 Vitest、架构边界、环境和关卡回归、19 个有头 Chrome 正式场景通过。体素侧记录 26 项，正式对等 0/90，真实模型成功 0。[原始水面录像](../../acceptance/parity/AC-FX-02/voxel/isolated-native-water-bdf3332/04-native-water.webm) · [联合性能](../../acceptance/infrastructure/8625937/perf-headed.json)

## 玩家文字引水和在线暂存接口

`45d3334` 从主游戏默认模型入口输入「在我这里引一处水源」。本地 Codex 协议回执夹具触发 F 受信位置预检、C 世界写入和 D3 原生出水。歧义首轮先澄清，未经授权的 `w32` 保持版本 1，明确移除当前水源后到版本 2。删源和重开的残水均为 282 单位，模型侧只取得本回合临时引用。测试范围涵盖普通 UI、受信世界事务、固定求解和真 WebGPU，真实供应方回合为 0。动态水面 240 个帧间隔，119.994 FPS、p95/p99 10.0/10.3 ms。[普通指令原件](../../acceptance/infrastructure/45d3334/water-command/readback.json) · [真实出水画面](../../acceptance/infrastructure/45d3334/water-command/02-source-visible.png) · [E2 同源夹具](../../acceptance/parity/AC-FX-02/voxel/model-fixture-readback.json)

I 的有界同源暂存接口合流。真实 Chrome 上传四帧已录 720p 原件，独立核对 32 个通道，取消清理通过。本轮独立传输约 1.94 FPS，编码、传输和持续发布仍需达到项目目标。试验与此前十分钟离线导出分开记录。普通入口的连续十分钟在线采集、生产发布和同次逐帧对齐仍待验。[I 传输读回](../../acceptance/infrastructure/45d3334/live-dataset/readback.json) · [分段诊断](../../acceptance/infrastructure/45d3334/live-dataset/encoder-profile.json)

固定 SDK、415 Node、1 Vitest、架构边界、真实 Chrome、伙伴、参考图、结构编辑、模型目录与场景查询回归通过。首轮 D3 读回 p95 21.2 ms 超线，原样已保留。在首轮占用较高的进程退出后，用同冻结候选及同阈值复测 15.0 ms，19 个有头场景全通过。体素侧记录 26 项，正式对等 0/90。下一步 D2 普通入口浸水与后续规则能力继续推进。[首轮正式样本](../../acceptance/infrastructure/45d3334/perf-headed-first.json) · [复验正式样本](../../acceptance/infrastructure/45d3334/perf-headed.json)

## 普通玩家涉水和八通道编码复核

`d61e399` 的普通游戏开一个准备好的有效水场存档。玩家持有同一前进键经过干地、浅水、深水、出水四段。实测水平速度中位数分别为 3.060、2.236、1.377 和 3.060 m/s，样本为 11、25、69、12 段。D2 在隔离原生场中验证了 440 步重复一致、深水暂停和跳跃。程序化的马碰水停止及原版步骤待配对。[普通键盘原件](../../acceptance/infrastructure/d61e399/water-motion/readback.json) · [普通水域](../../acceptance/infrastructure/d61e399/water-motion/01-water-course.png) · [D2 录像](../../acceptance/parity/AC-FX-06/voxel/d2-player-immersion/05-real-rapier-immersion.webm)

I 的 motion EXR 精确位型表与湿场离线预检合流。H 用先前正常入口采得的八帧黄昏原始附件重新编码，逐字节复核全部 64 个通道文件，与原版本一致。I 的四真帧受控编码 p50/p95 从 355.7/377.5 ms 降至 262.8/275.2 ms。已知含活动水状态的日志会在缺少离线重建时于渲染前退出，旧干档通过。湿场续录和完整同次在线十分钟仍待实现与验证。[H 编码复核](../../acceptance/infrastructure/d61e399/encoding/recode-readback.json) · [性能原样](../../acceptance/infrastructure/d61e399/encoding/production-motion-compare.json) · [水场预检](../../acceptance/infrastructure/d61e399/encoding/wet-preflight-readback.json)

固定 SDK、420 Node、1 Vitest、边界、真实 WebGPU、普通文字水源、关卡回归和 19 项有头正式性能通过。空场景 115.585 FPS、p95/p99 10.1/17.7 ms。体素证据 27 项，原版成对签收仍待 90 项，真实模型成功 0。[联合正式样本](../../acceptance/infrastructure/d61e399/perf-headed.json)

## 普通传送、材质与同源争抢

- 普通文字点名小屋后实际传送 3.30 米。隔离原生探针复核阻挡与无支撑拒绝。含真实落脚的普通旅程保存 36,000 个固定步输入。两次离线 Rapier 均与在线的 36,001 条状态及 EWPS 字节摘要吻合。同一旅程首 12 帧的 96 个通道成员与三份伴随原件经独立拆包核验。[普通传送](../../acceptance/parity/AC-RL-01/voxel/game-command-readback.json) · [双重放](../../acceptance/infrastructure/0a675e0/episode/rapier-proof.json) · [分片复核](../../acceptance/infrastructure/0a675e0/episode/H-wds-check.json)
- 普通材质菜单的非法输入、取消、应用、重开和撤销已复验。普通文字都可在同一回合点名两个目标，再确认一次耐久写入。黄铜与青铜分开注册和验收。I 复验中途应用和撤销，RGB 改变后复原，其余几何通道保持一致。原版柱身的部件绑定与实际模型仍待验。[普通青铜](../../acceptance/parity/AC-BL-10/voxel/bronze-ordinary/readback.json) · [材质八通道](../../acceptance/infrastructure/671f9fe/i-material-timeline/archive-check.json)
- 主游戏与同源伙伴争抢同一小屋时，伙伴得到忙碌拒绝，主游戏只成功一次。中断、重开后按原编号找回已写版本。以上文字规划回合采用明确标注的本地回包夹具，真实模型成功 0。[竞争与重连](../../acceptance/parity/AC-TX-01/voxel/companion-race/readback.json)
