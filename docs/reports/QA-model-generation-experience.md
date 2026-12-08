# 从文字指令到场景成品的体验对照

2026-12-04 · 指令「生成一个飞艇」· 本轮只签收试玩闭环的实际表现。

体素候选基于 `0e94d881886be1e172a85133db95f347e78d19ea` 的 P0 工作快照，带本地 Codex 订阅补丁及本轮体验修复。已运行在 `http://127.0.0.1:29354/`。本轮实测从独立内置浏览器验收端口进入，保留个人试玩档。原版用本地 UE 5.8 现有游戏产物和真实 MIMI，源码检视头为 `a4b6489`，现有产物与该提交的逐文件一致性未验证。

| 顺序 | 原版现场证据 | 体素版问题与处理 | 当前结论 |
| --- | --- | --- | --- |
| 1. 收令 | 真实 MIMI 网页立即显示「正在处理」，原版 agent 首条可记录文本增量出现在 2.360 s。桌面实现会持续追加文本。 | 用户原先长期只看到规划中。修复后发送立即显示「已收令，正在用 Codex 规划」，下一步显示真实粗框和校验状态。 | 内置浏览器看到收令文案。体素端尚未提供原版式持续自然语言反馈。首反馈 p95 待测。 |
| 2. 粗框 | 原版独立调用 `lgg_plan`，工具在 8.323 s 报已应用。 | 体素版从同次结构化响应中提取粗框，收到并校验后才显示。浏览器已看到「施工范围已显示」。 | 已确认真实粗框。尚缺体素版精确首帧样本，且单条完整 JSON 对原版独立先交粗框的语义覆盖有限。目标仍为 ≤3 s。 |
| 3. 选址 | 原版最终回复明确给出飞艇在前方约 14 m。 | 用户截图中模型在 21.120 s 返回后找不到落点。扩大前方与侧向备选范围，分别报告尺寸、地图边缘、地形和碰撞问题。对于可重试的落点失败，保留同一方案，转向后可直接重新放置。 | 放置范围和转向重放有定向回归。按钮走到提交的浏览器失败分支待验证。 |
| 4. 施工 | 原版 `lgg_plan` 后用 `lgg_module` 交付，模块完成推动同一次提交。 | 第一个体素候选已画出粗框，却因船体、尾翼及螺旋桨的冲突在 13.804 s 拒绝。增加有界的局部占据分配，让完全嵌在外壳中的细节保留自己的格，其余外壳环绕细节。完全无法保留所有部件的冲突仍拒绝。 | 编译回归通过。修复版重新从正常文字入口生成同一句，13.793 s 后完成并有画面。单次重测不能确定方案与前次完全相同。体素端仍待对齐模块边到边建及首施工 ≤8 s。 |
| 5. 落档和最终反馈 | 原版 `lgg_module` 在 42.442 s 报已应用且演出结束，UE 构件 241 → 382，世界版本 0 → 1。MIMI 在 45.437 s 完成，给出位置、尺寸和部件描述。具备原版真实 UE 运行及事务证据，返回玩家视角后的截图中飞艇在取景范围之外。 | 体素版在 13.793 s 报已完成并可见，版本 0 → 1，场景和对象列表均可看到飞艇。默认视野只框入部分飞艇，回复只有名称和建好。 | 体素闭环单例通过。仍需给出实际距离和方向、让玩家能看见完整成品，并验证贴地摆放与原版悬停选择的语义差异。 |
| 6. 取消、失败和重新定位 | 原版工具有取消、预览与最终提交的独立路径，这次原版成功样本未触发失败。 | 体素落点失败没有世界写入，重新放置入口只用于相同场景版本。造物失败仍缺针对各类错误的提示和完整实机回归。 | 待验证取消前后世界版本、无残留画面、失败后重放未发生第二次模型调用。 |

## 单次实测口径

- 原版 `gpt-6.2-sol`、标准档，计时以原版会话日志中的 `lc/turnRequest` 为起点。8.323 s 是粗框工具结果，42.442 s 是最终建造工具结果，45.437 s 是助手回合结束。工具时刻与首个可见帧有区别。
- 体素版 `gpt-6-luna`、Fast，13.793 s 为从游戏提交到最终可见的回执时间。使用新的真实模型结果。两边模型、档位、起点和阶段口径有差异，当前数据只证明各自走完所列阶段。
- ForgeaX SDK 完整性和构建通过。模型服务测试 50 项通过，最终客户端与世界定向用例 20 项通过。完整首帧分布、二次定位的真实浏览器回归、广义造物、物理互动与 90 项验收均需各自留证。

## 下一轮优先顺序

1. 让粗框拥有独立的首个可验证输出，记录实际绘出帧和第一段施工帧，即使完整方案还在生成。
2. 使用原版同一句的自然放置语义核对悬停、高度和碰撞，确保大型结果能完整入镜。完成文案使用引擎实际确认的位置、距离和物体名。
3. 用小屋、小马、长椅、飞艇、遮挡后重新放置、无解落点和取消作为固定语料。固定浏览器、模型档位和起点，记录收令、粗框、首施工、最终可见、可交互以及失败零写入，一次试跑的成功和总时长不足以签收。

## 同日返修复验 · 小马、对话和首屏

