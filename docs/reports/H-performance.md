# H · 时延与帧率总表

Chrome 158.0.8127.108，Apple M2 Pro。主表为候选 `2094372f1562d50e5e52ab480c3e9f9d5f8abd59`，使用固定 ForgeaX SDK，18 个正式场景均在实际有头 Chrome 通过。百分位按最近秩计算，单位为毫秒。构建、273 项 Node、1 项 Vitest 和架构检查通过。[原始样本与预算](../../acceptance/infrastructure/2094372/perf-headed.json) · [候选身份](../../acceptance/infrastructure/2094372/candidate-manifest.json)

## 需求 §3 的硬线

| 项目 | 要求 | 已测范围与结果 |
| --- | --- | --- |
| 输入至可见收令反馈 | p95 ≤ 100 ms | 200 次本地门框改色的回显代理 p95 **15.1 ms**。真实模型和其他流程的视觉反馈待测。 |
| 本地短指令 | p50 ≤ 150 ms、p95 ≤ 350 ms | 普通入口显式选择快道，门框改色 200/200，提交 p50 **16.4 ms**、p95 **20.8 ms**。全指令集的首帧实际变化待测。 |
| 热配方 | 粗框 p95 ≤ 500 ms、可见且可进入 p95 ≤ 2 s | 普通入口小屋功能旅程通过。没有至少 40 次完整粗框至可进入的计时。 |
| 开放创作 | 粗框 p95 ≤ 3 s、首段 p95 ≤ 8 s、整体 p50 ≤ 15 s 与 p95 ≤ 30 s | 实际 Codex 成功样本 0。普通入口配置失败后无世界提交。独立记录的普通窗口有粗框及取消证据，规划来源是本地夹具。[真实入口读回](../../acceptance/infrastructure/2094372/model-unconfigured/readback.json) · [夹具旅程](../../acceptance/infrastructure/2094372/preview-ui/readback.json) |
| 澄清或拒绝 | 本地 p95 ≤ 350 ms、模型 p95 ≤ 3 s，零世界差分 | 拒绝有局部诊断，需按正式旅程实测本地和实际模型，现无完整样本。 |
| 运行帧时 | 60 FPS、p95 ≤ 20 ms、p99 ≤ 33 ms；1280×720，1080p 复查 | 两档各 240 样本。720p 有头实测 **119.934 FPS**，p95/p99 **9.6/10.1 ms**。较早的 `111bdb0` 1080p 为 **60.003 FPS**，p95/p99 **16.8/16.8 ms**。`b774ea8` 无头两次有长间隔并低于 FPS 门槛。十条活跃规则及复杂实景待测。[1080p 原样](../../acceptance/infrastructure/111bdb0/1080p-empty-webgpu.json) · [无头失败原样](../../acceptance/infrastructure/b774ea8/B-empty-isolated.json) |
| 区块编辑 | 入队到可见且可碰 p95 ≤ 120 ms，主线程每帧 ≤ 4 ms | 隔离的两个区块同一版本生成网格和原生碰撞，过滤空邻区后的 Worker 准备记录一次 **23.4 ms**，固定步内的入队与世界指针交换 **0.2 ms**。原生接纳在下一次引擎 step 完成。完整玩家入口分位数待测。[网格和碰撞读回](../../acceptance/infrastructure/111bdb0/chunk-admission/occupied.json) |

## 集成场景原始样本

