# EW-1206-LOOP-MOTION Delivery

- **Worktree**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-loop-motion`
- **SOURCE_SHA**: `fe8a6a164cf274fb4459ea496e0249e348fd9e8c`
- **真实游戏模型调用次数**: `0`（仅运行本地合成夹具与静态契约校验）

## 改动文件清单

| 文件 | 变更类型 | 说明 |
| --- | --- | --- |
| `game.mjs` | 修改 | 将 `changing`（防重复提交/面板互斥）与 `worldPausedForEdit`（世界与输入暂停）解耦；在模型规划与施工等待期间保持玩家移动与世界步进，仅在原子提交与关键写段启用互斥暂停；补齐发令锚点/火场落脚点快照、提交期活体碰撞复验及取消规划联动清理 |
| `loop-motion.test.mjs` | 新增 | 0 真模型合成夹具与静态契约单测，覆盖 650 ms 按住 `W` 移动、水面/火场/动态角色持续步进、防重复提交、发令锚点一致、提交期活体碰撞拒绝、取消规划与晚回包零写入 |
| `STARTED.md` | 新增 | 开工核对记录 |
| `DELIVERY.md` | 新增 | 本交付报告 |

## `game.mjs` 改动摘要（保留现有 integration composer 与模型设置原样）

1. **状态解耦**：新增 `worldPausedForEdit` 与 `activePlanningRequestId`；`setChanging(value, { keepWorldRunning = false } = {})` 仅在 `pauseWorld = value && !keepWorldRunning` 时清空 `keys` 并调用 `playerInput?.setPaused(pauseWorld)` 与 `scene?.setPending(pauseWorld)`，而 `changing` 继续保护防重入与编辑面板互斥。
2. **模型规划非阻塞**：`submit()` 在进入 `useModel` 前快照 `preSubmitAnchor = scene.buildAnchor()`，调用 `setChanging(true, { keepWorldRunning: true })`，并在 `planner.plan(...)` 前快照火场 `initialFireFeet` / `initialFireGround`。
3. **运行循环与渲染持续更新**：`driveFireWeatherSurface()`、`driveWaterSurface()`、`pointermove` 视角旋转、`animate()` 主循环（含 `playerInput` 与无 `playerInput` 回退）以及 `commitWorldPlan()` 异常恢复均改以 `worldPausedForEdit` 为门控；`animate()` 中 `scene.presentMotion()` 增加 `!activeConstruction?.paint` 保护。
4. **关键写段互斥与提交期一致性**：
   - `surface` 材质预览与 `teleport` 传送分支在写入前调用 `setChanging(true)` 重新获取互斥暂停。
   - `structure` 施工等待期间以 `keepWorldRunning = Boolean(structure && presenter && scene.constructionPreview)` 保持世界运行；在 `commitWorldPlan(...)` 前校验 `scene !== constructionScene || store.state.revision !== before.revision`，调用 `setChanging(true)` 进入原子写锁，并用 `playerBounds(scene.position())` 与发令期 `preSubmitAnchor` 重新校验活体碰撞，冲突时拒绝提交且 0 写入。
   - `cancelModelPlanning()` 联动取消同 `requestId` 的 `activeConstruction`，防止晚回包写入并由 `finally` 清理施工预览、重绘已提交帧。

## 可复现验证命令与原始输出（0 真模型）

### 1. `game.mjs` 语法校验
- **命令**:
  ```bash
  /opt/homebrew/opt/bun/bin/bun -e "const src = await Bun.file('game.mjs').text(); new Bun.Transpiler({ loader: 'js' }).transformSync(src); console.log('game.mjs syntax OK, bytes=' + src.length);"
  ```
- **退出码**: `0`
- **原始输出**:
  ```text
  game.mjs syntax OK, bytes=146198
  ```

### 2. 新增合成夹具与静态契约单测 (`loop-motion.test.mjs`)
- **命令**:
  ```bash
  /opt/homebrew/opt/bun/bin/bun loop-motion.test.mjs
  ```
- **退出码**: `0`
- **原始输出**:
  ```text
  EW-1206-LOOP-MOTION synthetic fixture & static contract checks passed (realModelCalls=0)
  ```

### 3. 既有 Composer 契约回归单测 (`composer-cp01-03.test.mjs`)
- **命令**:
  ```bash
  /opt/homebrew/opt/bun/bin/bun composer-cp01-03.test.mjs
  ```
- **退出码**: `0`
- **原始输出**:
  ```text
  composer-cp01-03 integration static contract checks passed
  ```

### 4. 既有世界状态与配方单测 (`world-state.test.mjs`, `world-state.recipe.test.ts`)
- **命令**:
  ```bash
  /opt/homebrew/opt/bun/bin/bun test world-state.test.mjs world-state.recipe.test.ts
  ```
- **退出码**: `0`
- **原始输出**:
  ```text
  bun test v1.3.10 (30e609e0)
  world-state.test.mjs:
  (pass) the same house keeps its identity and door color when adding and undoing a floor [1.75ms]
  (pass) undo restores the previous target and never reuses a removed identity [0.14ms]
  (pass) invalid target, occupied footprint and damaged history fail without a new revision [0.08ms]
  error: Cannot read directory "/Users/maoruibin/extensions/": PermissionDenied

  world-state.recipe.test.ts:
  (pass) a recipe appearance is validated before any change to the world [0.24ms]
  (pass) placing a recipe creates one independent house and one undo entry [0.07ms]

   5 pass
   0 fail
  Ran 5 tests across 2 files. [113.00ms]
  ```

## 隔离与边界核对

- 仅读写 `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-loop-motion`。
- 未改动原有 integration composer、模型设置、模型选择、侧车、水单/账本。
- 未触碰原 V16 目录、其他任务目录、SDK、用户存档、凭证、Git refs 或试玩端口 `29354`。