- 三项合流试玩从 `H/.runtime-cache/qa-parallel-retest.mOPUVX/.runtime-cache/sdk-stage-tnvmEo` 运行在原 29354 入口。该候选来自既有 H 快照和本轮隔离补丁，尚未合入 `integration`。原目录和已使用的试玩存档保留。
- Gemini Neon Task 已创建并绑定在线 Mac。旧 Gemini 会话报告连接文件夹问题，Neon 反复探测同一目录访问错误后停止。本轮实现由两名本地执行者在隔离副本交付，并由主控内置浏览器复验。Neon Task 记录为 `b4bc806f61c2851f`。
- 原版实机同一句「生成一个小马」，输出栗色、深棕鬃尾、鼻梁白纹的静态小马，回复说明其位于前方约 4.5 m。粗框长 2.8、宽 1.35、高 2.24 m。4.707 s 得到粗框回执，37.577 s 得到已应用且演出结束的最终工具回执，39.734 s 结束会话。原版是 GPT‑6.2‑Sol 标准档，UE 构件 382 → 593。尺寸口径为粗框，不能直接当作实体的碰撞尺寸。
- 体素首轮候选仅调整模型提示，Luna Fast 16.028 s 后仍因结构校验拒绝，世界版本 0。第二轮由真实模型选择受约束的参数化小马方案，宿主沿用成品编译、放置和持久化管线。普通 UI 发送，6.0 ms 收令、8997.4 ms 粗框、9024.4 ms 首施工、9176.6 ms 成品可用，9178.2 ms 结束回合。12 个部件，存档实测长 2.00、宽 0.75、高 1.50 m，世界版本 1。该成品与原版粗框尺度仍有差异，粗框和首施工的时延硬线未达到。随后未确认实际碰撞接触结果。
- 对话框保持输入在首屏、聊天和设置各自滚动，世界区域不随聊天增长而压缩。普通入口已核对真实模型设置/Fast、收令、失败反馈和成功回执。四种视口的静态验证覆盖 40 条历史消息。原版式文本长回执、IME、取消零写入等仍需继续实机回归。
- 首屏修复并行独立的门框校验、WebGPU 初始化和 Rapier 模块预载，并保留实际首帧就绪门禁及失败清理。内置浏览器基线的三次禁 HTTP 缓存刷新，导航至首帧 ready 分别 3162、2803、2596 ms，其中首次 WebGPU 提交与准备阶段为 1569、1510、1435 ms。另用同机独立 Chrome 新进程空白档做启动和 W 移动对照，基线 5524.1、3313.1 ms，候选 3703.4、3533.2 ms；采样互有快慢，不能签收稳定提速。资源初始化失败清理定向检查 4/4 通过。
- 合流候选构建、固定 SDK 校验、TypeScript 和边界检查通过。定向用例 73 项通过。此轮签收本地试玩小马能生成、落档和可见及新版对话框可操作；冷启动分布、小马视觉和原版比例对等仍是后续门禁。

## 原版交互与规划冻结复验

- 当前试玩家入口仍是 `http://127.0.0.1:29354/`，运行候选 `H/.runtime-cache/qa-startup-model-bar.OzmJtt/.runtime-cache/sdk-stage-4AXQ7A`。原版 MIMI 把模型、思考强度和 Fast 放在一排，体素版按相同交互改造。内置浏览器用默认三项实际发送，网络参数为 `gpt-6.2-sol` / `medium` / `priority`，回执确认模型和 Fast、显示所选中等强度。小马真机落档、实际画面与存档版本 1，单次 18168 ms。
- 原本 `setChanging(true)` 同时锁了事务和玩家、场景。现在长模型等待保留事务锁，玩家和镜头可继续。真模型等待对照中 F6 视角切换有效。受控延迟响应的真实 Chrome 测试在世界版本 0 期间走 4.739 m；模型返回后落点避开移动后的人并提交为版本 1。实际施工和原子写入仍可能短暂停。
- 首次画布追踪中，两次首次 `renderer.draw()` 同步耗时约 1.50 s，SDK 报 `scene-pipeline-preparation`；CPU 栈将约 1.30 s 指到 WGSL program template 解析组合。固定 SDK 的标准表面变体当前无经验证的安全预编译接入，未缩减画面或跳过首帧。
- 同账号非付费 Codex 协议探针：两次 initialize 204/140 ms，account/read 1380/1480 ms，model/list 2/2 ms，thread/start 137/185 ms，未发模型 turn。目录查询本身不是主要耗时。
- 原版闭环与规划冻结已派给 Neon Task `beebc7f18cc6630d`，开放造物运动已另派 `0658fb263fb0ae30`。Gemini 两条均无法直接访问本机项目，给出设计和交接内容，本地执行者已接手；当前试玩仍缺真正飞行，不能用地面静态物替代。

## 飞行与观察复验 · 试玩更新

- 当前 29354 候选 `H/.runtime-cache/qa-startup-model-bar.OzmJtt/.runtime-cache/sdk-stage-1suHrK`，本地合流，未合入 integration。
- 原版泛指「创建一个在天上飞的东西」先问物体类型和空域。随后输入「盘旋的螺旋桨飞机，放在前方草地上空」，原版在约离地 13 m、半径 7 m、约 12 s 一圈的范围创建红白飞机，有旋转螺旋桨。原版 motion-sample 在约半秒内从 running step 3249 增至 3260，读回实际机体运动。原版实体数 593 → 743。
- 体素从真实游戏输入同一句明确飞机指令，实际 GPT-6.2-Sol 中等 / Fast，收令 5.1 ms、粗框 8147.5 ms、可用 8285.0 ms、终态 8286.4 ms。版本 1。两次同机体读回，flightTick 120 → 133，轴高不变，水平位移 0.6792 m，渲染/ECS位置与 Rapier 刚体位置差 0。刷新同档后同 ID 恢复并继续飞。
- 当前体素飞行路线是离地约 5 m、半径 3 m、约 6 s 一圈。采用固定步运动和物理避障，仍有路线参数、螺旋桨动作与原版的差异。小鸟、飞毯及其他动作没有本轮真机通过证据。内置浏览器验证「看飞机」与退出观察，场景版本保持不变；取景时可见完整飞机。
- 受控延迟的实际 WebGPU/Rapier 游戏回归确认：施工期间能走 4.79 m 进入原拟落点；最终提交拒绝，仍为 rev0；使用一次规划结果重新放到安全处，提交为 rev1。原子提交期间仍保留短锁。小马结构模板提前粗框的分段协议 fixture 已通过，不把此结果写成远端模型提速。
- 固定 SDK、构建、边界检查通过，定向测试 78/78。仍未签收原版完整流程等价、首帧稳定缩短或各类目标的动作对等。
- Gemini 原生客户端已给两条 Neon Task 选择预先登记的 `elsewhere-voxel-wt`，限定在 H 内写入。已在本机读回原版流程任务写出的 `docs/reports/gemini-neon-flow-writeback-20261204.md` 与校验值 `EW-NEON-FLOW-LOCAL-1204`；飞行任务也已在本机写出 `docs/reports/gemini-neon-writeback-20261204.md`，读回校验值 `EW-NEON-LOCAL-WRITE-1204`。通过本机工具读取才可验收，不凭云端 Canvas 的显示推断落盘。