| 工作单与测量点 | 样本 | p50 | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| B 720p 空场景帧间隔 | 240 | 8.3 | 9.6 | 10.1 |
| H 1080p 空场景帧间隔 | 240 | 16.7 | 16.8 | 16.8 |
| C 隔离 IndexedDB 持久确认 | 30 | 0.5 | 0.8 | 1.0 |
| C 分阶段内核调度 | 300 | 0 | 0.1 | 0.1 |
| D1 配方版本复制 | 30 | 0.3 | 0.5 | 0.6 |
| D2 角色固定步输入 | 240 | 0.1 | 0.2 | 0.5 |
| D3 区块 Worker 网格与碰撞准备 | 80 | 2.2 | 2.5 | 6.9 |
| D3 同回执 RGB 和可见面，480×270 | 8 | 9.9 | 10.9 | 10.9 |
| E1 粗框 CPU 排程 | 200 | 0.05000 | 0.06250 | 0.25625 |
| E1 生长 CPU 固定步 | 3600 | 0 | 0.00625 | 0.00625 |
| E1 本地解析 | 200 | 0 | 0.0005 | 0.001 |
| E2 合成 64 模块结构候选解析 | 100 | 0.2 | 0.3 | 0.4 |
| E3 对话回显代理 | 24 | 16.6 | 18.2 | 18.3 |
| F 闭域水场求解 | 240 | 0.2 | 0.2 | 0.3 |
| G1 私有计分固定步 | 240 | 0 | 0 | 0.1 |
| G2 8,192 格装配预检 | 160 | 1.0 | 1.1 | 1.4 |
| H 普通门框改色提交 | 200 | 16.4 | 20.8 | 22.3 |
| H 同批输入回显代理 | 200 | 12.8 | 15.1 | 16.0 |
| I 双通道采集与编码，720p | 60 | 16.3 | 20.5 | 22.2 |
| J 周期规则固定步 | 300 | 0 | 0.1 | 0.1 |
| W 独立准备最大容量关卡 | 160 | 0.9 | 1.0 | 1.6 |
| W 经公开服务准备同关卡 | 160 | 0.8 | 1.0 | 1.5 |

部分短耗时被 Chrome 量化为 0。E1 的数值覆盖 CPU 调度。普通入口回归覆盖角色墙边退开、真实施工、占据出生点后的重载和 30 帧 RGB 与相机采集。[角色与对话](../../acceptance/infrastructure/2094372/interaction/readback.json) · [普通入口采集](../../acceptance/infrastructure/2094372/capture/readback.json)

## 全景候选实测

`369054a56c30713ae387fc96a108fae89a653662` 以相同固定 SDK 和同一有头 Chrome 跑完 19 个场景，全部达标。空场景为 119.982 FPS。下表列出新增全景控制和输入、帧率相关的本轮样本。[19 个场景原始样本](../../acceptance/infrastructure/369054a/perf-headed.json)

| 测量点 | 样本 | p50 ms | p95 ms | p99 ms |
| --- | ---: | ---: | ---: | ---: |
| B 720p 空场景帧间隔 | 240 | 8.3 | 9.7 | 10.3 |
| D2 每批 16 个全景固定步和读取 | 200 | 0 | 0.100 | 0.100 |
| H 普通门框改色提交 | 200 | 15.8 | 25.1 | 29.5 |
| H 同批输入回显代理 | 200 | 11.7 | 14.9 | 15.8 |

## 关卡切换候选

`7a2f387cd6ab973b328af80cea64a15edf7ec4aa` 的 19 个有头 Chrome 正式场景全部达标。1280×720 空场景 240 样本，119.922 FPS、帧时 p95/p99 10.1/10.3 ms。本地门框改色 200/200，提交 p50/p95 16.0/19.8 ms，收令反馈代理 p95 14.7 ms。W 的独立和注册表准备各 160 样本，p95 均为 1.0 ms。四次实际庭院切换的耗时为 1842.0、1358.3、1294.0 和 1805.5 ms，覆盖真实资产、持久档、碰撞准备和可见首帧。[正式原始样本](../../acceptance/infrastructure/7a2f387/perf-headed.json) · [关卡切换原始样本](../../acceptance/infrastructure/7a2f387/levels/readback.json)

## 施工在线采集候选

`9d2792e91dd6f3fe9da2bbc49fd6a7d2e237e263` 的 19 个有头 Chrome 正式场景全部通过。1280×720 空场景 240 样本，105.918 FPS，p95/p99 16.9/24.9 ms。普通本地编辑 200/200，提交 p50/p95 15.9/20.5 ms，反馈代理 p95 15.1 ms。真实 WebGPU 原生施工八帧另有连续固定步和逐通道原样记录。[19 个场景原样](../../acceptance/infrastructure/9d2792e/perf-headed.json) · [八通道对照](../../acceptance/infrastructure/9d2792e/construction/replay-readback.json)

## 结构编辑候选

