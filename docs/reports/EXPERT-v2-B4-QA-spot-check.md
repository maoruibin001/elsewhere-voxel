# B4 · 原版规格独立抽查（首轮）

2026-12-05。由未编写 B2 的核查人抽查 9/90 项。选取草原移动、镜头、规则、造物与碰撞，以及机体拼装的高风险边界。**6 项的抽查字段与固定源码吻合，3 项需补齐规格范围或限定断言。RC-02 同时发现 V16 与原版规格的确定差异。** 本轮只评源码可得结论。B3 尚无全量可执行用例，未签 B4 最终门禁，也未签体素版对等。 [B2 初版](EXPERT-v2-B-source-spec-inventory.md) · [执行方案](EXPERT-execution-plan-v2.md)

## 源码身份

- `U` 为 `/Users/maoruibin/extensions/github/elsewhere-ue` 的 `537c21ccd68c38a714bd0c253504612e204e5a9d`（Merge pull request #48）。`elsewhere-assets` 是指向 `1ca9e3b0d73597cbd375237a03bd193a404c3a35` 的 gitlink。工作树的 `LCMovement.cpp` 有本地改动，所有 U 引用都以 `git show` 固定对象为准。`docs/forgeax-migration/` 仅在本地工作树出现，U 的树中无此目录，01/08 用作 AC 枚举和旅程入口线索。
- `R` 为 `/Users/maoruibin/extensions/github/elsewhere-ue-pr-69` 的 `1750eb9f367fd1536390d43899c444d0eb1bb671`（Restore visible third-person character skinning）。固定对象的 `scripts/wonderland_collision.mjs:4–35` 使用 0.42 m 半径、0.96 m 半高、0.015 m skin 的 Rapier KCC，并配置 0.4 m 台阶和 0.1 m 吸地。`scripts/wonderland_web_client.mjs:1978–2002` 在未受祝福时走速 2.2 m/s、Shift 为 5.6 m/s。`scripts/wonderland_placement.mjs:53–67,88–116` 在旋转后的足印内按地形格查坡度和净空，并搜索替代坐标。这些是 R 的工程参考。U 与 R 的速度和放置规则分别取证。
- `V` 为 `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H` 可读取的 `d85256827169d3d94e91296aeed10276f79b841f`。`Pawn/` 展开为 `project/Source/ProjectLC/`，`LC/` 展开为 `ue/Plugins/LevelControlRuntime/Source/LevelControlRuntime/Private/`。源码查验采用 `git -C "$repo" show "${ref}:${file}" | nl -ba`。本轮没有运行原版、访问留出题集、改动源码或调用模型。

## 九项交叉核对