- 对上一轮飞行存档做普通入口撤销复验：用隔离地址 `29363` 打开版本 1、可以「看飞机」，切换到游戏现有本地快道后从文字框发「撤销刚才的操作」，成功提交到版本 2。飞机、对象选项和观察入口消失，正常刷新后仍为版本 2 且没有观察入口。该测试核验已有世界的撤销与存档恢复，未新增真实模型样本。
- Gemini 已在本机建立 `H/.runtime-cache/gemini-real-stage-loop` 及 `H/.runtime-cache/cold-start-fix`，核对时前者尚未产出可合流补丁；不以本地目录存在代替结果验收。

- 冷启动任务候选已在本地出现真实文件变化。已审到的关键风险是启动预载渲染器的所有权：如果 `openPrairieScene()` 内的结构宿主初始化先失败，调用方已清空预载引用，而场景尚未消费它，需要显式验证资源回收。合流前还要核验 manifest 404 回退、八通道场景不复用普通渲染器、首帧仍来自真实 draw、检查点异步加载不会跨存档串写，并用同口径比较修前修后。

## 已上线本机试玩 · 澄清续答、转桨及首帧

- 29354 当前进程 PID 53383，由 `H/.runtime-cache/qa-flow-aircraft.k7OUDf/.runtime-cache/sdk-stage-StjZcw` 提供。入口脚本的 HTTP 响应与阶段文件 SHA-256 均为 `29d9546b32ba22da9b5c31f7ed6426e64454b62d6ae90cbeef3bcf961993c373`。固定 SDK 哈希复核 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。此运行候选来自隔离本地合流，`integration` 为 `50908761097667186537172501e3e4e24979709c`，`main` 为 `ffdb8baebf3a43dc194c32292600eba5ab9df6bc`，远端为空。
- `elsewhere-voxel-wt` 已作为 Gemini Neon Task 本地工作文件夹。已从本机核对 `cold-start-fix/cold-start-fix.patch` 与 `gemini-real-stage-loop/real-stage-streaming.patch`，均在 `H/.runtime-cache` 下。冷启动补丁加入资源所有权保护后已应用。流式阶段补丁按旧基线编写，正在等待 Gemini 写出新版。
- 首帧测量使用内置浏览器禁 HTTP 缓存，交换先后顺序执行两组。基线 3141、2762 ms，候选 2878、2460 ms，分别提前 263、302 ms。终点是实际游戏首帧和输入框可用。样本为两组刷新，未测得冷进程分布或 p95。
- 同一运行产物在独立验收端口 29367 走普通游戏输入框。真实订阅默认 GPT-6.2-Sol / 中 / Fast。发送「创建一个在天上飞的东西」，收令 6.6 ms，8.977 s 后询问是否要在前方草地上空盘旋的螺旋桨飞机，世界仍为 rev0。只回答「飞机，前方」，POST 带上首轮澄清引用。该次测得收令 4.5 ms、粗框 6639.3 ms、首施工 6765.8 ms、最终可见 6832.2 ms，世界为 rev1。粗框仍超过开放造物目标 3 s。两个样本不能推出延迟分位数。
- 在「看飞机」视角看到完整飞机。WebGPU/Rapier 同一飞机 `structure-1` 的两次读回，flightTick 从 18 到 195，位置从 `[0.1032,5.625,-2.6979]` 到 `[-5.6478,5.625,-4.4015]`，两次画面和 Rapier 坐标分别一致。桨四元数从 `[0,0,0,1]` 到 `[0,0,0.5,-0.8660]`。真实飞机的高度、路线和外形与原版实机仍有差距。
- 定向续答回归 11/11。真浏览器受控响应额外核对原始水域上下文、独立建造、取消、切档、独立引水，证据 `H/.runtime-cache/mimi-clarification.AQkAqq/water-ui-smoke-results.json`。真实飞机样本验证空中运动，地面人物与新造实体接触时延未在该样本测量。流式自然回复、更多物体的动作和模型时延硬线仍待实机签收。
- Gemini 重基补丁 `H/.runtime-cache/gemini-real-stage-loop/real-stage-streaming-rebased.patch` 已落盘，独立副本构建及原有 54 项 sidecar 用例通过，Gemini 新增两项受控事件用例通过。红蓝核验另复现六项边界缺陷，包含同一数据块计数 `[2,2]`、错误的嵌套模块识别、非法构件计数、持续重扫、取消后回调和粗框尚未绘制就报可见。证据在 `H/.runtime-cache/qa-gemini-stream-review.rLwLXU/stage-review.log`。已派回同一本地 Gemini Task，优先交付真实会话状态；现有运行版没有应用该补丁。

## 玩家的最新复现 · 首屏、飞机超时和输入框

- 用户在 29354 发送「生成一个飞机」，截图显示 27131 ms 后超时，世界 rev0，粗框和施工均未发生。候选 `H/.runtime-cache/qa-lifecycle-v2.BMOJmj/.runtime-cache/sdk-stage-tnSHMa` 在隔离端口 29371 用相同文字、真实订阅 GPT-6.2-Sol 中 / Fast 复现。界面收令 9.7 ms，Codex 回合开始 6215.4 ms，推理事件 16128.1 ms，首段输出 16286.6 ms，27060.6 ms 终态超时。粗框、首施工、最终可见均为 null，世界 rev0。该轮只用一次真模型。真实生命周期是改进证据，造物结果仍失败。
- 27 秒上限由 sidecar 在启动私有回合前开始计时。精确样本能证明连接和首输出均偏慢，无法证明模型后段在生成哪种几何。现有飞机模板的 11 个独立模块同时开始，普通模式各 2 tick，成功时也很难看清分段。下一候选须在普通 UI 报真实状态并提供清楚的取消、重试，只有有效计划通过空域与几何校验才出粗框，施工中间帧可见后仍按固定步原子落档。
- 禁缓存的同产物存档刷新一次约 7113 ms，导航 TTFB 483 ms、DOM interactive 1277 ms、DCL 3407 ms，最晚脚本资源 4305 ms。在新档对照单独预载入口 `/game.js`，原始端口 29369 的实测 10085/5334 ms，候选端口 29368 是 4161/6539 ms。`/game.js` 开始下载由 3763/1737 ms 提前到 129/166 ms，两组可玩时刻有快有慢，该方案未上线。
- 隔离压缩对照记录在 `H/.runtime-cache/qa-startup-encoding.QNVUFQ/http-evidence.log`。三件静态资源 decoded SHA 一致，粗估传输体积从 17.43 MB 至 4.79 MB。实测网络资源 `chunk-4M2IPHZD.mjs` encoded bytes 从 7305172 至 1880667。禁缓存 A/B 两组：原始 3504/5864 ms，gzip 5799/5655 ms。该方案无可归因的稳定首屏收益。构建审计可将应用首屏 ESM 静态闭包从 232 收到 7 个请求，保留同固定 SDK 的 7 条外置导入，尚无真实性能结果。
- Gemini 原本的冷启动任务已收到第二轮指令。模型 v2 补丁已落盘、通过固定 SDK 与构建、四项定向 sidecar 测试；其共享客户端同一数据块的取消回调仍需修正。输入区和模型/施工分别由独立执行者在隔离副本并行处理。当前 29354 仍为已签收的 `sdk-stage-StjZcw`，没有替换为上述诊断候选。