`8fe4b6bebdce58d7ef1cfa1d0b1310d050546340` 的 19 个有头 Chrome 正式场景全部通过。空场景 240 样本，119.024 FPS、p95/p99 10.2/10.3 ms。本地编辑 200/200，提交 p50/p95 15.5/19.2 ms，反馈代理 p95 15.0 ms。独立 E1 公共入口的相对移动加旋转 CPU p50/p95 0.083/0.382 ms（240 次），E2 解析和同回合原文核对 CPU p50/p95 0.0249/0.0395 ms（200 次）。普通结构编辑的夹具旅程证明碰撞及事务结果，未计真实模型时延。[正式性能原件](../../acceptance/infrastructure/8fe4b6b/perf-headed.json) · [E1 原始样本](../../acceptance/infrastructure/8fe4b6b/module-samples/E1-readback.json) · [E2 原始样本](../../acceptance/infrastructure/8fe4b6b/module-samples/E2-parse-samples.json)

## 参考图与对象菜单候选

`4b0ea74919467cf22c8ea3af20fb288789a1a4da` 的 19 个有头 Chrome 正式场景全部通过。空场景 240 样本，120.012 FPS、p95/p99 9.8/10.3 ms。普通本地编辑 200/200，提交 p50/p95 16.6/22.0 ms，输入反馈代理 p95 14.8 ms。参考图普通入口本轮仅测到本地回包和实际媒体读回，真实模型时延无样本。[性能原件](../../acceptance/infrastructure/4b0ea74/perf-headed.json) · [普通参考图读回](../../acceptance/infrastructure/4b0ea74/images-and-menu/readback.json)

## 对象缩放候选

`808d7ebfc9974a347ca060455c97e1bba741bc06` 的 19 个有头 Chrome 正式场景全部通过。1280×720 空场景 240 份，120.006 FPS、p95/p99 9.8/10.2 ms。普通本地编辑 200/200，提交 p50/p95 19.0/25.2 ms，反馈代理 p95 15.0 ms。原生放大和撤销的可通行验证随同一普通入口读回。[性能原件](../../acceptance/infrastructure/808d7eb/perf-headed.json) · [接触读回](../../acceptance/infrastructure/808d7eb/scale/readback.json)

## 网页伙伴候选

`252cf79945dfa4b6af9f3d79b82739e05edf6010` 的 19 个有头 Chrome 正式场景全部通过。1280×720 空场景 240 份，119.976 FPS、p95/p99 9.9/10.2 ms。普通本地编辑 200/200，提交 p50/p95 17.1/21.2 ms，输入反馈代理 p95 15.0 ms。伙伴路径定位到普通 UI、浏览器跨页、模型夹具及现实存档写回，未计真实模型延迟。[正式样本](../../acceptance/infrastructure/252cf79/perf-headed.json) · [伙伴入口读回](../../acceptance/infrastructure/252cf79/companion/readback.json)

## 场景评审候选

`7815636aeed06159e227c16ee8f807673d1276da` 的首次空场景 p95 为 23.6 ms。同包复测的空场景探针 p95 9.8 ms，之后 19 个有头正式场景全部通过。720p 空场景 240 份正式样本，119.994 FPS、p95/p99 10.0/10.2 ms。普通本地编辑 200/200，提交 p50/p95 17.0/21.0 ms，反馈代理 p95 14.9 ms。另保留普通游戏界面下载的原始帧间隔 193 份。[首次读回](../../acceptance/infrastructure/7815636/contended-empty-probe/readback.json) · [正式性能样本](../../acceptance/infrastructure/7815636/perf-headed.json) · [普通游戏原样](../../acceptance/infrastructure/7815636/scene-review/frame-times.json)

## 对象查询候选

`91472f7` 的 19 个有头 Chrome 正式场景全部通过。1280×720 空场景 240 份正式样本，119.958 FPS、p95/p99 9.9/10.2 ms。普通本地编辑 200/200，提交 p50/p95 16.9/22.6 ms，反馈代理 p95 14.9 ms。真实模型查询延迟无样本，普通主场景夹具用于核对结果、页游标和只读性。[性能原样](../../acceptance/infrastructure/91472f7/perf-headed.json) · [对象查询读回](../../acceptance/infrastructure/91472f7/entity-query/readback.json)

## 环境与模型设置候选

