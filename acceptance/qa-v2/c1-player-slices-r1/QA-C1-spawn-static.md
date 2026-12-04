# V16 三个关卡入口拒绝的静态归因

只读核对固定提交 `d85256827169d3d94e91296aeed10276f79b841f` 的 Git 对象。没有再启动浏览器、运行原版或改动产品。本报告只解释三个关卡的出生点拒绝。录像行动 JSONL 缺失是另一条问题。

## 已确认的调用链和几何条件

普通切换从关卡定义准备新档，保存 `LevelDef.spawn` 原值和格点地形，再挂载新场景、装配静态区块并检查出生点。静态层包含 `levelBase.ops`，结构准备等待原生碰撞实体就绪。出生点检查位于新画布发布和关卡专属玩法装配之前。检查抛错会显示错误并恢复旧选项，符合这三份普通入口截图。 [关卡存档准备](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/game-level-host.ts:51) · [存储锚点与格点](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/src/world/internal/stored-structures.ts:82) · [静态层合并](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/src/kernel/stored-structure-data.ts:280) · [原生碰撞确认](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/game-structure-host.ts:118) · [场景装配与发布](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/game.mjs:1391) · [失败回退](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/game.mjs:1453)

已确认的共同逻辑缺口是**下探的绝对下界始终固定在关卡锚点 Y 减 0.575 m**。玩家胶囊半高 0.49 m，宿主把锚点 Y 加 0.54 m 转为搜索中心。对每个向上的候选偏移 `h`，探针从 `anchorY + 0.54 + h` 向下扫 `h + 0.625`。胶囊底面因此最低到达 `anchorY + 0.54 + h − (h + 0.625) − 0.49 = anchorY − 0.575`。水平候选间隔 0.5 m，搜索半径 4 m。增加向上候选高度不会增加下探深度。找不到安全候选即返回 `SPAWN_NO_SAFE_POSITION`，宿主把它映射成三次实测共同显示的「找不到可站立的出生点。」。 [胶囊尺寸](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/scene.mjs:26) · [锚点转换和报错](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/scene.mjs:827) · [确定性搜索](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/src/player/internal/spawn.ts:46)

| 初次进入的 A 档 | 锚点与探针脚底下界 | 关卡声明的支撑面 |
| --- | --- | --- |
| RC-04 机体试驾场 | `(0,1,12)`，下界 **+0.425 m** | 石地顶面为 Y=0，覆盖锚点。旁边金属抬高区的 Z 在 −10 到 −4 m，远离锚点 ±4 m 搜索。 [关卡定义](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/src/robocraft/internal/robocraft-runtime.ts:63) |
| WB-08 防洪街区 | `(−5,2,−8)`，下界 **+1.425 m** | 石地顶面为 Y=0。最近的抬高灰泥盒边角在 X/Z=(−9,−6)，水平距 4.472 m，超出 4 m 搜索与 0.23 m 胶囊半径之和。砖体更远。 [关卡定义](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/src/levels/web/internal/web-sandbox.ts:71) |
| CA-01 战术竞技场 | `(−44,1,0)`，下界 **+0.425 m** | 主石地 X 从 −32 到 +32 m，锚点搜索的 X 上界为 −40 m；计入胶囊也碰不到。锚点在声明的西部出生区内，却在主石地外，公开定义附近可见的下一层通用物理底板为 Y=−0.75。 [关卡定义](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/src/levels/arena/internal/arena-runtime.ts:11) · [带关卡的通用底板](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/scene.mjs:326) |

格点盒按契约以 0.25 m 半开边界转换。按这三个新档声明的静态碰撞体，计算已能解释普通入口全部拒绝。历史浏览器证据只记录了统一错误，具体 Rapier 命中、截断或缺少目标接触证据的计数仍无实测。关卡 `Pose.spawn` 契约仅写米制世界原点，给搜索器的 `PlayerSpawnRequest.originMeters` 明写胶囊中心。关卡作者原本将每个 Y 当作脚底、地面标高还是期望初始中心仍未知。 [关卡契约](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/src/contracts/services/levels.ts:20) · [出生探针契约](/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/src/contracts/services/player-spawn.ts:4)

## 后续工作单验收要求

1. 固定关卡锚点 Y 的含义，并保留旧存档/重放的语义。临时诊断应留下提交前锚点、胶囊参数、可触达下界、原生支撑碰撞体身份/顶面/法线、最后选择的中心和朝向。确认三档都有实际承重且角色不穿地。
2. Arena 单独证明出生区预期承重和通向西部路线的可走平面。把角色安置在 −0.75 m 的通用底板能改变入场结果，却无法单独证明西部出生区布局。
3. 新档从普通草原菜单分别进三个 A 档，走几步/短跳、回草原、重进同档，并对比关卡 ID、存档身份、出生接触、姿态和草原无串档。保留占据锚点以及确无支撑的反例，证实仍会确定性选用可用安全备选或保留原场景并解释失败。Arena/RC/WB 后续玩法各自另验。

[本轮原始入口报告](/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/qa-c1-player-slices.vfO9hV/QA-C1-non-model-slices.md)
