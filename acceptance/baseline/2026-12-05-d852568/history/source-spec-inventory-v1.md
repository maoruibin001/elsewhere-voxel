# Elsewhere 执行方案 v2 原版源码规格盘点

核查日期 2026-12-05。方法为读取两个本地仓库的固定 Git 对象。已核验 B1，地面移动、造物、摆放、事务、规则、部分关卡和机体能力进入 B2 初版。其余条目保留源文件入口和用例线索。没有运行 UE，没有读取留出题集，没有调用模型。

## B1 固定来源

| 身份 | 本地只读对象 | 用途 |
| --- | --- | --- |
| U | `/Users/maoruibin/extensions/github/elsewhere-ue` · `537c21ccd68c38a714bd0c253504612e204e5a9d` · Merge pull request #48 | 原版规格依据 |
| R | `/Users/maoruibin/extensions/github/elsewhere-ue-pr-69` · `1750eb9f367fd1536390d43899c444d0eb1bb671` · Restore visible third-person character skinning | 浏览器实现参考 |
| 外置资源 | U 的 `elsewhere-assets` 为 gitlink，目标 `1ca9e3b0d73597cbd375237a03bd193a404c3a35` | 资源本体和 UE 二进制不纳入本次源码结论 |

`U 文件:行` 和 `R 文件:行` 分别绑定表中完整 SHA。下文 `LC/` 展开为 `ue/Plugins/LevelControlRuntime/Source/LevelControlRuntime/Private/`，`Pawn/` 展开为 `project/Source/ProjectLC/`。复核时可运行 `git -C <仓库> show <SHA>:<文件> | nl -ba`。UE 工作树的 `LCMovement.cpp` 有本地改动，本文所有原版引用使用 `git show` 读取固定对象。

**目录和证据来源要区分。** 01 和 08 的 `docs/forgeax-migration/` 不存在于 U 的 Git 树。它们和体素版 90 份 `original/source.json` 提供能力枚举、旧行号和测试入口。行为规格以本表定位的固定代码为准。90 项的已知历史记录都没有用于推定 V16 从普通入口通过。

## B2 优先项目的源码约束

