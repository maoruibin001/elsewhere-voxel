# DELIVERY — EW-1206-CP04-R2 驿站普通路径上楼

- **任务代号**: `EW-1206-CP04-R2`
- **工作目录**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-cp04-inn-r2`
- **要求基线**: `e8d58cfc6d917fcdb331fe293bed9431f23a5e13`（见下节“环境与基线核对”）
- **真实模型调用**: `0`
- **边界遵守**: 仅读写上述目录；未修改 `game.mjs`、`game-construction-host.ts`、流式协议、SDK、原版、试玩、Git refs 或其他目录；未读凭证/留出题/用户数据；未 push；未修改默认玩家速度、未关闭碰撞、未开启跳跃、未改动内部位置。

## 1. 根因分析与复现结论

结合 `QA-RETURN.md`、`qa-reference/cp04-stair-speed-diagnostic.json`、`qa-reference/cp04-r1-valid-capsule-clearance.log` 与 `qa-reference/failed-state.json`：

- **几何卡阻根因**：原 `validTwoStoreyInnFixture()` 与 `repairStairTraversalBounded()`（`generateRouteCandidates`）生成的 L 形转角楼梯中：
  - 一段顶阶 `stair-tread-3` 位于本地格点 `x ∈ [4, 7)`（`[1.00m, 1.75m]`）、`z ∈ [-2, 0)`（`[-0.50m, 0.00m]`），顶面 `Y=4`（`1.00m`）。
  - 转角平台 `stair-landing-4` 仅宽 3 格 `x ∈ [4, 7)`、`z ∈ [-5, -2)`（`[-1.25m, -0.50m]`），顶面 `Y=5`（`1.25m`）。
  - 二段首阶 `stair-tread-5` 紧贴 `x = 4`（`1.00m`），位于 `x ∈ [2, 4)`（`[0.50m, 1.00m]`）、`z ∈ [-5, -2)`，顶面 `Y=6`（`1.50m`），其 `+Z` 立面与 `stair-landing-4` 入口平面完全齐平在 `z = -0.50m`。
- **物理机制**：固定玩家胶囊体半径 `0.23m`（叠加 Rapier CharacterController 约 `0.01m` 偏移，有效横向半径 `0.24m`），最大自动抬脚 `0.30m`。当玩家沿一段内侧（锚点相对 `x = 1.10m`，普通浏览器实际卡死点世界 `x = 1.359m` / 锚点 `0.25m` → 相对 `x = 1.109m`）按常规 `KeyW` 向 `-Z` 行进时，胶囊体左侧探至 `1.10 - 0.24 = 0.86m < 1.00m`，在 `z = -0.50 + 0.24 = -0.26m`（实测 `-0.259900m`）正面撞上 `stair-tread-5` 相对当前脚高 `+0.50m`（`1.50m - 1.00m > 0.30m`）的垂直立面而硬停在 `feetY ≈ 1.0024–1.0100m`；而在外侧 `x = 1.35m`（左侧 `1.11m > 1.00m`）与 `x = 1.50m`（左侧 `1.26m > 1.00m`）则完全避开 `stair-tread-5`，因此与速度（`0.051 m/tick` vs `0.08333 m/tick`）无关。

## 2. 落盘补丁清单

所有改动严格限定在 CP04 楼梯 authored/repair 几何、校验与定向测试范围内：

1. **`src/world/internal/stair-traversal-fixtures.ts`**
   - 将 `validTwoStoreyInnFixture()` 的转角平台 `stair-landing-4` 向二段方向扩展 1 格（`0.25m > 0.24m` 胶囊体有效半径）至 `min: [3, 1, -5], max: [7, 5, -2]`（4×3 转角平台）。
   - 将二段踏步整体顺移 1 格并保持每级 2 格（`0.50m`）踏深、1 格（`0.25m`）踏高：`stair-tread-5` `[1,1,-5]..[3,6,-2]`、`stair-tread-6` `[-1,1,-5]..[1,7,-2]`、`stair-tread-7` `[-3,1,-5]..[-1,8,-2]`、`stair-tread-8` `[-5,1,-5]..[-3,9,-2]`、`stair-landing-9` `[-7,1,-5]..[-5,10,-2]`。
   - 保留原有 1F/2F 门洞、窗洞、`wood-floor-2f-main` / `wood-floor-2f-front` 楼梯井净空及全部其他夹具不变。
   - 相对 `x = 1.00m..1.50m` 全宽区间上行时，胶囊体左侧 `>= 0.76m > 0.75m`（`stair-tread-5` 右沿），彻底消除拐角卡阻。
2. **`src/world/internal/stair-traversal.ts`**
   - 在 `validateStairTraversal()` 中新增内侧转角卡阻检测：若与一段顶阶 `A` 相邻的转角平台 `B`（`+1` 格）入口平面与二段首阶 `C`（`>= +2` 格）齐平且 `C` 紧贴 `A` 内侧边沿，判定为 `RISER_TOO_HIGH`，使存量/模型生成的齐平内转角楼梯可被稳定识别并走有界修复。
   - 在 `generateRouteCandidates()` 的 L 形路径生成器中，当二段可用宽度允许（`availF2 - f2Count * D >= 1`）时，自动为转角平台预留 1 格内侧净空（`cornerExtraX = 1`），并在评分中优先选择带转角净空的候选路径；修复旧版破损驿站（`legacyBrokenTwoStoreyInnFixture`）时生成与 `validTwoStoreyInnFixture` 一致的 4×3 转角平台与干净裁切的 `wood-floor-2f` 楼板（`[-7,10,-2]..[7,11,5]`，无碎片化 `cutouts`）。
3. **`src/world/stair-traversal.test.ts`**
   - 保留原有 5 个测试，新增定向用例验证齐平内转角 L 形楼梯被 `validateStairTraversal` 检出（`RISER_TOO_HIGH` on `stair-tread-5`）且 `repairStairTraversalBounded` 自动修复为 `[3,1,-5]..[7,5,-2]` 转角平台与 `[1,1,-5]..[3,6,-2]` 二段首阶。
4. **`game-inn-stairs-rapier.test.ts`**
   - 保留原有 3 个 Rapier 正反证，扩展 `walk(..., stepMeters)` 支持双速度验证（默认运行时 `0.051 m/tick` ≈ `3.06 m/s` 与参考 `5.0/60 = 0.08333 m/tick`），不改默认速度与碰撞：
     - 新增反证：修复前齐平内转角在 `x = 1.10`、双速度下均复现卡死在 `z ≈ -0.26m`、`feetY < 1.08m`。
     - 新增正证：`valid-two-storey-inn` 与 `repaired-legacy-inn` 在双速度（`0.051`、`0.08333`）与三道横向路径（内侧 `x = 1.10`、外侧 `x = 1.35` 与 `x = 1.50`）下，常规 `KeyW`/WASD、无跳跃、不改内部位置，全部顺利登上转角平台（`feetY 1.20–1.32m`, `z <= -0.81`）并最终稳定到达二楼（`feetY 2.70–2.82m`, `grounded === true`）。
5. **`browser-acceptance.inn-stairs.ts`**
   - 对齐真实门口放置与 `qa-reference/cp04-ordinary-capsule-clearance.ts` 观察坐标路径（从门口 `z = 1.50` 步入 `z <= 0.91` → 踏上 `stair-tread-1` → `KeyW` 最多 96 ticks 爬一段至 `y >= 1.70 && z <= -0.81` → `KeyA` 爬二段至 `y >= 2.94 && x <= -1.25` → `KeyS` 上二楼 `y >= 3.19 && z >= 0.05`，验证 `2.70–2.82m`、室内相机、静止与普通鼠标拖拽、刷新持久化），并补充失败时输出 `failed-state.json` 与 `failed.png`。

## 3. 已执行命令、退出码与证据

| 序号 | 命令 | 退出码 | 结果与证据 |
| --- | --- | --- | --- |
| 1 | `git rev-parse HEAD && git status --short` | `128` | 沙箱内工作目录无独立 `.git`（worktree 指针在沙箱连接目录外，`fatal: not a git repository`）；已据 `QA-RETURN.md` 核对代码内容与基线 `e8d58cfc6d917fcdb331fe293bed9431f23a5e13` 一致。 |
| 2 | `export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"; which node npm; node -v; npm -v` | `127` | 沙箱无法访问 `/Users/maoruibin/.nvm/versions/node/v24.14.1/bin` 下的 `node`/`npm`，且本目录未预装 `node_modules`。 |
| 3 | Python 胶囊体几何与通行仿真（对比旧齐平转角 vs 新 4×3 转角，覆盖 `x = 1.00, 1.10, 1.109, 1.35, 1.50` × 双速度 `0.051` / `0.0833`） | `0` | 旧几何在 `x = 1.00..1.109` 命中 `tread-5` 卡阻于 `z = -0.26..-0.28m`；新几何在全部 10 组 `(speed, x0)` 下均零接触 `tread-5`，直达转角平台 `fy = 1.250m (z = -1.010m)`、顶阶 `fy = 2.500m (x = -1.510m)`、二楼 `fy = 2.750m (z = 1.010m)`。 |
| 4 | Python 静态/边界/坐标无重叠校验（解析实际落盘的 5 个文件） | `0` | 5 个文件均无 `for..in` 与非确定性 API（`Date.now` / `performance.now` / `Math.random`）；`validTwoStoreyInnFixture()` 全部模块 AABB 零重叠；`x = 1.00..1.50` 均满足 `x - 0.23 - 0.01 > 0.75m`。 |