## 可试玩更新 · 原句飞机通过

- 29354 已切为进程 46273，执行目录 `H/.runtime-cache/qa-playable-v3.tBf4oF/.runtime-cache/sdk-stage-hYporP`。本机 HTTP 读回 `game.mjs` SHA-256 为 `69dd6c949f4b253c64be5f24f8cb14c7f80650cbdfd35e886a4b3902db5363ec`，`game.css` 为 `a5d02b6d431cfd4b55924232e545ca6a672071e80532d02ad49de10401b100d7`。合流来自 Gemini 真生命周期补丁以及输入、模型与分段施工本地补丁，基线 `0e94d88`。`integration` 仍为 `5090876`，`main` 仍为 `ffdb8ba`。
- 隔离口 29373 用同一产物和真实 Codex GPT-6.2-Sol / 中 / Fast 发送「生成一个飞机」。正常入口限一次真实调用。从真实输入到收令 5.0 ms、原厂回合开始 5712.8 ms、首模型输出 9754.6 ms、粗框真实绘制 10530.5 ms、首施工 10779.2 ms、真实可见及可用 11174.6 ms、终态 11176.1 ms，世界 rev1。飞机以 `structure-1` 落档；「看飞机」在 WebGPU 画面可见同一实体盘旋，Rapier 刚体和渲染位置一致。该样本超出粗框和首施工硬线，只有一个样本，生成时延 p50/p95 未签收。
- 输入区域为附件、文本、发送和模型菜单同一行，操作后明确变成「已发送」，近旁显示真实进展及取消。完成后收回输入并显示真实场景已更新，模型设置包含所有订阅可用模型、强度与 Fast。开发侧受控浏览器已检查超时草稿保留、重试只在点击后发起、取消不写入、真实 WebGPU 造物显示、等待仍可移动、窄屏和中文 IME。受控回归曾出现一个首施工帧未上报样本，本次真实模型样本已上报；长期稳定性待测。
- SDK 校验、组合构建及模块边界检查通过。Planner 同一数据块取消、普通小马带水能力快照、澄清续答等定向断言通过。分段施工测试移至 H 的 `game-construction-episode.test.ts`，使领域 Presenter 保持服务边界，实际固定步验证三次开工与取消零落档。旧浏览器定位适配已落盘，全量浏览器门禁尚未执行。
- 首屏单一合并模块闭包的新档实测对照为基准 2887 ms、92 个应用 chunks，候选 2923 ms、9 个应用 chunks。该候选保留在独立 QA，未部署。继续定位固定 SDK 内首次 WebGPU draw 的精确 shader 编译变体和可复用的性能路径。

## 首帧精确预编译与 Gemini 第二轮对照

- Gemini 第二轮补丁 `H/.runtime-cache/cold-start-fix/cold-start-v2.patch` 已落盘。它同时修改 shader manifest 生产器、预加载、存档锁启动时机和 DOM 装配。用隔离副本 `H/.runtime-cache/qa-gemini-startup-v2.MKlkvo` 单独验证提前请求模块及延后面板装配，保留原 shader、渲染器所有权与存档打开时机。禁 HTTP 缓存对照为 3565→3492 ms、2912→2693 ms。两份完整 shader manifest 哈希一致。测试项目仍在隔离 QA，未替换 29354。
- 固定 SDK 精确采样从真实正常草原入口产生，原始证据 `H/.runtime-cache/qa-shader-first-draw.oD5R2Z/browser-first-draw.json`。编译探针中 12 次浏览器 shader 编译均由同版本 SDK 离线重编得到相同 canonical WGSL 摘要。将其中 10 个可寻址变体补入原生 `preparedPrograms` 后，在固定 SDK `ShaderRegistry` 逐项复验均命中，另外两个带屏幕空间接收修饰的变体继续走原代码。原有 16 项、阴影、渲染选项和真实 ready 门禁保留。manifest 解压体积由 3.58 MB 到 7.74 MB。
- 内置浏览器同一视口、禁缓存、空新档 A/B。基准首个 draw 提交 1995/1908 ms、12 次编译；预编译候选提交 661/622 ms、2 次编译。总首帧 A 为 4141/15520 ms，B 为 1988/2284 ms。第二个 A 的调试等待超时后可玩，总时间存在长尾。样本仍不足以估计 p95。下一候选需由固定 SDK 可重建，独立检查原画面和物理，以及高阶采集路径。

## 清屏试玩部署与物理问题实证

