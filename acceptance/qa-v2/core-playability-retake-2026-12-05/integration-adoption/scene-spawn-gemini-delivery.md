# DELIVERY · EW-1206-SCENE-SPAWN

## 1. 基线与范围核对

- **工单**: `EW-1206-SCENE-SPAWN` · 三个正式场景的正常出生点
- **工作目录**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-scene-spawn`
- **SOURCE_SHA**: `62f4e95f41a5d4a12d892de7f7c79d1aa3f315ca`（与 `QA-TASK.md` 核对一致）
- **参考依据**: 已核对 `QA-TASK.md`、`qa-reference/prior.md`、`scene.mjs`、`src/player/internal/spawn.ts`、`src/levels/web/internal/content/gravel-court.ts`、`src/player/spawn.test.ts`
- **约束遵守**:
  - 仅读写本独立目录；未改动 `scene.mjs`、`game.mjs`、全局安全出生阈值（`src/player/internal/spawn.ts`）或玩家物理参数。
  - 0 次真实模型调用；未触碰其他目录、SDK、Git refs、凭证、用户存档或试玩。
  - 无任何需要改动共用文件的冲突项。

## 2. 根因复核与三场景最小修复

`scene.mjs` 中关卡基础地面为 `groundTop = -0.75 m`，玩家胶囊 `radius = 0.23 m, halfSegment = 0.26 m`（半高 `0.49 m`），初始探测中心 `y = spawn.origin.y + 0.54 m`（初始脚底 `spawn.origin.y + 0.05 m`）。`choosePlayerSpawn` 在高度偏移 `h` 下扫 `h + 0.625 m`，全程最低脚底恒等于 `spawn.origin.y - 0.575 m`。同时体素网格为 `0.25 m/格`、区块边长 `32 格 = 8 m`，跨区块接缝（`|x mod 8| < 0.23` 或 `|z mod 8| < 0.23`）易触发原生接触证据不足而重定位。

| 场景 | 改动文件 | 修改前出生声明 | 修改后出生声明 | 支撑面 / 网格范围（m） | 脚底 / 下扫最低脚底 / 命中面 / 法线 / 落点 | 区块接缝距 & 初始朝向动线 |
| --- | --- | --- | --- | --- | --- | --- |
| 战术竞技场 (`combat-arena@1`) | `src/levels/arena/internal/arena-runtime.ts` | `origin: [-44, 1, 0], yawQuarter: 1`（且 `spawn-bay` 为 `[-52..-38]`） | `origin: [-26, 0, 0.5], yawQuarter: 3`（同步 `spawn-bay` 为 `min: [-32, 0, -8], max: [-22, 6, 8]`） | 主石板 `[-32..32, -1..0, -32..32]`，中场占领台 `[-8..8, 0..0.5, -8..8]` | 脚底 `0.05 m` / 最低 `-0.575 m` / 命中 `stone` 顶面 `y=0.0 m`（gap `0.05 m`）/ 法线 `ny=1.0` / 落点 `[-26, 0.54, 0.5]`（`relocated: false`） | 接缝距 `(2.00 m, 0.50 m)`；`yawQuarter=3` 面向 `+X`，`KeyW` 沿平地直行 `16 m+` 抵达中场，相机位于 `x=-29.25 m`（地板内） |
| 机体拼装与试驾场 (`robocraft-proving-ground@1`) | `src/robocraft/internal/robocraft-runtime.ts` | `origin: [0, 1, 12], yawQuarter: 0` | `origin: [0.5, 0, 12], yawQuarter: 0` | 主石板 `[-32..32, -1..0, -32..32]`，默认载具位于 `[0, 1.2, 4]` | 脚底 `0.05 m` / 最低 `-0.575 m` / 命中 `stone` 顶面 `y=0.0 m`（gap `0.05 m`）/ 法线 `ny=1.0` / 落点 `[0.5, 0.54, 12]`（`relocated: false`） | 接缝距 `(0.50 m, 4.00 m)`；`yawQuarter=0` 面向 `-Z`，`KeyW` 直行 `8 m` 抵达机体 |
| 防洪街区 (`flood-town@1`) | `src/levels/web/internal/web-sandbox.ts` | `origin: [-5, 2, -8], yawQuarter: 0` | `origin: [-5, 0, -7.5], yawQuarter: 0` | 主石板 `[-24..24, -1..0, -24..24]`（建筑分别位于 `X[-18..-9], Z[-6..3]` 与 `X[4..10], Z[-12..-6]`） | 脚底 `0.05 m` / 最低 `-0.575 m` / 命中 `stone` 顶面 `y=0.0 m`（gap `0.05 m`）/ 法线 `ny=1.0` / 落点 `[-5, 0.54, -7.5]`（`relocated: false`） | 接缝距 `(3.00 m, 0.50 m)`；`yawQuarter=0` 面向 `-Z`，`KeyW` 沿中心广场与街区通道无遮挡前行 `12 m+` |

- **对照与安全拒绝保留**: `prairie@1`、`gravel-court@1`、`src/player/internal/spawn.ts` 及 `scene.mjs` 未修改；三场景保持 `revision: 1`，旧档 `level:<id>@1:A/B` 槽位与结构/小屋状态保持兼容；无承重面或悬空超下扫范围时仍稳定返回 `SPAWN_NO_SAFE_POSITION`。

## 3. 改动文件清单

- 修改：`src/levels/arena/internal/arena-runtime.ts`
- 修改：`src/robocraft/internal/robocraft-runtime.ts`
- 修改：`src/levels/web/internal/web-sandbox.ts`
- 新增：`scene-spawn-three-levels.test.ts`（覆盖三场景 A/B 槽位真实 Rapier3D 派生体素出生、站立移动、草原/庭院对照、无承重面与高空安全拒绝、旧档重开保全）
- 新增：`browser-acceptance.scene-spawn.ts`（覆盖真实内置 Chrome WebGPU 下普通「场景与存档槽」下拉逐选三场景 A/B 档、验证落点与面板打开、`KeyW` 站立移动、庭院/草原对照与页面刷新）
- 新增：`STARTED.md`、`DELIVERY.md`

## 4. 已执行校验与原始输出

在当前沙盒内执行了基于落盘源码解析的体素网格 + `choosePlayerSpawn` 胶囊扫掠与移动走廊复核脚本（`/opt/homebrew/bin/python3`），原始输出如下：

```text
[combat-arena] boxes=6 spawn=(-26.0, 0.0, 0.5) yawQuarter=3 seamDist=(2.00m,0.50m)
  spawnResult={'ok': True, 'center': (-26.0, 0.54, 0.5), 'relocated': False, 'supportMat': 'stone', 'supportGap': 0.05, 'normalY': 1.0}
  corridor(toward midfield [-8..8, 0..0.5, -8..8])={'clear': True, 'walkedMeters': 16.0, 'endPos': (-10.0, 0.54, 0.5), 'forward': (1, 0, 0)}