| AC | 独立重述与固定源码 | B4 初审及 B3 可执行断言 |
| --- | --- | --- |
| PL-01 | U 角色胶囊半径 42 cm、含端帽半高 96 cm。基础 walk max 和 JumpZVelocity 均为 500 cm/s，行走及空中制动为 2,000 / 1,500 cm/s²，AirControl 为 0.35。普通轴和 Shift 轴都按控制器水平 yaw 变换，Shift 左右键任一按下时把轴输入乘 0.24，材料倍数另乘到移动组件返回的最大速度。`Pawn/LCCharacter.cpp:19–40,88–113`。 | **确认。** 从新档按固定持续时间 W、各侧 Shift+W、松键、Space，录像和逐 tick 记录轨迹。0.24 可作为输入缩放断言，精确稳态速度、重力和加速曲线仍要有固定 UE 组件默认值或独立判据。 |
| PL-02 | U 的 F6 进入全景，把镜头放在玩家后 35 m、上 27 m 并看回玩家，暂时忽略玩家移动与看向，关闭再交给 Pawn。单轴平移 40 m/s，两轴向量相加没有归一化。滚轮事件以每个采到的键沿 4° 改 FOV，限制 24–108°。`Pawn/PrairieView.cpp:12–54`。 | **确认，补边界。** B3 用单轴按键测 40 m/s，另测二维按键合成，缩放对准边界各多滚一次。玩家位置在全景输入下不应被 WASD 驱动。这个分支只证明取消玩家输入，世界持续推进需另记场景 tick。 |
| RL-04 | U 进入有效触发区时分配递增 Order，离区取消 active。每个速度、起跳、重力属性先用 Pawn 默认或显式基础配置，再依进入顺序覆盖，取最后一个设置该属性的活动区。同 tick 同时命中时循环以规则 ID 排序。材料倍数最后作用于最大移动速度。`LC/LCRules.cpp:387–418`、`LC/LCMovement.cpp:21–58,61–95`、`Pawn/LCCharacter.cpp:19–24`。 | **确认，补同 tick 行为。** 创建交叠 A/B，令两区分别覆盖部分属性并共享其一，改变进入顺序并从 B 退回仅 A 的地方。另单测同时进入，验证每属性来源、回退和材质速度倍数。 |
| BL-01 | U `CoarsePlan` 接受 1–32 个模块的全尺寸盒、局部布局、依赖及有限的全局元信息，明确拒绝粗计划顶层 `nodes`、`definitions`、`motion`、`collider`。布局拒绝重复 ID、未知/循环依赖，以及 `at` 与相对放置并用。先判期望版本，再重新读玩家状态，发布空实体预览成功后回 `designing`。当施工镜头功能已启用时，仅有区域线框也允许获得镜头控制。`tools/lgg/stream_types.py:21–66`、`tools/lgg/stream.py:67–120,172–242`、`LC/LCPresentation.cpp:299–305`。 | **确认，限定粗计划允许伴随元信息。** 用一个模块与含依赖的双模块例，预览线框和正式世界版本分开记录。顶层塞成品几何、错误版本或循环依赖时应拒绝，普通世界版本应保持。预览提交不代表已有成品。 |
| BL-02 | U 的投递日志按 request_id 哈希定位，原模块和 build_id 相同才能复用，对方不同会拒绝。新投递须属于已发布计划、版本连续且依赖已经有效。同一活动稿遇到世界/预览版本变化会拒绝；取消后迟到的未提交模块在非 retry 且未有 applied 回执分支拒绝。`retry_revision` 为失败后改正留口。重构使已投递而发生位置变化的模块失效，已有版本受改动的依赖可传递失效；所有模块有效后产生 `reconcile` 正式事务。`tools/lgg/stream.py:418–514,558–653`。 | **部分。** B2 原话将 plan 重放概括为整个 request_id 冲突。U 的 plan 存档键含 `name[:32]` 与 request_id 散列，`stream.py:172–188,231–242` 只证明同一 build_id 的内容检查，`mcp_server.py:98–109,443–445` 的包装只检查运行上下文并调函数。改计划名称前缀后的端到端结果还依赖底层 preview 去重，不能从该段外推。B3 需分别验证同计划重放、改大小、改名复用、取消后新迟到、相同投递旧回执、已提交后带新版本追改、失败可纠正，禁止把这些分支合成一个测试。 |
| BL-05 | U 原生 `create` 只在显式 `snap: true` 时沿 Z 从目标上 50 m 到下 100 m 用 Visibility trace 找支撑，排除玩家。命中后中心 Z 是碰撞点加实体 AABB 半高。无支撑拒绝。「玩家重叠」用实体 AABB 到胶囊中心线的平方距离与半径比较，排除无碰撞或 decal。`LC/LCTxService.cpp:277–290,411–428,497–503`。U 另有 `mimi.catalog` 搜配方、`mimi.place` 编译资源并建立结构，两者可追到 `tools/lc/prairie.py:37–98,110–155,357–400`。 | **部分。** 原生 snap 分支证据成立，不能直接用它代替目录和 `mimi.place` 的摆放语义。B3 分别走目录搜索、指定窗数的房屋、资产接地、显式无支撑、胶囊重叠和阵列对齐。最后一项需再定位固定对象的普通入口路径。 |
| BL-08 | U 新造物 `lgg_plan` 到真正发布前才读 `player-status`，默认沿最新前向保留 2 m 近沿间距，范围 0.5–1000 m，默认 Z 取脚底。`at` 与 `front_m` 互斥，既有生成锚点在未显式新选 `at` 时保持，后续模块使用保存的锚点。4.5 m 支撑、1 m 半径、2.5 m 全高来自回合上下文探针。`tools/lgg/build.py:340–369`、`tools/lgg/stream.py:197–228,325–355,386–388`、`tools/lc/turn_context.py:71–88`。 | **部分。** 上述能确定新造物的相对摆放和后续重用，AC 的既有灯架移动、旋转、改名、缩放和整件删除仍需各自的引用、变更预览、确认和拒绝规则。B3 分开检查提交后转向再发表轮廓，以及从普通入口对同一 ID 执行偏移、旋转与删除。 |
| PH-02 | U 显式声明 1–16 个盒／球／胶囊，质量 0.01–100,000 kg，盒全尺寸，球半径，胶囊半高含端帽且不小于半径。自动推导仅在 `pushable`、`sensor` 使用复合体；默认 auto/solid 留给原生逐部件，同时推导报告超过形状数限制或其他几何近似。推箱是 dynamic 且受重力，sensor 是 trigger 且不受重力。`tools/lgg/stream_types.py:69–105`、`tools/lgg/collision.py:29–51,63–108`、`tools/lc/prairie.py:435–445`。 | **确认，限定自动分支。** 用合法 16 形状和显式非法 17、胶囊半高不足验证拒绝。另做自动过预算的稀疏结构，确认 `approximate` 明确、空洞仍能通过或明确标明限制。动态接触改变箱体姿态，传感器只报告重叠；普通入口是否完整仍需运行取证。 |
| RC-02 | U 网格每格 0.35 m，整数坐标限制 ±32,768，旋转为 90° 倍数。填充仅 chassis，from/to 双端包含；空心只保留边界，但先校验整个包围盒格数。镜像 Y 轴取整数或半格，轴上占位与变换面、斜率法线和能力均不变时去重。节点重名、超过 16,384 已占格和格冲突有独立错误，冲突带格坐标和两个节点。`tools/robocraft/geometry.py:14–15,32–33,75–93`、`tools/robocraft/blueprint.py:43,335–350,584–587,643–680`。 | **确认原版，V16 源码有差异。** V 的 `src/robocraft/internal/assembly.ts:9,87,110` 与 `src/robocraft/internal/robocraft-runtime.ts:10,337` 均以 8,192 为上限。B3 准备分别占用 8,192、8,193、16,384、16,385 个独立合法格的构件，范围内保持连接且无碰撞。独立检查轴上去重、半格镜像、空心边界；大空心盒的包围盒预算需要与最终占格预算分开测。原版编译器可定位，体素的普通入口还要实跑，不能以低层夹具替代产品验证。 |

## 交接

B3 应优先把 RC-02 容量差异落成可执行负例。BL-02 要在用例中区分缓存命中、相同编号异请求、普通取消、失败可纠正和已提交后编辑。BL-05 与 BL-08 要分别补目录/阵列和已有原件编辑的全规格。C5 的重力、加速和位置容差仍须在验收前登记。首轮抽查只覆盖优先条目，本轮没有签发 90 项通过或作原版二进制实机结论。