| AC | 从固定对象读出的可检验行为与边界 | 固定源码 | B3 可执行检查建议 |
| --- | --- | --- | --- |
| PL-01 | 角色胶囊半径 42 cm、半高 96 cm。默认最大行走速度和起跳竖直速度均为 500 cm/s，基础行走制动 2,000 cm/s²，落地前制动 1,500 cm/s²，空中控制参数 0.35。左右 Shift 把**输入轴**乘 0.24，方向取控制器的水平 yaw。材料速度比例乘到最大速度。UE 工程未找到明确覆盖默认重力或 MaxAcceleration 的常量，且精确 Shift 稳态曲线由 UE 移动组件解释。 | U `Pawn/LCCharacter.cpp:19–40,88–113` | 固定看向，录普通 W、Shift+W、松键制动和跳跃全曲线。单以 5×0.24 推出精确速度或把测得重力当成仓库常量，均不得作为 C5 的已知输入。 |
| PL-02 | F6 在角色和全景之间切换。进入全景以玩家沿水平朝向后方 35 m、上方 27 m 布机位；WASD 以每秒 40 m 平移全景，滚轮每格调整 4° 且限制 24–108°。全景时忽略角色移动和看向输入，第二次切回角色。 | U `Pawn/PrairieView.cpp:12–54` | 同一世界来回切换，读取玩家位置、全景位置和 FOV，验证移动平台仍更新且玩家自身不被 WASD 移动。 |
| PL-03 | 只有处于可行走地面、命中当前底座的有效实例才绑定支撑叶。根据足底所在叶的局部点应用新旧支撑变换差，移动做扫掠；穿透恢复后只重试到原目标的剩余位移，遇阻沿表面滑动。离台继承允许轴上的实际承载速度；叶丢失强制重验落脚。 | U `Pawn/LCRidingMovement.cpp:30–68,78–132` | 站上平移和旋转支撑、遇阻、跳离和删除支撑，检查位置与继承速度。独立新造物是否可骑乘需要对应产品入口证据。 |
| AI-01 | 正式伴侣消息交给持有当前世界的一个会话，单次只领取一个，场景变化拒绝旧消息。成功回复进网页聊天；世界和对象引用随后由同一实例查询。 | U `kernel/src/mimi-inbox.mjs:21–62`，`docs/SINGLE-AGENT.md:3–13` | 网页创建后另一个入口接同一制品引用追改；重连和换场景分别试，观测原件 ID 和写入次数。 |
| AI-04 | Codex 是持有持久线程的会话；模型和推理强度要通过目录验证，未显式选强度时使用受支持的原强度或默认值。Fast 设置映射到发出请求时的 priority，不支持的模型选择会清回 default。桌面配置处于等待时拒绝发送，应用成功提示下一条生效。这里能确认 UI/选择逻辑，Fast 实际路由仍须提供方回执。 | U `tools/lc/agent_codex.py:15–44,58–79`，`tools/lc/desktop.py:680–685,866–869` | 选择两个可用模型、改变强度和 Fast。置换配置时实际观测是否锁住，正式测量还要对同一回合提供方回执。 |
| AI-05 | 已连接且输入有效时立即追加玩家消息，忙时显示排队文案。回合开启后创建单个助手气泡，增量追加，结束后固化。世界离线、建造排队、建造完成分别展示；输入只在提交成功后清除。 | U `tools/lc/desktop.py:675–700,874–915` | 普通页面提交后量输入回显、等待、连续回复与最终收口。点击停止、切换焦点、让服务断开分别确认可见状态。 |
| AI-06 | 同一会话租约 10 s，回执超时 300 s，队列最大 16、文本最大 12,000 字符；离线会显式提示检查回执。已领用消息不重发，世界变更、未领用、二次 start 拒绝；桌面将 approval/question 交给用户。这些是 U 的原版实现值，v2 体验门限仍以新计划为准。 | U `kernel/src/mimi-inbox.mjs:6–61`，`tools/lc/desktop.py:870–888` | 两客户端抢租约，进行中断线和迟到回执，同一编号核对不重复创建；另外做歧义澄清与审批用例，语义正确性仍需独立判分。 |
| BL-01 | `lgg_plan` 的 1–32 个模块仅声明粗略全尺寸盒、参考关系与说明。把成品 `nodes`、`definitions`、`motion`、`collider` 放粗框会被拒。系统先校验世界版本、重读玩家位置再启动空几何的预览，回 `construction_status: designing`，只有线框也可申请施工机位。 | U `tools/lgg/stream_types.py:21–66`，`tools/lgg/stream.py:172–242`，`LC/LCPresentation.cpp:300–305` | 提交大小两类请求，见同回合线框、正确尺寸和独立镜头；只收轮廓时正式实体数和版本不增长。 |
| BL-02 | request_id 同内容可查回执，换模块、计划或参数拒绝；未知模块、非连续版本、先交依赖节点之前的后继模块、取消后的迟到数据均有拒绝分支。末段完成才从预览构造整体事务，scheduled 需继续跟进，拒绝保留可纠正状态。 | U `tools/lgg/stream.py:418–485,566–653` | 先让模块迟到、乱序、重复，再在完整交付前取消，检查世界零写；再完成合法序列，观测一个 tx 与一次整体撤销。重定位后的选择性失效仍待单列精确断言。 |
| BL-04 | 静态分段默认 3 s，整场默认 5 s；要求运动区时只能整场。角色移动或在揭示区域内可跳过，Skip 结束呈现并归还镜头，Cancel 还清场景的临时批次、成长对象和线框，标为 cancelled。提交态由正式回执判定。 | U `tools/lgg/stream_types.py:60–66`，`tools/lgg/stream.py:189–193,258–306`，`LC/LCPresentation.cpp:314–331,350–358,379–394` | 录像核对底部先出现，普通移动触发镜头归还。分别量跳过保留已确认造物、取消不留预览和正式写入。Esc 的实际触发入口和按请求音乐仍需补查。 |
| BL-05 | 原生 create 的显式 snap 向位置上下发追踪找碰撞支撑；无地面拒绝。高度按接触点加实体实际 AABB 半高。实体若启用碰撞且与玩家胶囊相交则拒绝。 | U `LC/LCTxService.cpp:411–428` | 给空中悬空/脚下/平地三个正式入口样例，校验零写拒绝和正确贴地。目录、阵列、对齐需要分别补规格。 |
| BL-08 | LGG 的相对前向构建默认从近沿留 2 m，`front_m` 合法范围 0.5–1000 m。实际锚点加上造物近沿偏移，采用最新前向并换算 yaw；若先前已保存相对锚点，后续修改复用固定原点。显式 at 和 front_m 互斥。4.5 m 是回合上下文支撑探针，净空半径 1 m、全高 2.5 m，并非成品默认放置距离。 | U `tools/lgg/build.py:340–369`，`tools/lgg/stream.py:197–215`，`tools/lc/turn_context.py:39–91` | E2E 提交后移动/转向再让模型发表粗框；分别确认生成新锚点、编辑旧对象不漂移。地面探针不足时不能定义成所有物体只能放地面。 |
| QS-01 | 回合注入 `request_id`、世界版本、player。支持增强读回时取两次邻近物体中心样本，相隔 0.15 秒请求，再用原实际采样间隔算速度；坐标及大小两位小数，速度一位小数，API 离线或超时退到基本玩家版本。 | U `tools/lc/turn_context.py:39–94,97–101` | 比较可移动和静态对象的速度读回、读回新鲜度，以及增强查询不可用时的可见输出与零写。 |
| QS-03 | `within` 解析非唯一会返回 ambiguous，选择和分页凭证寿命是开始查询后 120 s，分页还受世界版本和注册表版本约束。明确行为是锁定查询时的观测；对屏幕左向、遮挡和写令牌指纹的组合需要追加断言。 | U `LC/LCSemanticQuery.cpp:50,93,183–197,235,298–318`，`LC/LCTxService.cpp:483–493` | 重复看向改变前后相同自然请求，从选择生成到写入前变更原件并使令牌超时；世界零写且报告具体原因。 |
| TX-01 | UE 原生事务层要求 1–128 字符 `req_id`，已有 ID 直接返缓存。忙与过期 `expected_version` 均返回 rejected。计划层和模块投递层额外校验同一 request_id 的内容是否相同。因此不得把低层缓存的行为等同于普通造物入口的参数冲突校验。 | U `LC/LCTxService.cpp:450–477`，`tools/lgg/stream.py:177–188,418–456` | 同编号同内容、同编号异内容、过期版本、超时后查回执分开执行。 |
| PH-02 | 碰撞声明接受盒、球、胶囊，最多 16 个，质量范围 0.01–100,000 kg；盒全尺寸、球半径、胶囊半高含端帽，非法形状参数拒绝。自动推导先试合并矩形结构，再选代表形状，并明确报告近似与材质体积估算质量。传感触发与推箱为不同 response。 | U `tools/lgg/stream_types.py:69–105`，`tools/lgg/collision.py:48–108` | 推动多形状原件，测推力位移与碰撞空洞；对比声明精确形状、自动降级和非法参数，告知是否近似。 |
| RL-02 | 玩家当前默认速度、起跳和重力取自身组件，换控制角色或复生会获取新默认。全局基础覆盖逐属性生效，活动区仍可在后一步逐属性覆盖；三项实际应用到移动组件。 | U `LC/LCMovement.cpp:21–58` | 显式设置并复位三属性，通过位置轨迹验证效果，测复生后默认没有携带旧角色配置。 |
| RL-04 | 多个活动移动区按 Order 由低到高应用，同一属性由最后应用的有值区覆盖。重力、跳跃、速度可以由不同区同时贡献。材料速度比例乘在合成后返回的最大速度上。 | U `LC/LCMovement.cpp:21–58`，`Pawn/LCCharacter.cpp:19–24` | 不同顺序进入重叠区，读三个属性来源，离开一块时只回退对应属性，再涉水测速度比例。 |
| CA-02、CA-03 | 拼装台和占区感知器由单独 marker source 持有，平台仍承重。能证明负载和感知；不能用感知区存在证明内置拼装编辑器、计分或胜负。代码审核只确定相应布局和声明，本轮未穷尽运营或 UI 路径。 | U `tools/arenas/combat_arena.py:97–109,183–239,298–331` | 角色跨平台、推箱进出感知区，区内外承重和感知事件均保留。竞技场新增玩法另外记录。 |
| RC-02 | 格尺度 0.35 m，机构允许最大 16,384 占格。镜像绕可为半格的轴，镜像面原件在位置、面与能力等都相同时不重复占格；重复节点、超预算及两个构件占格相撞分别拒绝，重叠报坐标和两节点。 | U `tools/robocraft/geometry.py:14`，`tools/robocraft/blueprint.py:43,653–680` | 校验 8193 与 16384 合法占格、16385 拒绝，测镜像边界、孔和相撞。测试容量不要用既有体素 8192 作为原版标准。 |
| RC-04 | 固定预设集合含四个基准和三个扩展，扩展包括双足、特斯拉冲撞车和固定翼。当前玩家能否通过 7 种入口出车，另查启动脚本选项及运行后对照。 | U `tools/robocraft/presets.py:286–308` | 分别列静态、可驾、默认上架 3 种入口与型号清单，按实际能生成/驾驶逐个计数。 |
| RC-11、RC-12 | Python 受控模型从核心遍历可达部件，确定分离岛，吸收护盾、逐时回充与修理。UE 驾驶组件读 force 类型，不能据此当成原版普通角色入口的完整武器、伤害与剥离闭环；需要继续搜接线路径，确定后方可定普通入口判据。 | U `tools/robocraft/damage.py:120–140,169–223,319–357`，`LC/LCCraftDrive.cpp:12–32` | 先做受控分离、损伤、回充的数学断言。普通玩家发射到拆体若无可定位的源码链，按方案提交业主判据。 |
| WB-02 | 赤壁 150 s 时间顶线，存在消灭、僵局提前结束，结束保存判词、最终计数、tick 与世界 hash。 | U `kernel/src/scenarios/red-cliff.mjs:10,133–185` | 普通关卡先观筹备冻结，再开局比较预设和 150 秒条件；保留实际结束原因，撤销状态另补审。 |
| WB-04 | 结算时按关卡开局保存的 ID 检查原时钟楼与原住宅。入口和占地最大积水达到 0.8 m 即不安全；钟楼安全且多数住宅安全为“力挽狂澜”，满足其一为“半壁江山”，皆无为“天灾无情”。36 s 上限或提前僵局。 | U `kernel/src/scenarios/flood-town.mjs:7,29,227–268,350–363` | 普通路径直接开局与抬同一钟楼 A/B，再删除后用同名建筑替代，比较判词和原 ID 不可替换。 |
| WB-16 | 检查 world_ref，先复制当前快照到独立 clone 请命令执行；内部前演和脚本故障探针在 clone；随后进入实际提交路径前还核对世界身份。前演达成只能证明对照世界，正式造物要查独立回执。 | U `kernel/src/world-tools.mjs:86–111,135–141` | 发布会造成全局变化的命令，检验暂定预演期间正式世界 hash 未变；拒绝、重开后的迟到回执同样保持零污染。 |