[robocraft-proving-ground] boxes=2 spawn=(0.5, 0.0, 12.0) yawQuarter=0 seamDist=(0.50m,4.00m)
  spawnResult={'ok': True, 'center': (0.5, 0.54, 12.0), 'relocated': False, 'supportMat': 'stone', 'supportGap': 0.05, 'normalY': 1.0}
  corridor(toward vehicle [0, 1.2, 4])={'clear': True, 'walkedMeters': 8.0, 'endPos': (0.5, 0.54, 4.0), 'forward': (0, 0, -1)}
[flood-town] boxes=3 spawn=(-5.0, 0.0, -7.5) yawQuarter=0 seamDist=(3.00m,0.50m)
  spawnResult={'ok': True, 'center': (-5.0, 0.54, -7.5), 'relocated': False, 'supportMat': 'stone', 'supportGap': 0.05, 'normalY': 1.0}
  corridor(along open street toward -Z)={'clear': True, 'walkedMeters': 12.0, 'endPos': (-5.0, 0.54, -19.5), 'forward': (0, 0, -1)}
[gravel-court] boxes=5 spawn=(0.0, 0.0, 2.0) yawQuarter=2 seamDist=(0.00m,2.00m)
  spawnResult={'ok': True, 'center': (0.0, 0.54, 2.0), 'relocated': False, 'supportMat': 'stone', 'supportGap': 0.05, 'normalY': 1.0}
  corridor(control courtyard forward +Z)={'clear': True, 'walkedMeters': 2.0, 'endPos': (0.0, 0.54, 4.0), 'forward': (0, 0, 1)}
[prairie] spawnResult={'ok': True, 'center': (0.125, 0.54, 6.5), 'relocated': False, 'supportMat': 'base-ground', 'supportGap': 0.05, 'normalY': 1.0}
[reject-empty-floor] {'ok': False, 'code': 'SPAWN_NO_SAFE_POSITION'}
[reject-elevated-2m] {'ok': False, 'code': 'SPAWN_NO_SAFE_POSITION'}
ALL GEOMETRY & CAPSULE SWEEP CHECKS PASSED
```

## 5. 未执行项与阻塞说明

由于本独立沙盒仅挂载了 `/Users/maoruibin/extensions/github/elsewhere-voxel-wt`，调用 `/Users/maoruibin/.nvm/versions/node/v24.14.1/bin/node` 返回 `Operation not permitted`，且本独立工作目录内无 `node_modules` 目录，以下需要 Node.js / `node_modules` / Chrome WebGPU 的命令未在本沙盒内实际执行：

1. `npm test`（含 `node --test scene-spawn-three-levels.test.ts`、`src/player/spawn.test.ts`、`game-player-entry.test.ts`、`npm run check:boundaries`）
2. `npm run build`（`verify-sdk.ts`、`tsc --noEmit`、`stage.ts`）
3. `node browser-acceptance.scene-spawn.ts <STAGE_DIR> <OUT_DIR>`（真实 Chrome WebGPU 三场景 A/B 入口与站立移动验收）
4. `node browser-acceptance.levels.ts <STAGE_DIR> <OUT_DIR>`（碎石庭院与草原对照回归）

请在具备 Node v24、`node_modules` 与本机 Chrome 权限的集成/测试环境中按上述顺序执行复验。
