# 场景入口复验 · 5cc5450

固定候选 `5cc54507459f7e1822440171741a62612661829b`。暂存清单 SHA-256 `58a615a9d9f675b8d275a9e00732c9d07269a72ff607bb0c40d4f553a0b46783`，清单 `trackedClean: true`、引擎 `aca315b7e93a50ce3266c2432e82171bde1073e0`。隐藏内置浏览器访问 61821 的独立新档，从草原普通「场景设置 → 场景与存档槽」逐项选择。不改档、不切模型，调用数为 0。操作与截图记在本轮工具记录，临时标签和服务已关闭。

| 对应项 | 操作 | 实测 | 判定 |
| --- | --- | --- | --- |
| CA-01 | 战术竞技场 · A 档 | 下拉先显示该档且不可操作，随后标题和下拉恢复草原，可见「找不到可站立的出生点。」 | 入口失败 |
| WB-08 | 防洪街区 · A 档 | 同样退回草原并显示相同提示。指定场景的录制流程无法开始。 | 入口失败 |
| RC-04 | 机体拼装与试驾场 · A 档 | 同样退回草原并显示相同提示。预设和登舱未实测。 | 入口失败 |
| 对照 | 碎石庭院 · A 档 | 标题、下拉、脚下场景同时切换。可见「已进入碎石庭院 · A 档」。 | 入口通过 |
| BE-05 / PH-05 子路径 | 碎石庭院 · 机关与动态测试 → 应用默认脚本 → 注入越界 → 再应用默认脚本 | 进入机关专用档。默认脚本应用后行为 4→5 项。注入后为 4 项，明确显示 `player-custom-script: DIRECT_TELEPORT_FORBIDDEN_BY_PH05`；再次应用安全脚本恢复到 5 项、故障提示消失。其他行为与丝带波能可见，升降门按钮可点击，门位移未作独立断言。 | 故障隔离与安全恢复子路径通过 |

与 V16 的 3 个入口失败一致，当前新候选仍受阻。没有因普通草原或碎石庭院能进入而给上述三项签收。 [V16 的独立实测](../../c1-player-slices-r1/QA-C1-non-model-slices.md)

## 出生点根因定位

1. 场景切换创建新场景并应用地形后，调用 `restorePrairiePlayerSpawn`，再同步表面与发布。当前场景保持在草原符合该失败阶段。 [入口调用顺序](/Users/maoruibin/.codex/worktrees/elsewhere-core-build/elsewhere-voxel/game.mjs:1440)
2. 初始胶囊中心取 `spawn.origin.y + 0.54`，胶囊脚底比中心低 0.49 m。安全扫描从该点和更高采样处向下扫 `heightOffset + 0.625` m。扫掠的最低脚底全程等于 `spawn.origin.y - 0.575`，抬高扫描起点无助于触到更低的平地。 [胶囊尺寸](/Users/maoruibin/.codex/worktrees/elsewhere-core-build/elsewhere-voxel/scene.mjs:29) · [出生探针](/Users/maoruibin/.codex/worktrees/elsewhere-core-build/elsewhere-voxel/scene.mjs:827) · [下降范围](/Users/maoruibin/.codex/worktrees/elsewhere-core-build/elsewhere-voxel/src/player/internal/spawn.ts:52)
3. 竞技场和机体试驾的出生标高是 1 m，最低脚底 0.425 m。防洪街区出生标高 2 m，最低脚底 1.425 m。三个平地标高都是 0 m，且竞技场出生 X 是 -44 m，地板箱按 0.25 m 网格换算从 X=-32 m 起，4 m 横向搜索也覆盖不到这块地板。区域外基础地面为 -0.75 m。防洪街区旁的高物不属于正常出生地坪。庭院对照出生标高为 0 m。全部事实能解释三败一过的区别，尚无原生逐次扫掠命中日志。 [竞技场](/Users/maoruibin/.codex/worktrees/elsewhere-core-build/elsewhere-voxel/src/levels/arena/internal/arena-runtime.ts:32) · [试驾场](/Users/maoruibin/.codex/worktrees/elsewhere-core-build/elsewhere-voxel/src/robocraft/internal/robocraft-runtime.ts:71) · [防洪街区](/Users/maoruibin/.codex/worktrees/elsewhere-core-build/elsewhere-voxel/src/levels/web/internal/web-sandbox.ts:79) · [基础地面](/Users/maoruibin/.codex/worktrees/elsewhere-core-build/elsewhere-voxel/scene.mjs:328)

## 复修验收

- 保持独立工单，不与驿站的相机和灯光改动混合。先分别校验三个正式场景的出生坐标与承重面，记录物理试探的目标点、脚底高度、下扫范围、命中表面、法线和最终落点。修复后 A/B 新档均能从普通下拉进入且角色落在预期承重面。竞技场要能走向中场，试驾场要能走到机体，防洪街区要能打开原有玩法；已有老档和草原、庭院仍需复验。保留无任何安全支撑时的明确拒绝。
- 三个场景入口通过后才能继续 CA-01、WB-08 和 RC-04 完整行为。当前只通过了庭院对照及脚本故障隔离、恢复子路径。待可操作 Gemini Task 后派发，开发方式与候选门槛沿用现有约定。