### R 的参考边界

- `R scripts/wonderland_collision.mjs:4–35,106–141` 展示地形网格碰撞、角色 KCC（0.42 m 半径、0.96 m 半高、0.015 m skin、0.4 m 自动台阶、0.1 m 吸地、75 kg 角色施力）、移动平台相对位移和推物反馈。R 的浏览器角色默认 2.2 m/s，Shift 5.6 m/s，重力 9.8×1.45；这些值与 U 的规则不同。C5 只能以 U 源码声明的数据为规格。对应 `R scripts/wonderland_web_client.mjs:1970–2017`。
- `R scripts/wonderland_placement.mjs:4–20,53–67,88–116` 展示旋转后沿地面投影，用足印实际覆盖的地形三角网格查整个支撑范围，在 120 m 范围内避开玩家和物体后按最短距离查备用格点。可作为“为什么平地偶尔仍失败”的工程诊断；这不是 U 的 LGG 相对锚点合同。
- `R scripts/wonderland_water.mjs:2–21,37–68,70–115` 展示固定子步格点、钉住边界、胶囊排水量和随流输运。`R scripts/wonderland_growth.mjs:102–121` 展示底到顶长出，并在超过时长时结束。R 这些工程参考不替代 U 的动态场、演出和固定 SDK。

## 未签收与需要明确的判据