- 29354 已切至 PID 84486 与 `H/.runtime-cache/qa-playable-v5.PbRLmz/.runtime-cache/sdk-stage-SfIe96`。HTTP `game.mjs` SHA-256 `81663156ae1532726538855105d4f32bab0e652e81e4607cfc7b22fdd6c9385a`，`game.css` SHA-256 `b1bf7b2ea8f63e0cfc16ea350e9e7a6f184f4d8dfcb595b8a8185781f8b2744b`。保留 V3 真实模型 sidecar 的同一摘要。独立 UI 确认默认一张 MIMI 卡、工具藏在顶栏、鼠标触屏收起和原工具路径；环境截图测试另追踪首帧演示物时序。
- V4 整合后禁 HTTP 缓存首个可用 frame 2 为 2123ms。真实画面见角色、实时阴影，按 W 900ms 走约 2.70m。实际构建的 shader manifest 摘要 `483c9ead7a2f432e9b3d39a4f90405a3d746de65f5c802f9be8ed86a6c9a9f6c`，保留原来 HDRP SSAO 和 16 个已编译项，仅新增 10 个与运行时同摘要的选择。
- V4 用真实 GPT-6.2-Sol 中 / Fast 从普通输入框发「在我正前方造一个能推的小木箱」。收令 5.2ms、连接 3215.5ms、首输出 13551.2ms、粗框 19813.7ms、首次有效生长 24481.6ms（真实帧 11）、最终可见 24648.5ms，存档 rev1。等待时按 D 实移 0.56m。落档实体 `structure-1` 为 18kg Rapier 刚体，W 接触测得 75.3ms 后的首反馈是阻挡，两轮累计推动 0.043m。同一存档刷新对象还在，但位置从 `[0.25,0.49998,1.45697]` 恢复到 `[0.25,0.5,1.5]`。碰撞、实际推动效果和动态位姿持久化结论分别记录。
- 正常草原飞机同档 rev1：V3 按 F6 时全局 tick 463、飞行相位 102；再次返回玩家视角时全局 tick 804、飞行相位仅 104。V6 在隔离口复用同一存档，正常全景期间全局 tick `7→427`，飞机相位 `7→67`（模 360），角色原地、飞机的渲染和 Rapier 坐标相同。V6 仍待独立测试签收，线上 V5 尚无该修复。
- 当前开发、独立验收及上线状态统一归档到 [首版问题和验收清单](P0-issues-and-acceptance.md)。三条 Gemini 工单经在线工作设备的已有 Neon 会话实际派发，模型和推动任务已在本机建立隔离目录，未把云端回答作为交付。

## V9 试玩与并行独立复验

- 29354 监听 PID 80162，运行 `qa-playable-v9.U21E2c/.runtime-cache/sdk-stage-4kONzI`。HTTP 和本机 stage 的 scene.mjs SHA-256 同为 `3953f991712ce56e73ce328d69adf010a7bdc952d4719ab56f9ec405c569b5e6`。固定 SDK 校验通过。integration 5090876，main ffdb8ba，无 remote。
- V9 室内补光独立实测首层近黑 3.80%，二层 0.01%，二层日/夜/恢复亮度中位数 99/14/99。侧墙相机仍失败，V6 和 V9 同样在 0.091 m 遮挡。A/B 证据 `.runtime-cache/qa-room-independent-AIC0N8/combined-produced/`。
- MODEL-v2 已通过 63 项定向测试、类型和边界。受控真浏览器的一次发送，126.2 ms 粗框，305.3 ms 首次 WebGPU 实体增长（frame 9），早于终态。重复模块像素变化为 0，终态之后落档 rev1。证据 `.runtime-cache/qa-model-progressive-independent.oThM5r/readback.json`。本机订阅同一候选另从内置浏览器正常发「生成一个飞机」，GPT-6.2-Sol 中 / Fast，单次调用，页面五段均完成并在 9694 ms 显示可见、落档 rev1，回执 ID 6bcac930-0dcc-4939-b98a-0922b4924f6d。独立窗口尚未取回分阶段审计，避免从受控样本推断实模粗框或首施工达标。
- PUSH-v2 独立复测同 18 kg 木箱，95 tick 位移 V8 0.0640 m、v2 3.2661 m，停稳刷新偏差 0，真实墙体碰撞和原生/画面对齐通过。短推 0.2622 m 后立刻刷新丢失位移，且退出回调的写入被同栈失效拦截。证据 `.runtime-cache/qa-push-v2-independent.ds5ept/QA-P0-PUSH-verdict.md`。

## V10c 渐进施工上线

- 29354 监听 PID 76455。本机独立提交 `f09445e8f3d0abf57094da8c74e480c442f5b472`，产物 `.runtime-cache/qa-playable-v10c.gYTGvD/.runtime-cache/sdk-stage-SrRfSP`，manifest 与 clean HEAD、固定引擎包一致。
- 独立普通 Chrome 精确产物通过未录制渐进、录制先起、回合与粗框期间避免半途录制、世界时钟回归。先录制的 420 tick 专用短诊断，实际 UI 下载与生产解码通过，首次实体构件 tick 65、几何可用 tick 63。精确产物的正常十分钟档成功开启并手动取消。未执行完整十分钟轨迹采集与逐帧比较。测试 68/68，证据见 `.runtime-cache/qa-model-progressive-independent.oThM5r/v10c-*`。
- V9 冷启动三样本首个可用且实际画布 frame 2 为 2750.7/2025.7/1825.0 ms。共享 Chrome 进程、每样本新上下文、禁 HTTP 缓存。未报告 p95。证据 `.runtime-cache/qa-model-progressive-independent.oThM5r/cold-start-v9.json`。
- P0-MOTION 正式隔离候选 04–06，普通输入小马与鸟分别在 65/68 tick 实移 0.874/4.377 m，保留 ID 刷新和静态碰撞通过；切回场景依旧冻结，同 tick Rapier 比视觉晚一步。正式判定 FAIL，读回 `.runtime-cache/qa-motion-06-independent.7cTaAz/browser-independent/readback.json`。

## V13 首玩最小闭环交付

- 试玩 29354 已切到本地独立干净提交 `f8450ff52178c54da7ddd934cbcfd1d62735207a`，PID 12447，产物 `.runtime-cache/qa-playable-v13-combined.hQnqBN/.runtime-cache/sdk-stage-A9R8e2`。独立浏览器验收产物与最后 clean stage 除 provenance manifest 外逐文件同字节。
- SDK 版本及 SHA 固定，类型、构建、边界通过。全量 Node 585 项中 584 通过、1 跳过、0 失败，Vitest 1/1。跳过项为冷提交到原生录取延迟的试验。日志 `.runtime-cache/qa-playable-v13-combined.hQnqBN/.runtime-cache/qa-v13-npm-test.log`。
- V13 普通 Chrome 快验：W 实移 1.631m，静置世界 tick63→87，F6 往返角色所在一致。受控普通入口造小马，静置 38 tick 自主移动 0.570m，物理与渲染误差约 1.51e-8m。独立快刷 18 kg 木箱，读到实际离页位置偏移 0.291704m，刷新同 ID 三轴误差 0。证据 `.runtime-cache/qa-v13-release-smoke.qWN6hd/smoke/readback.json`、`.runtime-cache/qa-push-v13-independent.g6HQh2/browser/readback.json`。实模调用 0，页面错误 0。
- 组合模型/运动前一构建 `f971bd3022c794a11bcaa6398249448ded84d263` 的真实订阅单次「生成一匹能自己走的小马」在 20.941 s 可见，GPT-6.2-Sol 中 / Fast，rev1。在同一静置玩家机位实际看到小马从路左走至路右。造型仍偏块状，单次样本缺逐阶段真模日志，不能估 p50 或 p95。未执行原版真机全量逐项对照，也未执行完整十分钟八通道验收。

