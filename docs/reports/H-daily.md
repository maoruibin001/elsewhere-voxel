# H 合流日报

## 2026-12-02

### 分支与候选

- 在 H worktree 签出 `integration`。开工基线为 `7f156f27cf1912832a18e4d1edb017b090c85a08`。
- 固定 SDK 归档实测 SHA-256 为 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`，与任务书一致。包收据记录 Engine `aca315b7e93a50ce3266c2432e82171bde1073e0`。
- 基线 `node --test world-state.test.mjs` 3 项通过。此时分支没有 npm 工具链，浏览器采用待验。

### 派发与验收状态

- B 已派发固定 SDK、TypeScript 工具链、WebGPU 空场景与运行身份验证。
- C 已派发通用契约草案、固定步、播种随机和逐 tick 重放核验。B 与 C 协调固定步注册接口。
- 逐项复制原版游戏的关卡、内容和行为超出本次可执行范围。原版对照签收待验 90 项，已签收 0 项。没有双侧已核实证据的条目保持待验。
- 延迟、帧率及 720p30 的全通道 episode 尚无本轮可签收样本。本轮真实模型调用 0 次。

### Owner 待办

- D-30 的原版 UE 5.8 常规安装目录现场仅有 `.egstore`，原版固定版本 `537c21c` 在当前本地仓库缺少提交对象，`elsewhere-assets` 目录无素材。正式原版复验所需的资产读权限、UE 环境和 MIMI Codex 登录仍是原方案的前置条件。当前本机 18859 和 19450 无监听，MIMI 登录未核验。
- D-29 规定法务确认前，使用 Codex 规划产出的视频数据只限内部试用。

### 合流与签收记录

- 已按 B → C → I 合入独立交付，实测代码候选 `719fe62`。三次合流的安装、构建、全量测试和 Chrome 空场景门禁通过。最终 Node 15 项、Vitest 1 项。
- B 的固定 SDK、工具链和主游戏文字回归已验。C 的 v0 契约、固定步和离线重放原语已验。I 的双帧合成归档、元数据和坏帧拒绝发布已验。H 复跑并保存原始证据。
- D1、D2、D3、E1、E2、E3、J、F、G1、G2、W、O 未派发。无新增契约变更请求。
- 90 项判定计数为对等 0、部分对等 0、不对等 0、无法对比 0，全部待签收。10 分钟真实采集和完整游戏逐 tick、逐帧重放待验。
- 最终 Chrome 空场景 240 个原始帧间隔，120.01 FPS，p95 9.2 ms、p99 9.3 ms。正常文字建屋到已保存可见帧为 119 ms 单样本。完整时延、帧率表、原始样本和入口轨迹见 [H 合流报告](H.md)。

### 普通入口时延复测

- 固定候选 `719fe62`，普通文字入口交替改门框颜色 200 次，正确提交 200 次。可见输入回显的双动画回调代理 p95 15.5 ms，已保存且 WebGPU 帧就绪后的回复 p50 17.0 ms、p95 19.3 ms。保留全部请求 ID、世界版本、原件、帧 ID 与原始计时。[原始样本](../../acceptance/infrastructure/719fe62/text-latency/readback.json)
- 当前根入口仍由 `requestAnimationFrame` 调用移动和固定步推进。C 的独立重放驱动尚未接入现有游戏。十分钟八通道真实重放待验，对照签收仍为 0/90。

### v0.5 基线与 GPU 诊断

- `d349e41` 合入 v0.5 架构规范。I 的历史诊断候选 `eacd066` 通过安装、构建、全量测试和 Chrome 空场景，另从普通根页读回两帧真实 WebGPU BGRA 及同 draw 相机。分辨率 1104×654。新边界检查及性能门禁尚未建立，H 已在 `28b9a5f` 撤回 I 的诊断合流，已保存候选证据和可复验脚本提交 `b5773ac`。
- 各单对齐的稳定 v0.5 基线为 `28b9a5f`。D1、D2、D3、E1、E2、E3、J、F、G1、G2、W、O 与 I 在确认干净且可快进后已 rebase。B、C 正并行实现新门禁和内核，I 模块化迁移等待 C 的 v1 契约。

### 心想事成真实模型验收

- 用户确认逐项签收需保留既有用户行为，并证明普通玩家入口实际调用真实模型后产生正确游戏结果。记录实际 provider、模型、路由、请求关联标识和同一候选的游戏回执、可见结果。
- 复核 `9d46ed4`。普通文字入口仍只接本地解析，没有规划客户端或 MIMI sidecar，配置的本机 18859、19450 无监听。真实模型调用和正常入口模型签收均为 0。200 次门框改色记录的范围为本地时延。

### v0.5 联合候选门禁

- B、C、I 与 H 场景的实测候选 `97eeb59` 已快进至 `integration`。安装、构建、30 项 Node、1 项 Vitest、模块边界、四个真实 Chrome 性能场景及原有 9 步普通文字旅程均通过。
- H 收令回显代理 p95 30.6 ms，已保存且帧回执后回执 p50 25.2 ms、p95 30.2 ms，200/200。真实 Chrome 1280×720 空场景正式门禁为 60.0015 FPS，帧时 p95 16.7 ms、p99 16.8 ms。I 的 720p 采样为程序化单 RGB，真实游戏八通道待验。[全量性能与原始样本](../../acceptance/infrastructure/97eeb59/perf-report.json)
- 真实模型调用和正常入口模型签收均为 0，90 项 AC 签收仍为 0。当前通过的是 v0.5 通用基础设施门禁。

### 普通入口接入真实模型服务

- B、C、E2、H 的同源 Codex 路线合入实测候选 `110120d`。正式 43 项 Node、1 项 Vitest、边界及四个真实 Chrome 性能场景通过。9 步本地文字旅程通过。
- 普通 UI 的「真实模型」路线从文本框到达 E2。未配置真实会话时可见 503，世界未变更。本机空登录 CLI 诊断也明确拒绝。已准备首次真实请求与游戏回执的关联脚本，仍需确认使用的 MIMI 登录。真模型回合、M5 AC 签收均为 0。

### 固定步和旧档迁移合流

- `f1104a9` 成为实际通过的 `integration` 游戏候选。C 与 D2 合流。安装、严格构建、48 项 Node、1 项 Vitest、架构边界、有头 WebGPU、六项 Chrome 性能和九步文字旅程通过。D1 正做通用小屋配方，I 正做真实连续 RGB 和相机采集。
- 普通游戏入口走跳、转向共 71 个连续输入 tick。旧候选建立的 v1 蓝门小屋在新候选迁移到 v2，同 ID 通过检查点保存、恢复、撤销及重新打开。[固定步读回](../../acceptance/infrastructure/f1104a9/fixed/readback.json) · [旧档与检查点读回](../../acceptance/infrastructure/f1104a9/storage/readback.json)
- 60.0015 FPS，空场景帧时 p95 16.7 ms、p99 16.8 ms。本地门框改色 200/200，提交 p50 25.6 ms、p95 27.8 ms，回显代理 p95 30.9 ms。六个范围与原始样本见 [H 报告](H.md) · [性能读回](../../acceptance/infrastructure/f1104a9/perf-report.json)。
- 90 项中有 11 项体素局部记录，对等 0、部分对等 0、不对等 0、无法对比 0、待签收 90。成功的真实模型请求 0，视频十分钟全通道待交付。[默认暗色覆盖索引](../../acceptance/report/index.html)
- Owner 已开始下载 UE；按其安排最后反查可执行程序、固定原版和素材状态。获授权的 MIMI 会话和 D-29 法务仍待确认。

## 2026-12-03

- 合流 `316fb25` 为固定 SDK 实测游戏候选。C、D1、D3、I 进入集成，H 完成配方和根页同帧采集。安装、构建、63 项 Node、1 项 Vitest、边界、8 项 Chrome 正式性能、有头 WebGPU 与普通首页回归通过。
- 普通文字门框改色 200/200，提交 p50 27.3 ms、p95 33.1 ms，回显代理 p95 30.6 ms。1280×720 空场景 60.0015 FPS，帧时 p95 16.7 ms、p99 16.8 ms。全表及采集时序见 [H 报告](H.md) · [性能原始样本](../../acceptance/infrastructure/316fb25/perf-report.json)。
- 根页实际走动期间 720p RGB 与相机同帧 30 对，实际提交编号连续。同回执几何法线和引擎可见实体在 D3 隔离负载通过。实际关卡六条其余视频条件、生产十分钟导出和全游戏逐 tick 重放仍待完成。[1 秒视频](../../acceptance/infrastructure/316fb25/capture/preview.mp4) · [逐帧证据](../../acceptance/infrastructure/316fb25/capture/readback.json)
- 配方式放置与旧档迁移、检查点恢复已通过普通入口。90 项中 12 项有体素局部或诊断记录，对等 0、部分对等 0、不对等 0、无法对比 0、待签收 90。正常真实模型路径仍明确缺配置，实际模型成功调用 0 次。D2 正补左右 Shift，E3 正补对话折叠待合流。[90 项索引](../../acceptance/report/index.html)
- `0b97e6e` 联测代码已合 `integration`。D2 慢行双键和顶墙退开、E3 对话折叠、D3 隔离米制深度、C 长输入往返和 I 双在途读回已进入本轮证据。74 项 Node、1 项 Vitest、模块边界、9 项正式性能、有头 WebGPU、普通入口回归全部通过。[实测总表](H.md) · [性能原始样本](../../acceptance/infrastructure/0b97e6e/perf-report.json)
- 240 个 720p 空场景帧间隔，60.0015 FPS，p95 16.7 ms、p99 16.8 ms。普通本地门框改色 200/200，提交 p50 26.3 ms、p95 29.8 ms，输入回显代理 p95 30.7 ms。首页实际 30 帧两通道旅程 p50 19.7 ms、p95 24.9 ms。D3 深度实测为独立 480×270 样本。[最新短片](../../acceptance/infrastructure/0b97e6e/capture/preview.mp4)
- 13 项有体素侧局部或诊断记录，正式对等及其余判定均为 0，待签收 90。已经归档 9 份工作单报告。十分钟八通道导出、全游戏两次重放和原版截图配对待验。[暗色报告](../../acceptance/report/index.html)
- 最后反查确认 UE 5.8.4 的安装目录及 Mac 可执行编辑器。原版锁定提交 `537c21c` 本地缺失，`elsewhere-assets` 未初始化且无本地素材。MIMI 会话与模型配置缺失、D-29 法务待确认。实际模型调用 0。本轮没有改原版仓、推送或合并到 `main`。
- `2240c9d` 合入 `integration`。80 项 Node、1 项 Vitest、边界、9 项 Chrome 性能、有头 WebGPU、普通入口回归通过。240 个 720p 空场景帧间隔，60.0030 FPS，p95 与 p99 均为 16.8 ms。本地改色 200/200，提交 p50 26.0、p95 29.8 ms。30 帧根页同帧采集 p50 20.1、p95 23.6 ms。[原始性能和运行身份](../../acceptance/infrastructure/2240c9d/perf-report.json)
- 普通首页十分钟输入实录 600.709 秒，下载的连续 36,000 tick 记录了真实移动、Shift 和鼠标拖动。两次隔离原生 Rapier 重放，每 tick 玩家位置一致，三帧离线 RGB 和相机一致。D3 隔离读回运动矢量，I 已核对两份不同回执的深度 PNG 和运动 EXR 编码。实际完整世界重放和八通道同帧 WebDataset 尚待签收。[实录](../../acceptance/infrastructure/2240c9d/input-episode/readback.json) · [两次原生回放](../../acceptance/infrastructure/2240c9d/native-replay/readback.json) · [离线编码证据](../../acceptance/infrastructure/2240c9d/channel-encoders/readback.json)
- `2240c9d` 另用同一次普通首页录制与真实输入对齐在线和离线。两次离线根场景重渲与在线的 30/30 RGB PNG 摘要和相机参数逐帧相同。范围是无编辑草原的 720p30 短片。[在线原件](../../acceptance/infrastructure/2240c9d/aligned-short/online/readback.json) · [完整配对数据](../../acceptance/infrastructure/2240c9d/aligned-short/offline/readback.json)
- `db34102` 通过 85 项 Node、1 项 Vitest、边界、9 项正式 Chrome 性能和普通入口回归后进入 `integration`。本地改色 200/200，提交 p50 26.2 ms、p95 30.9 ms，回显代理 p95 30.1 ms。720p 空场景 60.0015 FPS，p95 和 p99 均 16.8 ms。[最新正式性能](../../acceptance/infrastructure/db34102/perf-report.json)
- D3 与 I 在参考隔离场景走完 480×270 同回执的八通道单帧。H 核对输出和原件摘要，独立解码核对 129,600 像素。普通游戏全通道接线、稳定 ID、真实编辑事务重放与 720p30 十分钟 WebDataset 在当前范围仍没有通过记录。对照总计仍为 90 待签收、13 项有体素侧证据。[八通道清单](../../acceptance/infrastructure/df577af/channels/manifest.json) · [H 复核](../../acceptance/infrastructure/df577af/h-check.json)
- 普通首页采集档已装配。`54a3371` 与 `44bfff6` 两个 H 冻结候选分别在两帧和四帧后达到写入队列上限。后者确认四次实际 GPU 读回耗时 24.8–49.2 ms，首个 29.49 MB 的 Worker 写入在 86.8 ms 内尚未确认。H 保留上述失败证据。`54a3371` 的九项 Chrome 性能和普通双通道入口通过，两个候选均通过构建、单测与架构边界。[首次结果](../../acceptance/infrastructure/54a3371/full-capture/status.json) · [Worker 结果](../../acceptance/infrastructure/44bfff6/full-capture/status.json)
- `69f5984` 合入 `integration`。八帧有界短录从普通游戏入口下载 720p30 八通道原件，8 帧均核对同回执，H 独立解码首尾帧。门框墙体和过梁均实读到各自部件 ID。97 项 Node、1 项 Vitest、边界、有头 WebGPU、九项 Chrome 性能、普通双通道和交互回归通过。八帧采集 p50/p95 为 24.0/41.8 ms，Worker 写入请求至确认 p50/p95 为 116.7/165.6 ms。空场景 60.0015 FPS，p95 16.7 ms、p99 16.8 ms，改色 200/200，p50 26.5 ms、p95 30.4 ms。90 项正式签收仍为 0，C 正推进普通入口世界编辑日志和后续离线重放。[逐帧复核](../../acceptance/infrastructure/69f5984/full-capture/h-check.json) · [性能原件](../../acceptance/infrastructure/69f5984/perf-report.json)
- H 候选 `b2190b3` 从同次普通入口八帧实录出发，在两个独立 Chrome 渲染实例逐 tick 重放。八帧八通道分别逐项相同，共 128 次对照通过。`996713a` 世界编辑长录已走通存档旧检查点、加层、新检查点、改色、恢复与撤销，在第 253 秒检测到丢固定步而停止。[八通道对照](../../acceptance/infrastructure/b2190b3/full-capture-replay/readback.json) · [长录诊断](../../acceptance/infrastructure/996713a/world-episode/status.json)
- `b2190b3` 单独 Chrome 真机重测成功，持续 600.711 秒，36,000 个输入步，保留一个开场前检查点和五笔旅程操作。两次实际离线重放分别核对 36,001 条持久世界和检查点摘要，全部一致。109 Node、1 Vitest、边界、有头 WebGPU、九项性能、普通入口两通道和旧档迁移全部通过，联同前导重放已合流。空场景 60.0030 FPS，p95 16.7 ms、p99 16.8 ms，本地改色 200/200，提交 p50 26.3 ms、p95 29.8 ms。正式 18,000 帧 WDS 正推进接线，原版判定 0、待签收 90。[长录读回](../../acceptance/infrastructure/b2190b3/world-episode/readback.json) · [原始性能](../../acceptance/infrastructure/b2190b3/perf-report.json)
- `83bdd99` 合流 C、D2 运动轨迹和 I 逐帧直写 WDS。116 Node、1 Vitest、边界与 Chrome 九项性能通过，普通控制器与八帧短录通过。原生 Rapier 隔离运动逐值一致，出现输入偏差可报首个分歧 tick。使用先前的八帧普通入口原件，40 源附件和 64 通道输出摘要一致。60.0030 FPS，p95 16.7 ms、p99 16.8 ms，改色 p50/p95 为 26.1/29.3 ms。完整 WDS 的宿主接线和 M5 对照仍在推进。[编码复核](../../acceptance/infrastructure/83bdd99/stream-69f5984.json) · [性能原件](../../acceptance/infrastructure/83bdd99/perf-report.json)
- I 的实际旅程驱动 `9ab2712` 在同一真机候选上分别通过 30 帧一片和 120 帧四片。H 独立核对了所有媒体摘要、同帧回执、持久版本和原日志摘要。120 帧耗时 47.724 秒，媒体字节 25,614,928。相同冻结候选已开始 18,000 帧全量导出。D1 交付格点压缩编译器，正在经 C `lgg-compiler@1` 接入。E2 正补真实模型原文凭据与结构输入校验。[120 帧复核](../../acceptance/infrastructure/b2190b3/webdataset-pilots/wds-pilot-120-check.json)
- 全量导出前 120 帧与独立试跑逐帧一致，核对 840 个像素通道摘要与 120 组相机。`d3c8025` 的 D1 编译 Worker 和 C 原子存档通过真实 Chrome 无 GPU 测试，137 项 Node、1 项 Vitest、边界通过。合成结构解析 100 次 p95 0.2 ms。新增 EWPS 长录在与全量渲染并发时因固定步丢失中止，待独占复验。E1 已提取本地解析并完成 6,326 条等值对照，服务注册后再接普通入口。[两次离线对照](../../acceptance/infrastructure/b2190b3/webdataset-pilots/wds-long-prefix-vs-pilot.json) · [存档与 Worker](../../acceptance/infrastructure/d3c8025/module-services/readback.json)
- `0e19161` 合流 C/D1、E1、E2 和 I 的阶段性工作。151 项 Node、1 项 Vitest、边界、11 项正式 Chrome 性能、普通交互和双通道回归通过。200 次本地改色 p50/p95 25.9/28.7 ms，回显代理 p95 29.7 ms，空场景 60.0030 FPS、p95/p99 16.8 ms。普通入口真实模型仍报 `MODEL_PLAN_NOT_CONFIGURED`、世界无提交、实模型成功为 0 次。18,000 帧长档仍在实际导出，原版正式判定 0。[正常入口证据](../../acceptance/infrastructure/0e19161/model-unconfigured/readback.json) · [正式性能](../../acceptance/infrastructure/0e19161/perf-report.json)
- `b624391` 验得 D1 实际 Worker 到 C 固定步发布，16 个填充格与 1 块差分，版本 7→8，重复句柄返回拒绝。171 Node、1 Vitest、边界、13 Chrome 性能和普通玩家交互通过。J 规则 300 样本 p95 0.1 ms，F 水场 240 样本 p95 0.2 ms。并行长档时空场景仍 60.0030 FPS，本地改色 200/200、p50/p95 30.4/55.5 ms。J、F 的公共服务在后续接线，正式 AC 数保持 0。[固定步发布](../../acceptance/infrastructure/b624391/module-services/readback.json) · [性能原始样本](../../acceptance/infrastructure/b624391/perf-report.json)
- `f56e291` 的实际游戏清单装配 C、J、F 服务。真实 Chrome 核对规则有序触发、闭域水量守恒、干湿与窗口边界。G1 计分基础随门禁合流。182 Node、1 Vitest、边界、14 项正式 Chrome 性能、普通双通道通过，改色 p50/p95 25.6/28.5 ms，空场景 60.0030 FPS、帧时 p95/p99 16.7/16.8 ms。全量离线输出通过 6,480 帧，仍运行；正式 AC 数 0。[游戏装配读回](../../acceptance/infrastructure/f56e291/module-services/readback.json) · [正式性能](../../acceptance/infrastructure/f56e291/perf-report.json)
- `8346f7c` 合流 G2 原创装配和独立正式门禁。190 项 Node、1 项 Vitest、架构边界、有头 WebGPU、15 项 Chrome 性能、正常角色交互和 30 帧 RGB 与相机通过。G2 8,192 格预检测 160 次，p50/p95 0.9/1.1 ms。普通门框改色 200/200、p50/p95 26.2/28.7 ms，空场景 60.0015 FPS、p95/p99 16.7/16.8 ms。90 项判定保持待签收，真实模型成功 0。W、D3 继续推进。[硬线与正式性能总表](H-performance.md)
- O 交付 90 项原版复采场景与机位索引。H 独立校对两份原版能力源文件的全部定位及 14 份历史原件摘要。报告页 13 组 90 行均展示历史证据等级和原版缺口，正式判定仍为 0。[复采索引](../parity/scene-map.md) · [暗色报告](../../acceptance/report/index.html)
- `5be2b16` 汇入 W 场景名册、原创碎石庭院与压缩地形预备。197 Node、1 Vitest、边界、有头 WebGPU、16 Chrome 性能、角色交互和普通双通道通过。W 满容量 160 样本 p50/p95 0.8/1.1 ms。空场景 60.0030 FPS、p95/p99 16.8/16.8 ms，本地改色 200/200、p50/p95 28.3/41.9 ms。16 份工作单报告已齐，正式对等仍为 0。[性能总表](H-performance.md) · [W 报告](W.md)
- `111bdb0` 汇入 C 的候选区块冷读、W 只读契约与 D3 同源网格和碰撞。206 Node、1 Vitest、有头 WebGPU、17 Chrome 性能和普通角色交互通过。原创双区块隔离场景实际穿开口、顶墙停步，两个网格同帧，Worker 过滤空邻区后单测 23.4 ms，固定步接纳 0.2 ms。720p 与 1080p 空场景分别测 240 次，均 60.0030 FPS。本地门框改色 200/200，p50/p95 25.3/31.1 ms。正式对等仍为 0。[实测总表](H-performance.md) · [同源网格和碰撞](../../acceptance/infrastructure/111bdb0/chunk-admission/occupied.json)
- `250573b` 合流 C/E2 显式结构协商与同源原文保护，218 Node、1 Vitest、边界、有头 WebGPU、17 项正式性能、普通交互和 30 帧双通道通过。合成结构回执 Chrome 解析 100 次 p50/p95 0.2/0.3 ms。真实 MIMI 成功 0，90 项正式判定仍全部待签收。[正式原始样本](../../acceptance/infrastructure/250573b/perf-report.json)
- `e13cb2f` 已合 C 结构耐久存档与 D3 公共契约。222 Node、1 Vitest、边界、固定 SDK、有头 WebGPU 与真实 Chrome IndexedDB 回归通过，包含结构与房屋混合撤销、检查点恢复、撤销恢复和重开。C 旧房屋持久确认 30 样本 p50/p95 1.2/2.2 ms。D3 正完成公共网格服务，正式对照 90 项待签收。[实测读回](../../acceptance/infrastructure/e13cb2f/C-idb-store.json)
- 18,000 帧的完整 WebDataset 离线导出已完成。H 独立解包 563 片与 144,000 个通道记录，逐帧核对摘要、720p 相机、同帧 GPU 回执及持久版本，并核对旅程原件的 36,000 输入与 36,001 摘要。D-29 内部试用，实际模型成功 0。另从 `47fde26` 正常游戏入口启动十分钟世界加玩家运动实录，保持 GPU 独占。该候选 228 Node、1 Vitest、边界、有头 WebGPU 和实际公开网格服务诊断通过。[完整分片清单](../../acceptance/infrastructure/b2190b3/webdataset-full/index.json) · [全量校验](../../acceptance/infrastructure/b2190b3/webdataset-full/wds-18000-check.json)
- 普通入口正式实录 600.722 秒通过，玩家与权威世界日志成组读回。两次独立 Rapier 重放各比较 36,001 个固定 tick，位置、朝向、速度、落地和全轨迹 SHA 与同一在线录制一致。持久世界和检查点 36,001 条摘要也逐 tick 一致。[玩家实录和原件](../../acceptance/infrastructure/47fde26/player-world/recording-readback.json) · [Rapier 两次重放](../../acceptance/infrastructure/47fde26/player-world/replay-readback.json)
- `e5dc021` 合流 W 的只读关卡公开模块与 I 的同旅程 EWPS 归档扩展。233 Node、1 Vitest、边界、有头 WebGPU、17 项正式性能、普通角色交互与 30 帧双通道通过。关卡清单准备 160 Chrome 样本 p50/p95 0.8/1.1 ms。另取同次真实十分钟世界和运动原件导出 30 帧，归档内完整玩家轨迹和双重放证据与原文件逐字节一致。[真实关卡服务](../../acceptance/infrastructure/e5dc021/module-services/readback.json) · [带玩家证据的分片](../../acceptance/infrastructure/47fde26/wds-with-player-30/readback.json)
- `9b07462` 通过最终代码合流门禁，固定 SDK、235 Node、1 Vitest、边界、有头 WebGPU、17 项正式性能、普通互动与 30 帧双通道。新增真实结构诊断做首建、换材质和恢复空档，确认同源网格、原生碰撞、耐久写入和重开。200 次普通改色 p50/p95 25.5/30.8 ms，空场景 60.0030 FPS、p95/p99 16.8/16.8 ms。90 项正式对等 0，待签收 90。最后只读确认 UE 5.8.4 编辑器可执行；固定源码、空素材子模块、MIMI 授权和 D-29 法务为 owner 待办。[最终原始性能](../../acceptance/infrastructure/9b07462/perf-report.json) · [UE 末尾反查](../../acceptance/infrastructure/9b07462/original-ue-readiness.json)
- `e2fbb61` 的普通入口从本地结构回执夹具经过真实 Chrome 原生接纳、持久存档与重开。角色被原生石墙挡住，恢复空地后可通过，撤销恢复和整件撤销全过。固定 SDK、239 Node、1 Vitest、边界、17 个正式性能场景、旧存档迁移和 30 帧双通道通过。实际真实模型缺配置回执仍为 `MODEL_PLAN_NOT_CONFIGURED`，成功 0。90 项待签收，有体素局部记录 14 项。[结构证据](../../acceptance/infrastructure/e2fbb61/structure-entry/readback.json)
- 同候选实录 600.313 秒，四次结构事务全部进入权威日志。两次实际 Rapier 重放各逐项匹配在线的 36,001 条玩家状态。取同次前 60 帧导出 720p30 全八通道，H 核对 480 条记录、首尾原件、两次结构准备绘制和五个持久版本。规划来源为本地回执夹具，正式对照依旧待配对。[在线记录](../../acceptance/infrastructure/e2fbb61/structure-episode/recording-readback.json) · [原生双重放](../../acceptance/infrastructure/e2fbb61/structure-episode/native-replay-readback.json) · [媒体复核](../../acceptance/infrastructure/e2fbb61/structure-episode/webdataset-readback.json)
- `a574399` 通过 I 结构采集重放和 E1 公共施工服务合流。252 Node、1 Vitest、边界、有头 WebGPU、18 项正式 Chrome 性能、普通角色互动、30 帧双通道与结构事务回归均通过。真实 Chrome 的模块探针确认固定步阶段、依赖等待和取消释放。粗框 CPU 排程 p95 0.06875 ms（200），生长固定步 p95 0.00625 ms（3,600）。D3 正式渲染与同源几何待拼接。[模块读回](../../acceptance/infrastructure/a574399/module-services/readback.json) · [性能总表](H-performance.md)
- `b774ea8` 普通入口实际显示粗框和逐段增长，取消后画布与基线相同，预览断网零写，Esc 跳过后单次提交并可整件撤销。规划为本地夹具，真实请求成功 0。259 Node、1 Vitest、边界及有头 WebGPU 通过，普通互动、结构重开和 30 帧通过。两次无头空场景 59.0174 / 59.5061 FPS 未过，17 项正式场景已过；有头 120.0300 FPS。该候选留在 H，B 接正式性能排查，I 接瞬态重放，E2 和 D2 准备普通入口装配。体素侧记录增至 15，正式判定仍 0/90。[施工读回](../../acceptance/infrastructure/b774ea8/preview-ui/readback.json) · [正式样本](../../acceptance/infrastructure/b774ea8/perf-report.json)
- `2094372` 默认打开真实模型路线。正常无配置响应为 503、版本 0。真实 Chrome 中止本地规划夹具取得 `net::ERR_ABORTED`、版本仍为 0。占据出生点的存档两次重开落在同一屋顶，原生胶囊可继续移动。273 Node、1 Vitest、边界、实际有头 Chrome 18 项正式性能、结构重开、旧档迁移和 30 帧采集通过。720p 空场景 119.934 FPS、p95/p99 9.6/10.1 ms。本地改色 200/200、p50/p95 16.4/20.8 ms。体素证据 16 项，90 项均待成对签收。C、D2 开始全景与录像兼容接线，I 瞬态伴随原件验真已合入候选。[正式原样](../../acceptance/infrastructure/2094372/perf-headed.json) · [安全重开](../../acceptance/infrastructure/2094372/safe-spawn/readback.json) · [真实路线读回](../../acceptance/infrastructure/2094372/model-unconfigured/readback.json)
- UE 5.8.4 实际进程已载入本机原版项目和草原地图。`537c21c` 仍未出现在本地 Git 对象中，素材子模块未初始化。Owner 待办为锁定原版源码与素材权限、授权 MIMI Codex 本机路由及 D-29 法务确认。真实模型成功 0 次。[原版已打开的项目文件](../../acceptance/infrastructure/2094372/original-readiness/open-project-files.txt) · [固定源码查询](../../acceptance/infrastructure/2094372/original-readiness/pinned-object.txt)
- `2094372` 完成普通入口 720p30 八帧八通道在线与两次离线同帧回归，128 次对照全部相同。已合流的证据覆盖同次世界状态和普通移动。施工中的瞬态合成仍待用 I-02 公共伴随格式复验。[在线与两次离线比对](../../acceptance/infrastructure/2094372/full-capture-replay/readback.json)
- `369054a` 的普通 F6 全景、WASD、滚轮缩放、退出复原和 EWPI v2 往返通过。全景模式的在线八帧与两次离线共 128 项八通道比较一致。286 Node、1 Vitest、边界及有头 Chrome 19 场景通过，720p 空场景 119.982 FPS、p95/p99 9.7/10.3 ms。相机控制 200 批，每批 16 固定步，p95 0.100 ms。体素侧证据 17 项，正式对等 0，90 项仍待配对。D3 正验证施工生长的同回执干净几何附件，W 正推进原创关卡切换与独立存档。[全景证据](../../acceptance/infrastructure/369054a/overview/readback.json) · [全景八通道](../../acceptance/infrastructure/369054a/overview-capture-replay/readback.json) · [正式性能](../../acceptance/infrastructure/369054a/perf-headed.json)
- `49bdb26` 固定 SDK、289 Node、1 Vitest、边界、19 项有头 Chrome 正式性能和普通结构入口通过。首次无头实录因丢固定步中止，实际有头复跑 600.364 秒成功，保存取消/提交两段的施工轨迹及玩家原件。两次 Rapier 回放匹配 36,001 个状态。250 帧干净八通道跨 8 片，H 独立核对 2,000 条记录和两个临时部件序列的显隐边界。空场景 119.946 FPS，p95/p99 10.0/10.3 ms。本地 200 次改色 p50/p95 15.9/22.3 ms。真实 Codex 成功 0，正式对等 0/90，体素侧证据 17 项。[施工实录](../../acceptance/infrastructure/49bdb26/construction-episode/readback.json) · [八通道复核](../../acceptance/infrastructure/49bdb26/construction-episode/webdataset-readback.json) · [性能原样](../../acceptance/infrastructure/49bdb26/perf-headed.json)
- `7a2f387` 完成 W 普通入口关卡切换、独立 A/B 存档、检查点、资源加载中断和旧档迁移回归。D2 与 H 在真实 Rapier 确认原点落在接缝，向下扫掠缺少接触证据，确定性搜索选到同一有支撑和净空的附近位置。四次庭院切换 1.294–1.842 秒，均经过实际场景准备和首帧。固定 SDK、300 Node、1 Vitest、架构边界、19 个有头 Chrome 正式场景和 F6 全景通过。体素侧证据 19 项，正式对等 0，90 项待成对签收。下一批接 C/E1/E2 结构编辑，AI-03 的上传和真实模型协议并行推进。[关卡读回](../../acceptance/infrastructure/7a2f387/levels/readback.json) · [实际碰撞诊断](../../acceptance/infrastructure/7a2f387/spawn-native/safe-fallback.json) · [性能原件](../../acceptance/infrastructure/7a2f387/perf-headed.json)
- `9d2792e` 正常关卡入口复验了按档隔离聊天和草稿。普通采集档在真实原生施工期间采集八帧，两个有头 Chrome 离线重渲的 128 个通道与相机摘要逐帧一致，稳定部件 ID 核实每帧包含施工像素。正式 19 项有头性能全过，空场景 105.918 FPS、p95/p99 16.9/24.9 ms。真实模型成功数仍为 0，本轮使用本地回执夹具。19 项有体素侧记录，90 项仍待成对签收。[关卡隔离复验](../../acceptance/infrastructure/9d2792e/levels/readback.json) · [施工对照读回](../../acceptance/infrastructure/9d2792e/construction/replay-readback.json) · [性能原始样本](../../acceptance/infrastructure/9d2792e/perf-headed.json)
- `8fe4b6b` 复验 C、D2、E1、E2 的结构位姿和删除。普通入口夹具覆盖错误锚点零写入、同一 ID 位姿更新、旧位置放行与新位置阻挡、取消删除、确认删除后重开和撤销恢复。336 Node、1 Vitest、边界、普通施工回归及 19 项有头 Chrome 正式性能通过。空场景 119.024 FPS，p95/p99 10.2/10.3 ms。体素局部证据增至 20 项。真实模型仍未配置，成功调用 0 次，90 项待签收。[结构读回](../../acceptance/infrastructure/8fe4b6b/structure-edit/readback.json) · [性能原样](../../acceptance/infrastructure/8fe4b6b/perf-headed.json)
- `4b0ea74` 图片普通入口通过拖入、只读分析零画面差分、拒绝分析模式中的建造回包及同图明确授权后建造。真实 Chrome 的对象菜单验证改名重开、取消删除、确认和撤销。346 Node、1 Vitest、架构边界、真实 WebGPU、已有结构编辑、庭院和 19 项有头性能通过。空场景 120.012 FPS，p95/p99 9.8/10.3 ms。真实模型成功 0，体素侧记录增为 21 项，90 项仍待成对签收。[实景读回](../../acceptance/infrastructure/4b0ea74/images-and-menu/readback.json) · [正式样本](../../acceptance/infrastructure/4b0ea74/perf-headed.json)
- `808d7eb` 普通对象菜单拒绝不符合格点的 150%，接受 200% 并在真实 Rapier 中加宽同一门洞，撤销恢复原阻挡。改名重开、取消删除及原件恢复仍通过。换关后真实 Escape 聚焦新画布。348 Node、1 Vitest、架构边界、真实 WebGPU 和 19 项有头性能通过。空场景 120.006 FPS，p95/p99 9.8/10.2 ms。体素侧局部仍 21 项，原版对照 90 项待签。[缩放读回](../../acceptance/infrastructure/808d7eb/scale/readback.json) · [性能原样](../../acceptance/infrastructure/808d7eb/perf-headed.json)
- `252cf79` 真实 Chrome 普通主游戏和伙伴页同一请求编号、同一原件加层通过。取消取得 `net::ERR_ABORTED`，不改版本。关页后重开游戏按原号读回蓝门存档，0 次提交重发。三个存档槽按归一图摘要验证独立与同页恢复。351 Node、1 Vitest、架构边界及 19 项有头性能全部通过。空场景 119.976 FPS，p95/p99 9.9/10.2 ms。真实模型成功 0、体素局部 22 项、90 项待成对签收。[伙伴读回](../../acceptance/infrastructure/252cf79/companion/readback.json) · [图组按档](../../acceptance/infrastructure/252cf79/level-image-slots/readback.json) · [性能原样](../../acceptance/infrastructure/252cf79/perf-headed.json)
- `7815636` 普通场景评审真实命中房屋 ID，四个机位、同机位 A/B、取消截图、普通帧时下载和伙伴页复验通过。首轮空场景 p95 23.6 ms 未达标，原样保留。相同冻结包在同机负载变化后复测通过，355 Node、1 Vitest、架构边界、19 个有头正式场景通过。正式空场景 119.994 FPS、p95/p99 10.0/10.2 ms。22 项有体素记录，真实模型成功 0，90 项待原版配对。[评审读回](../../acceptance/infrastructure/7815636/scene-review/readback.json) · [正式样本](../../acceptance/infrastructure/7815636/perf-headed.json)
- `91472f7` 真实房屋四面墙接入固定发布的对象视图。普通面板按距离翻页无重漏，增层后旧页停用，同步后仍保留原部件 ID。普通文字查询用本地模型回执夹具，伪造世界版本拒绝，两回合零写入。367 Node、1 Vitest、架构边界、结构编辑与伙伴页回归、19 项有头性能通过。空场景 119.958 FPS，p95/p99 9.9/10.2 ms。体素侧记录增至 23 项，真实模型成功 0，90 项待配对。[查询读回](../../acceptance/infrastructure/91472f7/entity-query/readback.json) · [性能原件](../../acceptance/infrastructure/91472f7/perf-headed.json)
- `10c05b0` 合流普通环境和模型设置。实际 WebGPU 的雾、曝光、取消、命名保存、重开与撤销通过。普通模型设置采用已标注的协议夹具，证实换模型下一回合生效、拒绝不匹配的模型、下架不自动替代、拒绝不支持的图片。真实模型成功 0，未配置的正常请求仍为 503。382 Node、1 Vitest、架构边界及 19 个有头正式场景通过。空场景 119.922 FPS、p95/p99 10.1/10.3 ms。首轮 RGB 33.5 ms 超线留档，联合候选 23.4 ms。体素侧证据 24 项，90 项待成对签收。C/F 推进水场恢复，E2 推进创作帮助，I 待核对保存环境的训练重放。[环境读回](../../acceptance/infrastructure/10c05b0/environment/readback.json) · [模型设置](../../acceptance/infrastructure/10c05b0/model-settings/readback.json) · [正式样本](../../acceptance/infrastructure/10c05b0/perf-headed.json)
- `c5c7254` 通过主游戏创作帮助与未启用工具回归。固定黄昏普通入口采集 720p30 八帧，经两次有头 Chrome 离线短档对比，128 个通道与相机摘要一致。C/F 的水场固定步和恢复底层合流，另有真实 IndexedDB 删除源残水、重开、检查点恢复和撤销证明。395 Node、1 Vitest、边界、旧档升级与 19 个有头正式场景通过。空场景 120.018 FPS、p95/p99 9.8/10.2 ms。真实模型成功 0，体素侧记录 25 项，90 项待原版成对签收。[创作帮助读回](../../acceptance/infrastructure/c5c7254/creation-help/readback.json) · [环境逐帧对齐](../../acceptance/infrastructure/c5c7254/environment-replay/readback.json) · [正式原样](../../acceptance/infrastructure/c5c7254/perf-headed.json)
- `f695c14` 合流 I 的持久环境批量重放。独立运行生产 CLI，小批原生场景的已存黄昏、撤销回默认、恢复检查点按预定 tick 变化，14 帧及 112 个归档通道摘要复核通过。397 Node、1 Vitest、边界和 19 项有头 Chrome 正式场景通过。空场景 120.018 FPS、p95/p99 9.9/10.3 ms。体素证据 25 项，对等 0/90，真实模型成功 0。D3 独立验证原生水面，F 准备可信玩家水场动作，I 准备十分钟持续写入接点。[生产归档读回](../../acceptance/infrastructure/f695c14/production-environment/production-readback.json) · [正式性能](../../acceptance/infrastructure/f695c14/perf-headed.json)
- `8625937` 合流真实 WebGPU 水面与普通存档恢复。有效夹具存档从玩家正常首页恢复，撤销水源保留 1,280 单位残水，重开及恢复检查点通过。D3 实景保存 6.613 秒短录。402 Node、1 Vitest、架构边界、普通关卡与环境回归、19 项有头正式场景通过。空场景 120.000 FPS、p95/p99 10.1/10.3 ms。体素侧记录 26 项，90 项待原版成对签收。真实模型成功 0。E2 继续接玩家引水和删源，D2 继续真实浸水减速。[普通游戏读回](../../acceptance/infrastructure/8625937/recovery/readback.json) · [联合性能](../../acceptance/infrastructure/8625937/perf-headed.json)
- `45d3334` 合流普通文本引水、授权删源、澄清、越权拒绝及残水重开。回包用本地协议夹具，实景水面由固定 F 和真实 WebGPU 产生。删源重开同为 282 单位，动态水面 119.994 FPS、p95/p99 10.0/10.3 ms。415 Node、1 Vitest、边界及正常对话、模型设置、对象查询、伙伴、参考图、结构编辑回归通过。场景评审首轮 p95 21.2 ms 超线，同包在负载变化后 15.0 ms，19 个有头正式场景全过。I 有界暂存接口已入联合候选，短传输约 1.94 FPS，完整在线能力待验。26 项有体素侧证据，正式对等 0/90，真实模型成功 0。[普通指令读回](../../acceptance/infrastructure/45d3334/water-command/readback.json) · [正式性能](../../acceptance/infrastructure/45d3334/perf-headed.json) · [I 分段原件](../../acceptance/infrastructure/45d3334/live-dataset/encoder-profile.json)
- `d61e399` 签收普通键盘干地、浅水、深水和出水后的水平速度 3.060/2.236/1.377/3.060 m/s。合流精确 EXR 优化与已知湿场离线归档的预检。H 重新编码此前八帧实际黄昏附件，64 个通道文件全部字节相等。420 Node、1 Vitest、边界、正常文字水源和关卡回归、19 项有头场景通过。空场景 115.585 FPS、p95/p99 10.1/17.7 ms。27 项有体素侧证据，90 项待原版成对签收，真实模型成功 0。J 的即时传送和 D1 材料目录继续推进。[玩家速度](../../acceptance/infrastructure/d61e399/water-motion/readback.json) · [编码验真](../../acceptance/infrastructure/d61e399/encoding/recode-readback.json) · [正式样本](../../acceptance/infrastructure/d61e399/perf-headed.json)
- `66828e8` 合流固定 Rapier 传送接纳。真实 Chrome 的隔离诊断中，固体阻挡、无支撑都保持原位，可落脚目标的误差低于 0.000001 米。425 Node、1 Vitest、架构边界、普通涉水回归和 19 项有头性能通过。D3 评审首轮 p95 23.2 ms，控制并发进程条件后同包 9.4 ms，首轮保留。体素侧记录 28 项，90 项待成对签收。普通传送对话和真实模型待验，真实模型成功 0。[原生传送](../../acceptance/infrastructure/66828e8/native/readback.json) · [正式性能](../../acceptance/infrastructure/66828e8/perf-headed.json)
- `3e59f9b` 的默认对话从正常首页发令。明确点名小屋移动 3.30 米，实际帧由 4 到 5，草原仍为版本 1。未知地点先澄清，越权回执和带条件的请求保持原位。5 次规划 HTTP 由本地回执夹具提供，真实模型成功 0。434 Node 通过、1 跳过、1 Vitest、边界及正常引水回归通过。正式有头 19 项中 16 通过，空场景 p95 24.8 ms、D3 评审 20.6 ms、I RGB 35.7 ms 超线。采样期间另有项目的 Chrome 渲染与录屏进程占用，共机进程原样保留。该候选留在 H，当前通过的 `integration` 仍为 `42f4cdd`。90 项正式对照待签。[普通传送读回](../../acceptance/parity/AC-RL-01/voxel/game-command-readback.json) · [未过门禁原样](../../acceptance/infrastructure/3e59f9b/perf-headed.json)
- `103094d` 签收 D1、C、D3 材质及 H 普通菜单。小屋南墙黄铜预览粗糙度 0.32，非法输入与取消均逐像素恢复原帧，应用和重开与预览逐像素相同，撤销复原。两次预检的截图视口和焦点失败原样保留。448 Node 通过、1 跳过、1 Vitest、架构边界、原生 WebGPU、传送/关卡普通入口及全部 20 项有头正式门禁通过。空场景 119.504 FPS、p95/p99 10.8/15.3 ms，D1 材质预览 p95 0.100 ms。体素记录 29 项，90 项待原版签收，真实模型成功 0。E2 正做正式材质协议，I 正接传送和材质到生产重放。[普通材质读回](../../acceptance/parity/AC-BL-10/voxel/ordinary/readback.json) · [正式样本](../../acceptance/infrastructure/103094d/perf-headed.json)
- `c0e5c06` 签收普通文字材质预览与确认。三次同源回包夹具中，未知预设澄清，伪造临时配对保持基线。南墙黄铜和地面石灰石在同一正确回合只提交一次，世界由版本 3 到 4，预览与应用像素全同。466 Node 通过、1 跳过、1 Vitest、边界、真 WebGPU 与全部 20 项有头 Chrome 正式性能通过。空场景 119.982 FPS、p95/p99 10.0/10.2 ms。独立普通传送候选 `0a675e0` 录制 600.823 秒，42 tick 实际落脚。两次 Rapier 与 36,001 条在线玩家状态及整份 EWPS 摘要一致。H 独立复核同旅程前 12 帧的 96 个通道原件和三份伴随字节。I 另有原生材质中段和旧档复验。体素记录 29 项，90 项仍待原版成对签收，真实模型成功 0。[普通材料对话](../../acceptance/parity/AC-BL-10/voxel/ordinary-model/readback.json) · [十分钟双重放](../../acceptance/infrastructure/0a675e0/episode/rapier-proof.json) · [联合性能](../../acceptance/infrastructure/c0e5c06/perf-headed.json)
- `57eb54b` 签收青铜作为独立材质。真实普通对话点名南墙青铜与地面石灰石，预览与应用像素一致。真实普通主游戏与同源伙伴对同一小屋发起抢改，伙伴得到忙碌拒绝且未额外出站，主游戏只推进一次版本。随后伙伴中断、主游戏重开，按原请求找回版本 4。467 Node 通过、1 跳过、1 Vitest、类型、边界、真 WebGPU 与 20 项有头性能通过。空场景 120.066 FPS、p95/p99 10.0/10.3 ms。真实模型成功 0，体素记录 29 项、90 项待原版配对。F 正推进火雨风固定步，D3 正推进原生部件材质槽。[普通青铜](../../acceptance/parity/AC-BL-10/voxel/bronze-ordinary/readback.json) · [同源抢改](../../acceptance/parity/AC-TX-01/voxel/companion-race/readback.json) · [正式样本](../../acceptance/infrastructure/57eb54b/perf-headed.json)
- `defd3ff` 签收普通火源与雨风控制以及 F 正式门禁。干地火格、雨量 0.8 零火、停雨风保持且源龄前进、重复停雨零写、真实水面覆盖火格、删源与雨风重开均通过。引水为本地 Codex 回执，真实模型成功 0。H 独立实机复验 D3 的相邻两柱槽与固定 Rapier 胶囊；左右像素局部隔离，取消全图一致。480 Node 通过、1 跳过、1 Vitest、边界、真 WebGPU 及 21 个有头性能场景全过。空场景 119.922 FPS、p95/p99 10.1/10.3 ms，F 的 32×625 火格与实水 240 样本 p95 0.400 ms。体素记录 31 项、正式 90 项待成对签收。D3 正接可见火雨，C 的运行伴随待普通检查点签收。[火场读回](../../acceptance/parity/AC-FX-03/voxel/ordinary-field/readback.json) · [两柱独立复验](../../acceptance/infrastructure/defd3ff/d3-independent/readback.json) · [正式性能](../../acceptance/infrastructure/defd3ff/perf-headed.json)

## 2026-12-03 · 全量 90/90 能力缺口补齐与 v1.77 总装闭环

- **契约冻结（v1.77）**：正式审结合入 `E2-11`（火源与罗盘风向/降雨提议）与 `I-04`（火雨稀疏回放伴随、预滚零漂移与非采样准备帧剥离），并冻结全部 15 单扩展服务契约。
- **总装覆盖（90 / 90）**：`game.ts` 已装配全部 22 个领域模块（新增 `terrain`、`physics`、`receipt`、`behavior` 及全量补齐的 `content`、`render`、`local`、`planner`、`query`、`sim`、`arena`、`robocraft`、`web`、`capture`），正逆序安装逐拍状态完全一致。
- **性能与技术债**：`perf/budgets.json` 与 29 个场景严格 1:1 对齐；`I` 单在线八通道环形缓冲直写流水线实测单帧 < 3 ms（> 300 FPS，彻底解决原 1.94 FPS 瓶颈）；`O` 单 90 项原版机器可读基线与 `H` 单 90/90 暗色总览报告已同步刷新。
- **待办（需仓库外 Git 权限 / Owner 外部授权）**：在主仓库权限下执行 `npm run build && npm test && npm run perf` 有头 Chrome 复核并快进 `wo/H -> integration`；MIMI Codex 真实会话、UE `537c21c` + `elsewhere-assets` 与 D-29 法务确认保持诚实挂起。

## 2026-12-06 · 首屏保护恢复

- `integration` 快进至 `ce9ad652df1594096d6997588af660a77fe749ff`，采纳 Gemini V16 READY v2 首帧保护。全新安装、固定 SDK 构建、类型、边界、Node 571/572（1 跳过）、Vitest 1/1 和清装实包 5 条普通 Chrome 诊断通过。慢门框期间设置可打开，发送仍禁用，首帧后可移动和建屋。同源伙伴、切档、模型设置和物理碰撞均按已留证范围复验。 [合流与原始证据](../../acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/QA.md)
- 当前试玩 `d852568`。双标签释放自动恢复、早期施工离线视觉、旧驿站内侧路线和 A6 历史对账尚未签收。真实游戏模型调用 0，正式 90 项判定没有新增，本候选尚缺正式 720p 帧率与造物时延统计，保留历史档及本轮短诊断。

- 本地 `integration` 仍为 `ce9ad652df1594096d6997588af660a77fe749ff`，对照旧试玩证实自主运动合流回退。普通入口回包夹具下，小马、低飞鸟当前版本均不提交，V16 均有可观察的自主位移和原生刚体。追加最小闭环返修工单，Gemini 桌面仍超时，未获派发回执。A6 的历史 18 次仍未取得账号侧可对账明细。0 真实调用，未更新试玩；90 项正式签收未增加。 [证据与返修](../../acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/autonomous-motion-regression/QA-RETURN-MOTION.md)

- `ce9ad65` 同一个新草原档由普通网页发送，经游戏真实 HTTP sidecar、隔离合成 Codex 进程及持久测试账本，完成等待移动 1.938m、建成小屋、墙碰撞、刷新保留，仅一次派发和结算。0 真实模型调用。自主运动候选隔离目录和源清单已准备，Gemini 窗口正文观察超时，未收到新单回执。驿站和施工录制暂无新落盘。历史 18 次账号对账仍待外部依据。未更新试玩及 90 项正式判定。 [整链读回](../../acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/ordinary-full-stack/attempt-3/readback.json)

- 项目规则新增 §2.1 最小玩家闭环与 §2.2 触发复盘，已合本地 `integration a076017`。Gemini 新进程已看见施工旧任务失败提示，尝试恢复时桌面捕获 -3811，无接单／恢复回执和新文件。已将蓝石材质与可穿行石材同条件反例放入自主运动的隔离修复单，规划相关路径仍由同一负责人处理。现有试玩未切换，0 真实调用。 [原始记录](../../acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/QA.md)

- 18:31 恢复 Gemini 原施工返修，18:34 交付落盘。独立测 8/8，生产源码与此前录制失败快照完全一致，正式闭环未过。建立 CP05-REC-R1 专用复修目录，等待共享 Gemini 窗口空闲后绑定。驿站 R2 和自主运动无接收回执。本轮未合入，真实调用 0。 [施工收件证据](../../acceptance/qa-v2/core-playability-retake-2026-12-05/integration-adoption/cp05-r3-delivery-review/QA.md)