`10c05b0` 的 19 个有头 Chrome 正式场景通过。空场景 240 个样本，119.922 FPS、p95/p99 10.1/10.3 ms。普通本地改色 200/200，p50/p95 16.9/24.6 ms，输入反馈代理 p95 14.9 ms。RGB 采集样本 60 个，p95 23.4 ms。较早的 `05a8cc9` RGB 采集 p95 33.5 ms，超过 33 ms 预算。真实模型时延暂无。E2 同源低成本模型目录夹具 20 个本地往返，p50/p95 117.2/403.0 ms，含夹具进程启动。[正式原样](../../acceptance/infrastructure/10c05b0/perf-headed.json) · [首次超线原样](../../acceptance/infrastructure/05a8cc9/perf-headed.json) · [E2 本地往返原样](../../acceptance/parity/AC-AI-04/voxel/fixture-readback.json)

## 创作帮助与环境重放候选

`c5c7254` 的 19 个有头 Chrome 场景通过。空场景 240 份，120.018 FPS、p95/p99 9.8/10.2 ms。普通改色 200/200，p50/p95 17.1/22.3 ms，输入反馈代理 p95 14.6 ms。RGB 读回 60 份，p95 21.1 ms。既有水场固定步场景 240 份，p95 0.200 ms。E2 创作帮助真实 Chrome 查询按 100 批每批 80 次采样，折算单次 p50/p95 0.0125/0.0150 ms。该指标为本地检索。[正式原始样本](../../acceptance/infrastructure/c5c7254/perf-headed.json) · [创作帮助测量原件](../../acceptance/parity/AC-QS-07/voxel/fixture-readback.json) · [黄昏八通道对齐](../../acceptance/infrastructure/c5c7254/environment-replay/readback.json)

## 环境生产归档候选

`f695c14` 的 19 项有头正式场景通过。空场景 240 份，120.018 FPS、p95/p99 9.9/10.3 ms。普通本地改色 200/200，p50/p95 17.2/24.4 ms，输入反馈代理 p95 14.5 ms。真 WebGPU 的 RGB 采集 60 份，p95 22.1 ms。另从合成权威日志生产导出 14 帧 720p30，端到端归档耗时 4.973 秒，含浏览器与写盘。真实模型时延暂无样本。[正式性能原样](../../acceptance/infrastructure/f695c14/perf-headed.json) · [生产批次日志](../../acceptance/infrastructure/f695c14/production-environment/production.log)

## 水场恢复候选

`8625937` 的 19 项有头 Chrome 正式场景通过。空场景 240 份，120.000 FPS、p95/p99 10.1/10.3 ms。普通本地改色 200/200，p50/p95 17.9/23.5 ms，输入反馈代理 p95 14.7 ms。RGB 采集 60 份，p95 19.4 ms。D3 独立的 480×270 水面实景 449 个帧时样本 p95 10.3 ms，四个满湿区块准备 240 次，p95 0.358 ms。两组帧时有不同分辨率和场景负载。[联合样本](../../acceptance/infrastructure/8625937/perf-headed.json) · [水面独立原样](../../acceptance/parity/AC-FX-02/voxel/isolated-native-water-bdf3332/readback.json)

## 普通文字水源候选

`45d3334` 的 19 项有头正式场景通过。空场景 240 份，120.036 FPS、p95/p99 9.9/10.3 ms。普通改色 200/200，p50/p95 17.9/22.4 ms，反馈代理 p95 14.4 ms。D3 正式评审读回首轮 p95 21.2 ms，进程负载改变后同冻结包复验 p95 15.0 ms，门槛 20 ms，分别各 8 次。普通入口动态水面 240 份，119.994 FPS、p95/p99 10.0/10.3 ms。I 的有界传输四帧用时约 2.06 秒，编码与传输不满足连续 30 FPS。真实模型时延暂无。[首轮](../../acceptance/infrastructure/45d3334/perf-headed-first.json) · [复验](../../acceptance/infrastructure/45d3334/perf-headed.json) · [实际流水帧时](../../acceptance/infrastructure/45d3334/water-command/readback.json) · [传输样本](../../acceptance/infrastructure/45d3334/live-dataset/readback.json)

## 普通玩家涉水候选

`d61e399` 的 19 项有头正式场景通过。空场景 240 份，115.585 FPS、p95/p99 10.1/17.7 ms。D3 评审读回 p95 12.9 ms，RGB 采集 p95 20.8 ms。正常键盘路线的干、浅、深、出水速度中位数分别为 3.060、2.236、1.377、3.060 m/s。I 的四帧编码分段及 H 的 64 个字节核查另附。[正式原始样本](../../acceptance/infrastructure/d61e399/perf-headed.json) · [普通路线速度](../../acceptance/infrastructure/d61e399/water-motion/readback.json) · [编码样本](../../acceptance/infrastructure/d61e399/encoding/production-motion-compare.json)