## V13 性能诊断与原版活体入口

- 正在运行的原版是 UE 5.8.4 Development 的 ProjectLC 原生进程 PID 76543，真实加载 Prairie。原生接口和官方 MIMI 伴侣均读到 rev3、743 个构件。浏览器普通 MIMI 文字入口已打开，未提交、未改变当前档。对照路线及实际运行证据见 `.runtime-cache/qa-original-live-compare.5MxPFq/FIRST-PLAY-COMPARISON.md`。
- V13 同一 clean stage 的 29 场景无前台诊断，27 通过，D2-overview 和 H-local-edit 未通过。B-empty 240 样本，60.00 FPS，p95/p99 均 16.8 ms。D2-dynamic-200 120 样本 p95=1.0 ms。I-rgb-capture 单项 60 样本 p95=23.1 ms。原始证据 `.runtime-cache/qa-playable-v13-combined.hQnqBN/.runtime-cache/v13-perf-headless.json`。按需求，正式有头 WebGPU 门禁仍未签。
- D2-overview 原夹具把无角色键但必须继续的世界步当成角色走动。仅修隔离夹具后 3328 tick 对应 3328 世界步，0 角色快捷键或 turn，200 样本 p95=0.100 ms，预算 3 ms。原样全表仍保留失败结果。H-local-edit 隔离核对到预置小屋操作，未进入后面 200 次涂门采样。
- 先前全量套件跳过的 native teleport CPU 采样已用现成开关执行，300 样本，p50=0.0385 ms、p95=0.2521 ms，0 实模。这只测 Rapier 指令入队到原生接纳，不是浏览器输入和渲染时延。原始证据 `.runtime-cache/qa-playable-v13-combined.hQnqBN/.runtime-cache/qa-v13-teleport-native.json`。
- 真实生成审计下载字段和两条小马固定机位用例见 `.runtime-cache/qa-v13-real-acceptance.ooH1vd/V13-real-model-and-pony.md`。V13 旧可选常驻补丁独立 tsc 和 67/67 定向通过，未打开静置预热或实模。小马造型版本兼容与新预连接/阶段计时已分派两条 Mac 本机工单。

- V13 精确产物单次真实 GPT‑6.2‑Sol 中 / Fast 的开放造物「在我前方造一座可以走过去的蓝色拱门」。真实 DOM 收令 3 ms，开轮 4970.2 ms、首增量 13208.6 ms、粗框 19207.8 ms、增长 19739.7 ms（第 9 帧）、可用 23206 ms，rev1。普通 W 从 z6.50 m 穿门到 z−0.689 m，横移后朝实体门柱走，两次停在 z0.75990 m。只读交互回执确认进入并走出门洞、柱体可阻挡，临门尝试到首物理结果 171.6 ms。模型文字称蓝色玻璃，实际固定视角偏灰。样本 `.runtime-cache/qa-v13-player-arch/readback.json`。
- H-local-edit 相关产品竞态在控制门框资源的同页 A/B 中可复现，send 可点但未有真实 frame，首个普通造屋显示 buildAnchor 异常，门框加载后重发得到 rev1、涂蓝得到 rev2。原性能运行缺当时 DOM，暂不把这认定为唯一原因。同步有 READY 隔离候选，等待独立 UI 和完整 200 样本。证据 `.runtime-cache/qa-v13-local-edit.2WG4Fk/race-readback.json`。
- 本轮施工八通道真浏览器测试未产出可比数据。原夹具在设置 popover 遮挡发送时超时，关闭后可正常造物，夹具仍等不到可见施工状态。改测试步骤尚未取得八通道生产数据，未替代项目早期的其他短采集证据，也未把它计作本版短/长采集通过。

## 造型候选、首次输入和模型计时续验

- SHAPE 隔离候选 `e198179ef7c313d6f98cdd1be5040589a16eedb9` 通过 TypeScript、构建、边界及 14 项定向。独立受控正常 UI 同机位，标准型宽度从 1.25 m 收至 0.75 m、长度从 2.75 m 至 2.50 m，头颈、腹下净空及分蹄更清楚。旧 V13 的静态和自主旧档在同一浏览器跨候选恢复。小号耳顶比旧版高，盲辨与原版配对待验。证据 `.runtime-cache/qa-pony-shape-independent.B3xjMD/QA-P0-SHAPE.md`。
- 相同普通中文小马指令的真实 GPT-6.2-Sol 中 / Fast 单次复验，SHAPE 产物收令 4.2 ms，开轮 2251.2 ms、首输出 6435.4 ms、粗框 7450.7 ms、真实增长 7517.4 ms、可用 7640.6 ms，落档 rev1。静置玩家时小马原生/画面位置与四个腿部运动一致，phase 1556→2097。证据 `.runtime-cache/qa-v13-shape-intake.07a8EI/.runtime-cache/real-pony/readback.json`。不能从一次样本将加速归因于几何补丁或推算 p95。
- READY v1 的真实慢门框 UI 试验确认发送锁定，资源恢复后首帧可建小屋。修订 D2 场景之后的 READY v1 组合运行普通诊断 29/29，无前台。H-local-edit 200/200 正确，p50 31.7 ms、p95 38.3 ms，反馈上界代理 p95 29.7 ms。普通切档单独 FAIL，CDP 堆栈 `updateEntityView:948 → enterSelectedLevel:1436`。发布后内部读回混用仍关闭的伴侣提交作用域。修复请求已交 Gemini v2。证据 `.runtime-cache/qa-v13-latency-review.5gF82C/ready-slot-stack.json`，总表 `.runtime-cache/qa-playable-v14-ready.fVteX0/.runtime-cache/v14-perf-headless.json`。
- 新 LATENCY v1 两份补丁有 10/10 新受控 Node 测试通过，仍因审计客户端 TS2322 无法完成构建。阶段语义及请求值与已验证路由需独立签收，已将语义及类型失败退给 Gemini。预连接真实收益还未测。