- C5 的原版引擎默认重力、加速、空中控制到实际位置的映射需要固定 UE 版本的可核对原始依据；已观测的旧进程读回属于历史证据。位置容差需要在正式验证前登记。
- 原版目录已经区分调试、Python 和普通玩家路径。RC-01/02/10–12、旧 Web World API 等不能临时把开发工具直调用作普通游戏通过。B2 应为每项标出原版确实具备的入口，并逐项裁定是否要求体素玩家入口扩展。
- 用户已取消 UE 实机成对验收。体素从正常入口的实测媒体、读回与作者分离仍是 v2 要求。B4 的抽查人应独立签署，B3 应基于表中可检验行为写实际用例。
- 下面的索引是定位入口。未逐段核验的行尚无行为结论。匹配不到已钉住提交的路径不自动等同于能力不存在。

## 90 项目录和固定源码入口

共 90 项，13 组，排除语音 AI-02。上表已将 27 项的部分关键行为回查到代码行，剩余 63 项待逐段核查。01/08 为范围与触发入口的线索；“固定源码入口”只列已能在 U 的 Git 树定位的目录或文件，不能替代逐行规格。

| 能力 | 操作入口线索 | 目录行号 | 固定源码入口 U | 首轮规格状态 |
| --- | --- | --- | --- | --- | --- |
| AC-PL-01 | 草原出生后 WASD 移动、鼠标看向、Space 跳跃，按 Shift 缓行 | 01:L36 · 08:L47 | `Pawn/LCCharacter.cpp` · `Pawn/LCCharacter.h` | 见上表 |
| AC-PL-02 | F6 切换全景，WASD 平移镜头、滚轮缩放，再按 F6 回角色 | 01:L37 · 08:L48 | `Pawn/PrairieView.cpp` | 见上表 |
| AC-PL-03 | 站上移动或转动的平台，走动、跳离或让平台转过障碍 | 01:L38 · 08:L49 | `Pawn/LCRidingMovement.cpp` · `Pawn/LCCharacter.h` · `LC/LCRidingTests.cpp` | 见上表 |
| AC-AI-01 | 桌面说“在前面放一个蓝色信标”，网页接着说“让刚才的信标转起来” | 01:L44 · 08:L87 | `tools/lc/web_inbox.py` · `kernel/src/prairie-service.mjs` · `bridge/check_single_session.py` | 见上表 |
| AC-AI-03 | 将参考图拖进 MIMI，分别问“分析构图”和“按图搭入口” | 01:L46 · 08:L89 | `tools/lc/image_input.py` · `tools/lc/images.py` · `tests/test_images.py` · `tests/check_image_input.py` | 待逐段核查 |
| AC-AI-04 | 打开模型和设置面板，更换模型或思考级别，再发一条指令 | 01:L47 · 08:L90 | `tools/lc/agent_codex.py` · `tools/lc/agent_claude.py` · `tools/lc/agent_models.py` · `tools/lc/agent_capabilities.py` · `tests/test_agent_models.py` · `tests/test_agent_capabilities.py` | 见上表 |
| AC-AI-05 | 展开悬浮球、调整外观或聊天面板大小、连接后执行一轮和续聊 | 01:L48 · 08:L91 | `tools/lc/desktop.py` · `tools/lc/conversation.py` · `tools/lc/turn_context.py` · `tests/test_desktop.py` · `tests/test_turn_context.py` · `tests/test_avatar_panel.py` · `tests/test_window_resize.py` | 见上表 |
| AC-AI-06 | 提出含糊的“传到那边去”、遇到权限询问、建造期间断开或重复发送 | 01:L49 · 08:L92 | `kernel/src/mimi-inbox.mjs` · `tools/lc/authoring.py` · `tests/test_authoring.py` · `tests/test_session_binding.py` | 见上表 |
| AC-BL-01 | “在我面前建一个有左右两个雨棚的站台”，或“造一盏路灯” | 01:L55 · 08:L70 | `tests/test_coarse_first.py` | 见上表 |
| AC-BL-02 | 多模块逐交；放宽第一个框并让后继雨棚随它挪动；取消未完成建造 | 01:L56 · 08:L71 | `tools/lgg/stream.py` · `tests/test_growth.py` · `tests/test_coarse_first.py` · `tests/test_coarse_first_live.py` | 见上表 |
| AC-BL-03 | 造带开口、台阶、柱廊、台基和重复装饰的院子，指定个体差异 | 01:L57 · 08:L72 | `tools/lgg/build.py` · `tests/test_lgg.py` | 待逐段核查 |
| AC-BL-04 | 观看站台逐模块长出，移鼠标、移动角色或 Esc；明确要求整场演出与音乐 | 01:L58 · 08:L73 | `tests/test_build_presentation.py` · `tests/test_short_presentation_live.py` · `LC/LCPresentation.cpp` | 见上表 |
| AC-BL-05 | “找房屋配方并做一间两扇窗的小屋”，或按目录摆长凳/预制休息点 | 01:L59 · 08:L74 | `tools/lc/prairie.py` · `kernel/src/recipes/（目录）` · `tests/test_placement.py` | 见上表 |
| AC-BL-06 | “给刚才的小屋再加一层”，然后撤销 | 01:L60 · 08:L75 | `kernel/src/recipes/town.mjs` · `kernel/src/recipes/coastal-house.mjs` · `kernel/tests/coastal-house-edit.test.mjs` · `bridge/check_unified_prairie.py` | 待逐段核查 |
| AC-BL-07 | “从库里找一座喷泉，放在空地上”，再对喷泉加动作 | 01:L61 · 08:L76 | `kernel/src/assets/library.mjs` · `kernel/src/assets/native-assembly.mjs` · `tools/lc/prairie.py` | 待逐段核查 |
| AC-BL-08 | “将那座灯架移到入口右边、转 90 度”，改名、缩放或删除整个对象 | 01:L62 · 08:L77 | `tools/lc/prairie.py` · `tests/test_placement.py` · `tests/test_turn_context.py` | 见上表 |
| AC-BL-09 | “只把右椅坐面改红”，或改墙、窗口、立柱中的指名部件 | 01:L63 · 08:L78 | `tools/lc/prairie.py` · `tests/test_small_fixes.py` | 待逐段核查 |
| AC-BL-10 | “把柱身改成青铜，地面用石灰石”，预览表面并提交或取消 | 01:L64 · 08:L79 | `LC/LCSurface.cpp` · `tests/test_surfaces.py` · `tests/test_surfaces_live.py` | 待逐段核查 |
| AC-BL-11 | 让一组道具在 2 秒内抬升、移动、旋转、变尺度或振荡；短程让带标签的生物走两步 | 01:L65 · 08:L80 | `LC/LCAction.cpp` · `tests/test_w23_live.py` | 待逐段核查 |
| AC-QS-01 | “前面有什么”“我站在哪里”“水多深” | 01:L71 · 08:L33 | `tools/lc/turn_context.py` · `tools/lc/prairie.py` · `tests/test_turn_context.py` | 见上表 |
| AC-QS-02 | 查找某区域的墙或跟某模块关联的门，筛选、排序、分页 | 01:L72 · 08:L34 | `LC/LCSemanticQuery.cpp` · `LC/LCSemanticTx.cpp` | 待逐段核查 |
| AC-QS-03 | “把我左手边最近的柱子移开”；在含糊的两柱之间重复同请求 | 01:L73 · 08:L35 | `LC/LCSelector.cpp` · `LC/LCSemanticQuery.cpp` | 见上表 |
| AC-QS-04 | 标记区域/别名/功能，再查变更增量，重启并从保存游标恢复 | 01:L74 · 08:L36 | `tools/lc/mcp_server.py` · `LC/LCStoreSemantic.cpp` | 待逐段核查 |
| AC-QS-05 | “蹲不过这里吗”“从这块台阶可以跳到对岸吗”“入口能走到里侧吗” | 01:L75 · 08:L50 | `LC/LCChecks.cpp` · `tools/checks/（目录）` | 待逐段核查 |
| AC-QS-06 | 请求视线判定、原画面截图、同机位前后对比和帧率数据 | 01:L76 · 08:L152 | `LC/LCReview.cpp` · `LC/LCCapture.cpp` · `tests/test_review_live.py` | 待逐段核查 |
| AC-QS-07 | 查询 DSL/几何规则或相似案例后进行创作 | 01:L77 · 08:L93 | `tools/lc/mcp_server.py` · `tools/lgg/knowledge.py` | 待逐段核查 |
| AC-TX-01 | 提交一条建造或编辑，网络超时后通过同一 `request_id` 查结果 | 01:L83 · 08:L37 | `LC/LCTxService.cpp` · `tests/test_growth.py` · `tests/test_authoring.py` | 见上表 |
| AC-TX-02 | “撤销刚才的操作”或指定历史事务 ID | 01:L84 · 08:L38 | `tools/lc/prairie.py` · `LC/LCTxService.cpp` | 待逐段核查 |
| AC-TX-03 | 给当前世界建命名检查点，破坏后恢复，再撤销这次恢复 | 01:L85 · 08:L39 | `LC/LCSnapshot.cpp` · `LC/LCStore.cpp` | 待逐段核查 |
| AC-TX-04 | 进入正式或隔离存档，造物并修改后正常关游戏，再启动 | 01:L86 · 08:L40 | `LC/LCStore.cpp` · `bridge/check_resource_recovery.py` · `bridge/check_collision_momentum.py` | 待逐段核查 |
| AC-TX-05 | “把这件另存为版本一的配方”，再放两个副本并仅改其中一个 | 01:L87 · 08:L41 | `LC/LCPrototypes.cpp` · `tools/lc/prairie.py` · `bridge/check_trajectory_play.py` | 待逐段核查 |
| AC-PH-01 | 造中空拱门、墙和带活动部件的物体，走过门洞再撞墙 | 01:L93 · 08:L51 | `LC/LCDefaultCollision.cpp` · `LC/LCDefaultPawnCollisionTests.cpp` · `bridge/check_default_pawn_collision.py` | 待逐段核查 |
| AC-PH-02 | “放个可推箱/可滚环”，再建一个必须精确留洞的动态部件 | 01:L94 · 08:L52 | `tools/lgg/collision.py` · `LC/LCCollider.cpp` · `tests/test_collision_defaults.py` | 见上表 |
| AC-PH-03 | 分别从墙、动态箱、传感区穿过，替换已有原件的碰撞用途 | 01:L95 · 08:L53 | `LC/LCCollider.cpp` · `tests/test_collider_live.py` | 待逐段核查 |
| AC-PH-04 | 把箱推开、滚球、把物体从高处放下，保存重启并观察惯性 | 01:L96 · 08:L54 | `LC/LCDefaultPushTests.cpp` · `bridge/check_collision_geometry.py` · `bridge/check_collision_momentum.py` · `bridge/check_collision_volumes.py` | 待逐段核查 |
| AC-PH-05 | “让装置穿过感应区、推箱、碰墙倒车” | 01:L97 · 08:L55 | `kernel/src/ue-behavior.mjs` · `kernel/tests/ue-behavior.test.mjs` · `bridge/check_authoring_collision.py` | 待逐段核查 |
| AC-BE-01 | “让现有哥斯拉一直绕空间站走”，或“新建凤凰，绕着它飞” | 01:L103 · 08:L56 | `LC/LCBehavior.cpp` · `bridge/check_orbit.py` | 待逐段核查 |
| AC-BE-02 | 观察哥斯拉交替迈腿、凤凰绕移动目标连续转头扇翅、双针时钟或三叶风车 | 01:L104 · 08:L57 | `tools/lgg/bindings.py` · `kernel/tests/ue-behavior.test.mjs` | 待逐段核查 |
| AC-BE-03 | “靠近打开双门，离开后关闭”，或“跟随这个正在移动的物体” | 01:L105 · 08:L58 | `LC/LCBehavior.cpp` · `kernel/tests/ue-behavior.test.mjs` | 待逐段核查 |
| AC-BE-04 | 暂停、恢复、替换、移除脚本，关闭 MIMI 和重启游戏 | 01:L106 · 08:L59 | `LC/LCBehavior.cpp` · `bridge/check_lifecycle_input.py` · `bridge/check_behaviors.py` | 待逐段核查 |
| AC-BE-05 | 提交无效关节或死循环，再换为合法脚本 | 01:L107 · 08:L60 | `kernel/tests/ue-behavior.test.mjs` · `tests/test_motion_observation.py` | 待逐段核查 |
| AC-FX-01 | 第一次进草原，再打开已有档 | 01:L113 · 08:L100 | `LC/LCSubsystem.cpp` · `bridge/check_unified_prairie.py` | 待逐段核查 |
| AC-FX-02 | “在这处低地引水”，查看漫入相邻低格、受高地阻挡，再消除或撤销水源 | 01:L114 · 08:L101 | `LC/LCPrairieField.cpp` · `LC/LCPrairieFieldTests.cpp` · `bridge/check_field_lifecycle.py` | 待逐段核查 |
| AC-FX-03 | “在喷泉旁的干草点火”，等火扩散，再引水或降雨 | 01:L115 · 08:L102 | `LC/LCPrairieField.cpp` · `LC/LCEnvironment.cpp` · `bridge/check_field_lifecycle.py` | 待逐段核查 |
| AC-FX-04 | “开始下雨、把风改成从东向西”，读取天气和同地火势 | 01:L116 · 08:L103 | `tools/lc/prairie.py` · `LC/LCEnvironment.cpp` · `LC/LCPrairieField.cpp` | 待逐段核查 |
| AC-FX-05 | 预览黄昏、夜景、雾、太阳角度或曝光，取消，再保存环境预设并撤销 | 01:L117 · 08:L104 | `LC/LCEnvironmentTx.cpp` · `tests/test_environment.py` · `tests/test_environment_live.py` | 待逐段核查 |
| AC-FX-06 | 走进浅水或请现有小马走进浅水，比较入水前后以及“碰水即停”的条件 | 01:L118 · 08:L105 | `bridge/check_water_zone.py` · `bridge/check_horse_shallow_water.py` · `LC/LCPrairieFieldTests.cpp` | 待逐段核查 |
| AC-DY-01 | “造一池平静的水”，再造受扰动的两端固定弹性带 | 01:L124 · 08:L106 | `LC/LCDynamicSurface.cpp` · `bridge/check_dynamic_pool.py` | 待逐段核查 |
| AC-DY-02 | 从封闭泳池台阶慢走、跳入及走出，比较干地、浅、深同输入 | 01:L125 · 08:L107 | `LC/LCDynamicSurfaceTests.cpp` · `bridge/check_material_play.py` | 待逐段核查 |
| AC-DY-03 | “造一只可挤进去的史莱姆”，从左右及上方接触，再软化 | 01:L126 · 08:L108 | `LC/LCMaterialModels.cpp` · `LC/LCMaterialPlayTests.cpp` | 待逐段核查 |
| AC-DY-04 | “盆中冒出蓝焰、火星和烟”，移动容器后“熄火但留原盆” | 01:L127 · 08:L109 | `LC/LCMaterialModels.cpp` · `bridge/check_material_play.py` | 待逐段核查 |
| AC-DY-05 | 向移动玩家连续放出独立光点，或三个光点绕行并召回其中一个 | 01:L128 · 08:L110 | `LC/LCTrajectoryEmitter.cpp` · `bridge/check_trajectory_play.py` | 待逐段核查 |
| AC-RL-01 | “现在把我送到喷泉边”，再尝试一处被墙堵住的落点 | 01:L134 · 08:L61 | `LC/LCPlayerControl.cpp` · `LC/LCPlayerControlTests.cpp` · `bridge/check_player_effects.py` | 待逐段核查 |
| AC-RL-02 | “让我跑快些、跳高些，并降低重力”，再要求复位 | 01:L135 · 08:L62 | `LC/LCMovement.cpp` · `tests/test_player_tool.py` · `bridge/check_player_effects.py` | 见上表 |
| AC-RL-03 | 建一扇走进去传送的门；移动目的地、阻挡、删目标，再让两门相对 | 01:L136 · 08:L63 | `LC/LCRules.cpp` · `LC/LCPortalRuleTests.cpp` · `bridge/check_portal_rule.py` | 待逐段核查 |
| AC-RL-04 | 造重叠加速区、低重力区、高跳区，进出和在洼地同时试 | 01:L137 · 08:L64 | `LC/LCMovement.cpp` · `LC/LCMovementZoneTests.cpp` · `bridge/check_movement_zones.py` | 见上表 |
| AC-CA-01 | Windows 从“启动战斗竞技场”打开，步行离开出生点，再次打开或显式重建 | 01:L143 · 08:L129 | `bridge/play-arena-win.ps1` · `bridge/play-win.ps1` · `tools/arenas/combat_arena.py` · `tests/test_combat_arena.py` | 待逐段核查 |
| AC-CA-02 | 从出生点走上西部跑道，进机体拼装区并穿过龙门架下方 | 01:L144 · 08:L130 | `tools/arenas/combat_arena.py` · `tests/test_combat_arena.py` | 见上表 |
| AC-CA-03 | 在中场掩体绕行、推四只箱与四块装甲，再走进占区平台 | 01:L145 · 08:L131 | `tools/arenas/combat_arena.py` · `tests/test_combat_arena.py` | 见上表 |
| AC-CA-04 | 从两端上北桥，通过南部峡沟和跳坡，比较步行与机体 | 01:L146 · 08:L132 | `tools/arenas/combat_arena.py` · `tests/test_combat_arena.py` | 待逐段核查 |
| AC-CA-05 | 进入东部靶场，绕到要塞、塔和场地边缘 | 01:L147 · 08:L133 | `tools/arenas/combat_arena.py` · `tests/test_combat_arena.py` | 待逐段核查 |
| AC-CA-06 | 观察轻/中/重三台不同路径巡逻靶车、各方向炮塔和旋转雷达 | 01:L148 · 08:L134 | `tools/arenas/combat_arena.py` · `tests/test_combat_arena.py` | 待逐段核查 |
| AC-RC-01 | 使用 34 种预制模块或扩展目录中的新模块出蓝图 | 01:L154 · 08:L135 | `tools/robocraft/registry.py` · `tools/robocraft/builtin_prefabs.py` · `tests/test_robocraft_m1.py`。另有待定位 `plugins/` | 待逐段核查 |
| AC-RC-02 | 写整数格点的核心、装甲、运动件与材质，使用旋转、镜像、区块填充和空心壳 | 01:L155 · 08:L136 | `tools/robocraft/blueprint.py` · `tools/robocraft/geometry.py` · `tests/test_robocraft_m1.py` | 见上表 |
| AC-RC-03 | 把同一蓝图编成展示/可驾载荷，用可视机体与桥、墙交互 | 01:L156 · 08:L137 | `tools/robocraft/geometry.py` · `tools/robocraft/blueprint.py` · `LC/LCCraftPawn.cpp` · `tests/test_robocraft_m1.py` | 待逐段核查 |
| AC-RC-04 | Windows 启动竞技场看自动上架；开发可选择 `robocraft.showcase --live` 或 `--static` | 01:L157 · 08:L138 | `tools/robocraft/showcase.py` · `tools/robocraft/presets.py` · `bridge/play-win.ps1` · `LC/LCCraftService.cpp` | 见上表 |
| AC-RC-05 | 走近按 E 登乘，鼠标转向/滚轮缩放，按 Tab 切模式、F 扶正，再按 E 下车 | 01:L158 · 08:L139 | `LC/LCCraftService.cpp` · `LC/LCCraftPawn.cpp` · `tools/robocraft/showcase.py` | 待逐段核查 |
| AC-RC-06 | 按车各自 HUD 使用油门、转向、刹车、升降或跳跃；作者修改同型号部件并局部覆盖 | 01:L159 · 08:L140 | `tools/robocraft/registry.py` · `tools/robocraft/blueprint.py` · `LC/LCCraftPawn.cpp` · `LC/LCCraftDrive.cpp` · `tests/test_robocraft_m1.py` | 待逐段核查 |
| AC-RC-07 | 分别驾驶轮式、履带、双足驶过平地、斜坡、沟面或跳坡 | 01:L160 · 08:L141 | `LC/LCCraftDrive.cpp` · `tests/test_robocraft_m1.py` | 待逐段核查 |
| AC-RC-08 | 飞四旋翼和固定翼，测试升降、前进、转向、静态悬停与接近地面 | 01:L161 · 08:L142 | `LC/LCCraftDrive.cpp` · `tools/robocraft/plugins/move_ext.py` | 待逐段核查 |
| AC-RC-09 | 近看车轮、履带齿、双足和飞行活动零件与机身的相对运动 | 01:L162 · 08:L143 | `LC/LCCraftDrive.cpp` · `LC/LCCraftPawn.cpp` · `tests/test_robocraft_m1.py` | 待逐段核查 |
| AC-RC-10 | 检查同一蓝图的重心、用量、载荷与武器布置，故意通过接地不当或重叠方式搭建 | 01:L163 · 08:L144 | `tools/robocraft/validator.py` · `tools/robocraft/blueprint.py` · `tests/test_robocraft_m1.py` | 待逐段核查 |
| AC-RC-11 | 受控测试层向机体构件施加命中、冲量和结构伤害，切断与核心的连接 | 01:L164 · 08:L145 | `tools/robocraft/damage.py` · `tools/robocraft/geometry.py` · `tests/test_robocraft_m1.py` · `LC/LCCraftDrive.cpp` · `LC/LCCraftPawn.cpp` | 见上表 |
| AC-RC-12 | 受控测试层用连发、轨道穿透、等离子范围、近炸、碰撞/特斯拉接触、护盾与修复 | 01:L165 · 08:L146 | `tools/robocraft/damage.py` · `tools/robocraft/plugins/weapon_ext.py` · `tools/robocraft/registry.py` · `tests/test_robocraft_m1.py` · `LC/LCCraftPawn.cpp` · `LC/LCCraftDrive.cpp` | 见上表 |
| AC-WB-01 | 在关卡下拉选“无边草原”，观察开阔地或拖动镜头 | 01:L173 · 08:L111 | `kernel/src/scenarios/index.mjs` · `kernel/src/scenarios/prairie.mjs` | 待逐段核查 |
| AC-WB-02 | 选“赤壁·东风火攻”，分别开战、斩铁索、求暴雨、横江拦木和助燃 | 01:L174 · 08:L112 | `kernel/src/scenarios/red-cliff.mjs` · `kernel/tests/kernel-gates.test.mjs` · `kernel/tests/batch3-script.test.mjs` | 见上表 |
| AC-WB-03 | 选“洪水实验室”，点击挖渠、东端开口、加高堤或涨水并观察 | 01:L175 · 08:L113 | `kernel/src/scenarios/flood-lab.mjs` · `kernel/tests/flood-grid-scope.test.mjs` | 待逐段核查 |
| AC-WB-04 | 选“洪水冲镇”点击开始；另在筹备时选择筑堤、分洪、搬/抬高钟楼 | 01:L176 · 08:L114 | `kernel/src/scenarios/flood-town.mjs` · `kernel/tests/flood-town.test.mjs` | 见上表 |
| AC-WB-05 | 下拉切图、拖动画布、滚轮缩放、点“俯瞰全城”，展开或折叠对话，调整拖动速度 | 01:L177 · 08:L115 | `kernel/web/index.html` · `kernel/web/app.js` · `kernel/web/stage.js` | 待逐段核查 |
| AC-WB-06 | 选择一个预设，点“撤销”或快捷键，再点“重开” | 01:L178 · 08:L116 | `kernel/src/server.mjs` · `kernel/web/app.js` · `kernel/src/trace/flood-playtest.mjs` | 待逐段核查 |
| AC-WB-07 | 打开“资产库与部件”，搜资产、放置/定位、改色/上移、拆出再装回、保存和恢复 | 01:L179 · 08:L81 | `kernel/web/library-editor.js` · `kernel/src/assets/editor.mjs` · `kernel/src/assets/world-save.mjs` · `kernel/tests/library-assets.test.mjs` | 待逐段核查 |
| AC-WB-08 | 点“录制”，数秒后再点停止；从工具导出当前行动日志供对照 | 01:L180 · 08:L153 | `kernel/web/app.js` · `kernel/web/record.html` · `kernel/src/kernel/actionlog.mjs` · `kernel/src/server.mjs` | 待逐段核查 |
| AC-WB-09 | 在网页输入文本并发送，观察未连接提示；另在历史 handler 测试中发“转风”“改颜色” | 01:L181 · 08:L94 | `kernel/web/app.js` · `kernel/src/server.mjs` · `kernel/src/mimi-inbox.mjs` · `kernel/tests/say.test.mjs` | 待逐段核查 |
| AC-WB-10 | 历史受控世界工具创建/改名/改色/移除物体，再定义程序化配方和新材质 | 01:L182 · 08:L117 | `kernel/src/world-contract.mjs` · `kernel/src/recipes/（目录）` · `kernel/tests/define-material.test.mjs` | 待逐段核查 |
| AC-WB-11 | 绑定/拆掉锚接或绳索、把房焊上船、绞短绳，给可动造物设追随或索敌 | 01:L183 · 08:L118 | `kernel/src/kernel/links.mjs` · `kernel/src/kernel/nav.mjs` · `kernel/tests/phase0.test.mjs` · `kernel/tests/batch3-primitives.test.mjs` | 待逐段核查 |
| AC-WB-12 | 让范围场推动、牵引物体或使结构震损 | 01:L184 · 08:L119 | `kernel/src/kernel/forces.mjs` · `kernel/src/kernel/effects.mjs` · `kernel/src/kernel/structure.mjs` · `kernel/tests/batch4-structure.test.mjs` · `kernel/tests/effect-source.test.mjs` | 待逐段核查 |
| AC-WB-13 | 冻结江面、升温融化、把局部介质换成水/酒/油/干地，或让水漫出浅滩 | 01:L185 · 08:L120 | `kernel/src/world-contract.mjs` · `kernel/src/kernel/medium.mjs` · `kernel/src/kernel/fire.mjs` · `kernel/src/kernel/terrain.mjs` · `kernel/tests/materials.test.mjs` · `kernel/tests/batch3-heat.test.mjs` | 待逐段核查 |
| AC-WB-14 | 让发射器持续投射、成群投射，或让区域出现降雨降雪和雷电 | 01:L186 · 08:L121 | `kernel/src/kernel/barrage.mjs` · `kernel/src/kernel/swarm.mjs` · `kernel/src/kernel/rain.mjs` · `kernel/tests/volley-launcher.test.mjs` · `kernel/tests/barrage.test.mjs` | 待逐段核查 |
| AC-WB-15 | 制作只影响画面的粒子流、发光、光环和震动，或绑定可观测实体脚本 | 01:L187 · 08:L122 | `kernel/src/world-contract.mjs` · `kernel/src/agent/behavior.mjs` · `kernel/src/kernel/effects.mjs` · `kernel/tests/batch4-fx.test.mjs` | 待逐段核查 |
| AC-WB-16 | 提交可能影响全局因果的旧世界语句，对照无操作分支，撤销并重放 | 01:L188 · 08:L123 | `kernel/src/world-tools.mjs` · `kernel/src/agent/receipt.mjs` · `kernel/tests/feedback.test.mjs` · `kernel/tests/flood-agent.test.mjs` · `kernel/tests/flood-mimi-history.test.mjs` | 见上表 |