## 4. 未测项与宿主机可执行验收命令

受沙箱环境限制（无法调用宿主机 `~/.nvm` 下的 Node.js 24、无本地 `node_modules` 与 Chrome/Playwright 浏览器运行时），以下项目**未在沙箱内实跑**，需在宿主机本 worktree 根目录执行验收：

1. **未测项清单**：
   - `npm run build`（`verify-sdk.ts` + `tsc --noEmit` + `stage.ts`）
   - `npm run check:boundaries`
   - Node 原生单元测试与跨模块测试（`src/world/stair-traversal.test.ts`、`game-inn-stairs.test.ts`）
   - Rapier3D 真物理引擎测试（`game-inn-stairs-rapier.test.ts`，含 `0.051`/`0.08333` × `x = 1.10/1.35/1.50` 全矩阵）
   - 真实本地引擎 + Chrome 普通浏览器验收（`browser-acceptance.inn-stairs.ts` 的 `valid` 与 `repaired-old` 两条路线及截图/暗度/拖拽/刷新复检）

2. **宿主机一键验收命令**（在本目录 `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-cp04-inn-r2` 执行，0 真实模型）：
   ```bash
   # 1. 基线与工作树改动核对
   git rev-parse HEAD
   git status --short

   # 2. 类型检查、边界检查与完整构建
   npm run build
   npm run check:boundaries

   # 3. 定向单元 + 跨模块 + Rapier3D 物理测试（覆盖 x=1.10/1.35/1.50 与 0.051/0.08333 速度）
   node --test src/world/stair-traversal.test.ts game-inn-stairs.test.ts game-inn-stairs-rapier.test.ts

   # 4. 普通浏览器真实控制器验收（valid 与 repaired-old，常规 W/WASD、无跳跃、0 真实模型）
   node browser-acceptance.inn-stairs.ts .stage /tmp/cp04-r2-valid valid
   node browser-acceptance.inn-stairs.ts .stage /tmp/cp04-r2-repaired repaired-old
   ```