- 小马候选经全量测试（Node 586 通过、1 跳过、0 失败，Vitest 1/1）和普通真实订阅验收后，已于同地址上线。实际进程 33778，源码提交 `e198179ef7c313d6f98cdd1be5040589a16eedb9`，产物 `.runtime-cache/qa-v13-shape-intake.07a8EI/.runtime-cache/sdk-stage-ux1i2W`。未合入 READY v1 或 LATENCY v1。

- READY-v2 与新版小马合流。本地 V14 候选 `b9b619c26b4c73e73ee1ab45506da32915acb8e1` 已上线，PID 89599，产物 `.runtime-cache/qa-v14-ready-v2.mSeVdA/.runtime-cache/sdk-stage-St1SUR`。真实 Chrome 受控慢门框阶段正常禁用输入与发送、Enter 无创建、首帧可建屋；A→B→A 成功切换并恢复 4 条同 ID 墙体，普通受控模型澄清后 rev1 保持。确切证据 `.runtime-cache/qa-v14-ready-independent.wQ65Tt/ready-readback.json`。全量 Node 589 通过、1 跳过、0 失败，Vitest 1/1，类型、构建、边界均通过。正在重跑 R14 exact 的 29 个无前台性能场景。

## V15 颜色与首次输入上线

- 当前 29354 进程 84728，干净提交 `f032b177e9ca79e9b111e980a773389f190db7b6`，固定引擎包 SHA 不变。全量 Node 591/592 通过、1 跳过、0 失败，Vitest 1/1。构建、类型、模块边界、合流独立冷开、角色/全景、造屋和 A→B→A 墙体 4→0→4 通过。
- 新版真实同句颜色验收：GPT-6.2-Sol 中 / Fast 生成肉眼可辨蓝石拱门，落档 rev1。W 从 z=6.5m 走过门洞到 −0.740m，移向柱子后被挡在 z=0.75990m。收令 5.2ms，开轮 4456.1ms，首增量 11026.7ms，粗框 17999.1ms，首真实生长 18505.5ms，可见 22585.5ms、总 22586.3ms，临门到首真实交互 167.9ms。单一实模样本未达到开放造物的粗框/首施工时间线。读回 `.runtime-cache/qa-v15-candidate.QIWjUA/.runtime-cache/real-blue-arch/readback.json`。同几何、同前视的玻璃/蓝玻璃/蓝石 RGB A/B、物理和旧档另实测 `.runtime-cache/qa-color-independent.VRsUXj/QA-P0-COLOR.md`。
- V14 readiness exact 候选的无前台 29/29 诊断已结束，200 次本地改门全部正确，编辑 p50 32.7ms / p95 45.1ms。此成绩的精确 SHA 为 `b9b619c26b4c73e73ee1ab45506da32915acb8e1`，保留独立证据 `.runtime-cache/qa-v14-ready-v2.mSeVdA/.runtime-cache/v14-ready-v2-perf-headless.json`。正式有头门禁、真实原版配对与十分钟全通道仍待验。

## 预连接、角色手感与八通道短片

- 当前 V15 精确提交 f032b177 在无前台 Chrome WebGPU 性能诊断 29/29。空场样本 p95 16.8 ms、p99 16.8 ms，实测 60.00 FPS。原始数据 `.runtime-cache/qa-v15-candidate.QIWjUA/.runtime-cache/v15-perf-headless.json`。正式有头及原版逐能力门禁未签。
- 角色手感普通 W 950 ms，Z 方向 2.906 m，Shift+W 950 ms，0.710 m。单跳相对起跳前站立高度约 0.820 m。原版实际运行 UE 只读玩家默认配置为走速上限 5 m/s、起跳 5 m/s、重力 9.8 m/s²。两侧均保留当前世界，未把原版配置视作真实按键测量。原始记录 `.runtime-cache/qa-v15-player-locomotion/readback.json`。
- 真实 Chrome 普通八通道采集，局部从新档建屋、正常 W 移动，在线 8 帧 720p30、固定步 38 至 52、步间隔 2；同文件两次真实离线渲染，7 个像素通道与相机总 128/128 完全一致。236,037,120 B 原始 TAR。证据 `.runtime-cache/qa-v15-capture-independent.ExjEj9/online/download.json`、`.runtime-cache/qa-v15-capture-independent.ExjEj9/replay/readback.json`。施工中与十分钟不在已签短片范围。
- 十分钟按钮的独立代码核对：旧 live-eight-channel-session 把全段原始通道缓存在浏览器内存，再分配整片 TAR；act/receipt 占了两个通道，未输出真实 part/motion。同规格 18,000 帧原始量约 531 GB，系统盘当时可用约 54 GiB。因此未启动真实长录，并将已有真正原生通道、有界流式 WebDataset sink、D-29 清单和分片闭环交 Gemini。
- 审计 v2 的普通下载已真实浏览器受控验证成功/取消/拒绝各一行，无 provider 原始私有输出。真实接触 t3 只在只读遥测，未列入下载字段。证据 `.runtime-cache/qa-v15-audit-download.GcOfME/browser-audit.jsonl`。受控独立反例、TypeScript 错误、账号隔离、安全取消及首帧前接线已书面交回 `.runtime-cache/gemini-p0-latency-v13/QA-v2-merge-blockers.md`。

## V16 原版走跳参数上线

- 当前 29354 PID 17913，干净本地候选 `d85256827169d3d94e91296aeed10276f79b841f`，产物 `.runtime-cache/qa-v16-locomotion.P8tyrj/.runtime-cache/sdk-stage-FNnPvo`。构建、类型、模块边界、固定 SDK 完整性通过。确切版本 Node 594/595 通过，1 跳过，0 失败；Vitest 1/1。精确 V16 无前台 29/29，正式有头门禁另验。
- 同机器同输入 Chrome 独立对照，V15→V16：W 3.0585→4.9953 m/s，Shift 0.7338→1.1989 m/s（23.992%→24.000%），两次跳跃各 0.8203→1.2342 m，停步与 F6 切换漂移均为零；全景中的世界推进 23 tick。证据 `.runtime-cache/qa-locomotion-independent.UgnoTr/v15.json` 与 `.runtime-cache/qa-locomotion-independent.UgnoTr/v16.json`。暂未对同键鼠序列在原版实机做配对。碰撞体和台阶与原来的体素实现相同。
- 在候选正常键盘穿过受控水深存档，未改水深倍率；按固定步计干地 5.000、浅水 3.653、深水 2.250、离水 5.000 m/s。证据 `.runtime-cache/qa-v16-locomotion.P8tyrj/.runtime-cache/qa-water-v16-fixed/readback.json`。只更新隔离验收脚本对较快步距的采样区间和计数，独立保留浅/深水比例及同样的误差界。
- V15 旧档建屋加蓝门 v2 在 V16 同 origin 完全复开。V16 131 个真实键鼠输入 tick，两份离线的 132 个世界投影哈希和 132 个带 Rapier KCC 的逐步哈希完全一致，终点和在线同值。旧 V15 输入日志继续对应原候选及原 SDK。证据 `.runtime-cache/qa-v16-locomotion-replay.A7jKls/readback.json`。

