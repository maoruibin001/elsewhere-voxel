# B3 首批独立验收

**结论为部分交付，B3 全量门禁未通过。** 精确 V16 `d85256827169d3d94e91296aeed10276f79b841f`。最初七份脚本独立 Node 实测 **23 条，10 通过、10 失败、3 跳过**。稍后到达的九份脚本用作者指定的分文件 Bun 聚合复测，**31 条，14 通过、11 失败、6 跳过**。31 条是测试断言数。90 项登记经同 C1 项目集合逐一比对一致，完整产品对等签收为 **0/90**。

真实普通入口 M1 使用固定重建阶段 `sdk-stage-PmyYDA` 和 Chrome 158 无头，随后在同一临时浏览器档重开。所有浏览器访问仅发生在隔离 loopback，产物中的已用地址为临时 `127.0.0.1:50275`。真实模型调用 0，未运行原版、未读取留出题、不操作 29354 或现有存档。产品源码、引擎、共享 stage 均无改动。实际 V16、stage、SDK 与入口文件 SHA 见 [独立读回](independent-readback.json)。

## 测试错误、源码差异和用户入口

| 范围 | 独立结论 | 证据与限制 |
| --- | --- | --- |
| M1 本地键鼠真实入口 | **通过受测本地分支。随包调用原样失败。** | 原 `run-m1-local.ts` 的 dry-run 只输出命令。真正启动时，归档 `normal-m1.mjs` 缺 `../../browser-acceptance.model-ui.ts`，在启动页面前报 ERR_MODULE_NOT_FOUND。只在隔离布局补入固定 V16 的同一辅助文件，原 Gemini 两脚本保持字节不变后实跑。新档、真画面、建屋入门、同一房增层登楼、站在二楼拒撤、回地面撤、重开和同一房门着色全部成功。修订序列 0→1→1→2→2→2→3→3→4，房屋始终 house-1。脚本使用本地快道的已知措辞。J8 与 J10 的另两条计划原句在本地 parser 返回 null，属于局部语言能力差异。真实模型、完整 F6／输入捕获及整段重放继续明确跳过。 [执行日志](logs/m1-isolated-layout-repaired.log) · [新鲜页轨迹](m1-run/journey.json) |
| RC-02 | **真实容量与重名规则差异。** | 生产 assembly 拒绝 8193 和 16384。原 16384 用例在 assembly 首断言失败，后面的生产蓝图检查不会运行。独立使用带轮与驾驶舱、已连接且无重叠的生产蓝图验证。8192 接受，8193/16384/16385 均因占格上限拒绝。同一 ID 的两个相邻部件实际被蓝图服务接受，原用例标题声称测重名但没有调用该负例。本轮是服务验证，没有打开机体编辑器。 [阈值和重名读回](independent-readback.json) |
| FX-05 | **真实预设缺项。** | 生产渲染服务在 ECS 夹具中通过预览、取消、提交和旧预览版本拒绝。目录实测缺 morning、noon、dusk、overcast。该红灯从实际目录判出。用例没有从环境面板看实际 GPU 帧、落档或重开。 [原始定向](logs/bun-per-suite/high-risk-fx05.test.log) |
| FX-02 | **真实提案参数差异。** | 固定步水场通过高障碍和开口后的漫流。原深度测试在 3 m 首断言停，独立读回 V16 接受 0.05 和 2 m，拒绝 2.001、3、15 m，且拒绝 1、25、100 m 三个明确半径。原水场用例标题有移除／抽干，但测试体只验证障碍和边界。MIMI 普通水场、画面、撤销仍待验。 [独立读回](independent-readback.json) |
| TX-03 | **真实名称边界差异，生命周期子项通过。** | 生产 store 经内存 IndexedDB/锁替身验证保存不加修订、重名、占位拒恢复、恢复及撤销。独立实读接受空格、Unicode、双连字符、末连字符和大写首字母等 U 拒绝的名称，40 字符接受、41/128 字符拒绝。此用例没有用实际浏览器检查点面板或真实存档重开。 [原始定向](logs/bun-per-suite/high-risk-tx03.test.log) · [独立读回](independent-readback.json) |
| AI-03 | **输入与协议子项通过。** | 实际文件和模型协议校验函数拒绝超限和坏格式。进一步用同一个受控 fetch 走合法分析与写提案，确有两次 fixture 请求，合法分析通过、写提案拒绝。协议 outcome 可核准，普通拖图、真实模型、分析前后世界哈希仍无独立实跑。 [独立读回](independent-readback.json) |
| BE-05 | **故障隔离通过，JS 方言差异实证。** | 真实运行时同场好坏规则分开，坏规则 fault 且速度归零，替换恢复。作者红例只定义 `function step(ctx)`，U 的固定契约要求函数体返回结果，故这一条原样不足以证明同稿差异。独立只读 U 固定测试文本中合法的 `return { offset: [1, 2, 3], rotation: [0, 45, 0] };`，只运行在 V16，实得 `UNKNOWN_INSTRUCTION:return`。仍缺 normal authoring 路径和完整预算边界。 [独立读回](independent-readback.json) |
| WB-08 （后到快照） | **录制参数源码差异，使用路径待验。** | 固定 V16 普通页面调用 30 fps，优先 VP9。作者单测只检查是否有 `captureStream(20)`，其辅助正向只查沙盒合成录像的 EBML 头和 JSONL 来源。真实 Canvas、视觉覆盖、可播帧与码率没有用这份 runner 验证。 [原始定向](logs/bun-per-suite/high-risk-wb08-and-blocked.test.log) |

## 90 项真实执行覆盖

[逐 AC 核对表](coverage-90.tsv) 的 90 个 ID 与 C1 台账逐一一致，排除 AI-02，共 13 组。Bun runner 实际分为 **7 项有局部生产规则／固定源码断言、3 项仅校验 M1 历史文件且可复用独立浏览器部分路径、3 项直接跳过、77 项只有注册规格**。原 runner 本身不会启动真实 M1 浏览器。只声明的 `reports/expected/*.json` 与 `reports/actual/*.json` 没有被它写出。能力注册表完整性断言的三条绿色计入测试数，覆盖作用是登记校验。

作者推荐的 `bun runners/run-all.ts` 真实返回 **0**，同次聚合结果仍含 11 条失败。此 wrapper 未将子套件状态传播为失败，不能用总进程成功证明产品门禁通过。它按文件隔离运行。直接将全部文件交给一个 Bun test 进程会额外触发该 Bun 版本的 `node:test` 兼容错误，本轮保留该诊断但只采信按文件运行的统计。M1 归档导入失败和本次独立夹具的首次不完整存档初始化也分别归为测试环境错误。

## 可复跑材料

- `producer/`、`producer-later/` 为先后两个未改字节的快照。 `m1-source/` 保留真实浏览器复验使用的归档脚本和固定辅助模块。[文件哈希](frozen-sha256.json)
- [实际运行命令](commands.txt) · [退出码](logs/exit-codes.tsv) · [Node 原始测试](logs/node-tests.tap) · [Bun 独立汇总](logs/b3-execution-summary.json)
- 独立运行的临时布局从固定 V16 链接 `src`、`node_modules`、`game.mjs`，把作者冻结副本放在该布局的 `.runtime-cache/expert-v2-gemini-b3/`，以满足作者相对路径。对 Node 子集使用同结构的 `.runtime-cache/b3/`。原 M1 诊断布局缺 helper，实跑布局的 `acceptance/baseline/browser-acceptance.model-ui.ts` 来自固定 V16。浏览器命令在子进程移除 `EW_MIMI_*` 和 API key 环境项。