## 原生传送接纳候选

`66828e8` 的 19 项有头正式场景通过。空场景 240 份，119.940 FPS、p95/p99 10.0/10.3 ms。D3 评审首轮 p95 23.2 ms，停止并发 Chrome 负载后同一候选复验 9.4 ms，两轮各 8 次，门槛均为 20 ms。J 原生隔离路径有 1 次阻挡、1 次无支撑、1 次真实落脚，落脚误差 0.0000000477 米，样本不足以报告时延分位数。[首轮样本](../../acceptance/infrastructure/66828e8/perf-headed-first.json) · [复验样本](../../acceptance/infrastructure/66828e8/perf-headed.json) · [传送原始回执](../../acceptance/infrastructure/66828e8/native/readback.json)

## 普通对话传送候选

`3e59f9b` 的正常 Chrome 入口记录 5 次本地规划回执，1 次实际传送移动 3.30 米且世界仍为版本 1，真实模型时延无样本。单独有头 WebGPU 探针空场景 p95/p99 10.1/10.3 ms。全量同一候选的空场景 p95 24.8 ms、D3 场景评审 20.6 ms、I RGB 35.7 ms 超线。正式门禁保持失败，共机 Chrome 高负载进程与原始样本同时保留。[回执与位置](../../acceptance/parity/AC-RL-01/voxel/game-command-readback.json) · [正式样本](../../acceptance/infrastructure/3e59f9b/perf-headed.json) · [进程快照](../../acceptance/infrastructure/3e59f9b/perf-process-snapshot.txt)

## 普通材质候选

`103094d` 的 20 项有头正式场景全部通过。空场景 240 份，119.504 FPS、p95/p99 10.8/15.3 ms。D1 的 100 面提案与取消各轮采样合计 120 个，p95 0.100 ms。D3 评审 8 份、p95 11.1 ms，I RGB 60 份、p95 21.7 ms。D3 隔离原生渲染应用 12 份，p50/p95 0.8/2.8 ms。普通菜单验证相同像素、版本及回执，未测真实模型时延。[正式性能样本](../../acceptance/infrastructure/103094d/perf-headed.json) · [D3 提交与驻留原件](../../acceptance/parity/AC-BL-10/voxel/d3-native-surface/readback.json)

## 普通文字材质与传送录制候选

`c0e5c06` 的 20 项有头正式场景全部通过。空场景 240 份，119.982 FPS、p95/p99 10.0/10.2 ms。D1 的 100 面预览 120 份，p95 0.100 ms。D3 评审 8 份、p95 12.7 ms。I RGB 60 份、p95 21.2 ms。普通文字材质三回合由本地回执夹具提供，真实模型时延无样本。同旅程普通传送 `0a675e0` 录制 600.823 秒，12 帧离线归档 5.479 秒，含浏览器原生绘制和编码。[正式原样](../../acceptance/infrastructure/c0e5c06/perf-headed.json) · [普通录制](../../acceptance/infrastructure/0a675e0/episode/readback.json) · [生产归档](../../acceptance/infrastructure/0a675e0/episode/wds-replay.log)

## 青铜和同源抢改候选

`57eb54b` 的 20 项有头正式场景均通过。空场景 240 份，120.066 FPS，p95/p99 10.0/10.3 ms。普通青铜使用 3 次本地回包夹具，主游戏与伙伴争抢使用 5 次本地回包夹具，被拒的一次未出站。真实模型无样本。[正式性能](../../acceptance/infrastructure/57eb54b/perf-headed.json) · [主游戏与伙伴实际轨迹](../../acceptance/parity/AC-TX-01/voxel/companion-race/readback.json)

## 火源与雨风候选

`defd3ff` 的 21 项正式有头场景全部通过。空场景 240 份，119.922 FPS、p95/p99 10.1/10.3 ms。F 32 个火源各采样 625 格，240 份固定步计时，查询实际水面 480 万次，p95 0.400 ms。普通火场界面的引水回执用本地夹具，真实模型时延暂无。[正式样本](../../acceptance/infrastructure/defd3ff/perf-headed.json) · [原生逻辑读回](../../acceptance/parity/AC-FX-03/voxel/ordinary-field/readback.json)