## V16 三线独立复验

- 试玩 `29354` 仍为 PID 17913 和干净提交 `d85256827169d3d94e91296aeed10276f79b841f`。本轮拒绝的补丁均未部署。`main` 仍为 `ffdb8baebf3a43dc194c32292600eba5ab9df6bc`，`integration` 仍为 `50908761097667186537172501e3e4e24979709c`，未配置 remote。
- **首屏占用恢复。** 内置浏览器后台打开 `29354` 的新标签，真实结果为「已有其他游戏页面打开此世界」，画布持续显示「正在进入草原」。随即关掉 QA 标签。用同一干净产物开隔离端口 `29378`，普通新档明确出现画布、角色站立、三层级联阴影和可用输入。第二个同源标签的浏览器时间 29.286 s 时仍显示「正在进入草原」、发送禁用。关闭隔离首标签，普通刷新后取样于导航第 5.636 s，显示「本地新档」「在草原」、可输入、revision 0。5.636 s 是成功读回时刻，首帧到达时间本轮未计。已关 QA 标签和临时服务，保留实际试玩。Gemini 首屏工单已确认执行。
- **模型审计 v3。** V16 隔离应用 `7ac40e18a6fc8210686e1433398be578eeee63a6c538d1e25c3e91652cc99a2c`，类型通过，新增 8/8、原有 9/9，显式模型改道和矛盾的 Fast 回执正确拒绝。两项独立反例仍失败。只在线程初始化确认 priority、实际回合档位为空时，当前 UI 仍显示 Fast。终态原文与结构结果不一致时，客户端确实拒绝，但已发布「已验证」时延。证据 `.runtime-cache/qa-latency-audit-v3-independent.qvz98Y/audit-v3-independent-readback.jsonl`。真实订阅调用 0 次。
- **预连接与首粗框 v3。** 预连接组合类型通过，定向 8/10。独立受控证明身份字段仅有订阅类型时会错误继承澄清，目录挂起约 511 ms 返回 409 而非超时 504，HTTP 关闭后暖进程仍在。含唯一标识的账号切换和开轮前取消零 `turn/start` 通过。三份 v3 应按审计、预连接、首粗框顺序叠在 V16。组合定向 83/84，三条 `first-envelope.test.ts` 类型错误，故未通过正式构建。证据 `.runtime-cache/gemini-p0-latency-v13/QA-v3-merge-blockers.md` 与 `.runtime-cache/qa-v16-envelope-v3.4xAHNh/{tsc.log,targeted.tap}`。Gemini 的本机 MacBook Pro 显示离线时，审计和预连接返修仍在输入草稿。
- **首粗框取消画面回归。** 独立隔离 Chrome 158 使用固定 SDK 诊断暂存，由普通输入和取消按钮触发，服务端受控且零真实模型调用。真实画布在 154.6 ms 绘出粗框。取消后夹具才向仍开的连接写入完整计划、三个构件和终态。界面收到取消回执且重新可发送，revision 0、零结构、玩家坐标与开始一致。取消后 PNG 和粗框 PNG 的 SHA-256 完全相同，粗框仍留在画布。疑似关闭施工预览后没有触发空闲画布刷新，修复后需普通取消按钮一并证明画布清除和无落档。诊断直接调用 SDK 暂存工具且未改候选源文件，正式构建仍为失败。证据 `.runtime-cache/qa-v16-envelope-v3.4xAHNh/{readback.json,01-coarse-envelope-visible.png,02-after-cancel-and-late-final.png}`。
- **长录 v1。** V16 隔离副本干净应用 `d34eab7256d421b11b60801f47e5450a50c5f955e8f054a55ca42bc807041500`。静态确认真实附件与磁盘预检，类型检查失败三处，两个定向测试均为 Node 缺少浏览器 Origin 导致 HTTP 403。普通启动未接同源接收器，实际键鼠读取路径不进入新记录，动作/回执未写最终 WebDataset，其他录制入口仍可抢同一个 renderer。保留同源防线。独立证据与 Gemini 返修要求 `.runtime-cache/gemini-p0-long-capture/QA-v1-blockers.md`。未跑 18,000 帧，未向外部磁盘写入。

## V16 普通玩家造物后的物理交互

- 独立 Chrome 用 V16 精确产物和固定 SDK，以普通输入框发出「在面前放一个可以推的小木箱」，再按 W 接近并推动可见物体。仅模型规划回复走本地受控夹具，浏览器与物理原生路径照常运行，真实订阅调用 0 次。
- 箱体 18 kg，静放 24 tick 零水平移动。玩家移动 4.526 m，箱体被推 0.301 m，末态与箱面 0.274 m；Rapier 与渲染位置读回差为 0，世界修订保持为创建后的 1。一次从接触尝试到物理反馈为 50.2 ms，含走到物体的时间为 849.0 ms。QA 主控复核了逐步读回及两张实际画布截图，角色、箱体和阴影可见。证据 `.runtime-cache/qa-v16-physics.PPPM1Y/{readback.json,01-spawn.png,02-after-push.png}`。
- 首屏新补丁仍未落盘。Gemini 的首屏目录按追踪文件与 V16 完全一致。独立 QA 已准备可绑定候选和固定 SDK 的双标签浏览器脚本 `.runtime-cache/qa-startup-recovery-independent.vV2aHp/browser-startup-recovery.mjs`。核对第二标签明确失败、首标签继续持有写租约、关闭首标签后从普通重试入口进草原并可走动。脚本本轮只做语法检查。
- 桌面 Gemini 的用户指定会话和 Neon 可打开，网页本机桥仍显示离线。准备确认已有项目目录时，桌面控制报告用户已更改应用界面。本轮在该处交还控制，未提交重复工单。模型 v4、首屏恢复及长录 v2 尚无新 patch。
