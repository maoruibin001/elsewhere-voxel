# Gemini Neon 本机落盘回执与飞行造物差距审查（2026-12-04）

## 1. 本机落盘核验信息

- **固定验证值**：`EW-NEON-LOCAL-WRITE-1204`
- **本机 H 工作目录**：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H`
- **已先打开核对的基线报告**：`H/docs/reports/QA-model-generation-experience.md`
- **实际读到的候选基线**：
  - 体验对照报告记录的 P0 工作快照：`0e94d881886be1e172a85133db95f347e78d19ea`（原版 UE 5.8 源码检视头 `a4b6489`，试玩入口 `http://127.0.0.1:29354/`）
  - 同日合流复验候选：`H/.runtime-cache/qa-parallel-retest.mOPUVX/.runtime-cache/sdk-stage-tnvmEo`
  - 原版交互与规划冻结复验候选：`H/.runtime-cache/qa-startup-model-bar.OzmJtt/.runtime-cache/sdk-stage-4AXQ7A`
  - 宿主已完成简单飞机实时 Rapier 盘旋的实读候选：`H/.runtime-cache/qa-aircraft-view.5lbmzD`（同目录另见 `H/.runtime-cache/qa-aircraft.xjIXW6`）
- **改动边界确认**：本轮仅在 `H/docs/reports/` 下新增本报告文件，未覆盖任何现有源码，未触碰用户存档、其他 worktree、远端、引擎或 `main` 分支。

---

## 2. 宿主现有简单飞机实时 Rapier 盘旋现状摘要（实读代码）

基于对 `H/.runtime-cache/qa-aircraft-view.5lbmzD` 下 `src/command/planner/structure-templates.ts`、`src/contracts/services/stored-structures.ts`、`scene.mjs`、`game.mjs` 与 `server/mimi-sidecar/output-format.ts` 的只读核查，当前宿主已具备：

- 模板 `aircraft-v1`（11 个模块，含机身、机头、主翼、座舱、尾翼及 3 个螺旋桨体素盒），`mobility: 'flying'`。
- 固定步 Rapier 盘旋逻辑（`scene.mjs` 的 `advanceAircraft()`）：使用 `RigidBodyTypeValue.kinematic` 刚体 + `physics.sweepShape()` 碰撞清障检测，沿半径 `aircraftOrbitRadiusMeters = 3` m、周期 `aircraftOrbitPeriodTicks = 360` tick、高度 `aircraftAltitudeMeters = 5` m 持续盘旋并同步 `yawQuat(heading)`。
- 独立的「看飞机 / 退出观察」按钮（`view-aircraft`）与 `setAircraftView(id)` 跟踪机位，以及 `pendingFlightMessage` 在确认 Rapier 位移 `>= 0.01 m` 后把文案更新为「已在前方上空开始盘旋」。

---

## 3. 原版对照差距与最小接线建议（供本机 QA 审查）

### 3.1 原版螺旋桨动作（Propeller Motion）

- **现状与差距**：
  1. `src/command/planner/structure-templates.ts` 已将螺旋桨拆分为 `propeller`（`[0,-1,6]..[1,3,7]`）、`propeller-left`（`[-3,0,6]..[0,1,7]`）、`propeller-right`（`[1,0,6]..[4,1,7]`）三个独立部件，但在 `scene.mjs` 的 `applyPhysicalStructures()` 中，所有 `entry.ops` 被 `buildPushablePropMesh(entry.ops, centerMeters)` 合并烘焙为**单一静态网格** `meshHandle` 挂在 `body` 上。
  2. `advanceAircraft()` 仅更新整机 `body` 的位置与纯水平航向 `yawQuat(heading)`：螺旋桨在飞行全程完全静止，且盘旋时整机无轻微压坡（roll），与原版「动力推进+持续旋转螺旋桨」的直观运动质感存在明显差距。
- **最小接线建议**（不改存档结构、不破坏碰撞真源）：
  1. **分离视觉子网格**：在 `scene.mjs` 的 `applyPhysicalStructures()` 中，针对 `entry.mobility === 'flying'` 识别螺旋桨体素盒（保留 `moduleId` 或按 `aircraft-v1` 机头前缘局部坐标拆出 `propeller*`），分别调用 `buildPushablePropMesh` 构建机身网格 `airframeMesh` 与以桨毂中心为原点的螺旋桨网格 `propellerMesh`。
  2. **复用现有 `ChildOf` 层次**：参照 `scene.mjs` 中人形角色 `playerRig` / `playerHeadPivot` 的父子绑定方式，将 `propellerEntity` 作为 `ChildOf(body)` 挂在飞机刚体下，仅挂 `Transform` + `MeshFilter` + `MeshRenderer`（不新增独立物理刚体，碰撞仍由 `body` 的 Rapier `Collider` 统一负责）。
  3. **固定步确定性自转与清理**：在 `advanceAircraft()` 中按固定步 `rec.flightTick` 计算螺旋桨绕机身前向轴旋转角（例如 `propAngle = (rec.flightTick * 0.35) % (Math.PI * 2)`）并写回 `propellerEntity` 的 `Transform.quat`；若需更贴近原版观感，可在 `body` 姿态上叠加固定小倾角压坡（如 `roll ≈ 0.14 rad`）。在 `despawnPhysicalStructure(id)` 中同步 `world.despawn(rec.propellerEntity)` 与 `assets.release(rec.propellerMeshHandle)`，保证撤销与重放零残留。
- **QA 核验点**：多 tick 采样 `propellerEntity` 局部旋转四元数连续变化且无漂移；撤销/重放后子实体与网格句柄释放彻底；碰撞包络与机身保持一致。

### 3.2 起始取景（Initial Framing）

- **现状与差距**：
  1. 默认跟拍相机在 `scene.mjs`（`updateCamera()`）位于玩家身后 `3.25 m`、高于角色中心 `1.46 m`（世界高度约 `2.0 m`），默认俯角 `-0.27 rad`（约 `-15.5°` 向下看草地），垂直视场 `followFov = Math.PI / 3.15`（约 `57.1°`，半角约 `28.6°`）。
  2. 飞机默认在玩家前方 `5.0 m`（`buildAnchor(5.0)`）、离地 `aircraftAltitudeMeters = 5 m` 上空生成；相对相机水平距离约 `8.25 m`、高度差约 `3.0 m`，仰角约 `+20°`，相对当前向下 `-15.5°` 的光轴偏上约 `35.5°`，**直接落在默认视锥上方之外**。
  3. 虽然 `game.mjs` 已提供「看飞机」按钮与 `setAircraftView(id)`，但飞机生成并开始盘旋的瞬间**默认视角不会自动入镜**，玩家第一眼只能看到草地，必须手动发现并点击右上角按钮；且点击移动或画布后会立即硬切回俯视地面。
- **最小接线建议**：
  1. **拉远初始空域锚点或按视锥校验**：在 `resolveCandidateAnchorOffset`（或飞机放置逻辑）中，对 `mobility === 'flying'` 采用更合理的水平前向距离（例如 `9~12 m`，结合 `aircraftAltitudeMeters = 5 m` 将相对仰角压至约 `+12°~+15°`），让飞机及盘旋轨迹更容易进入首屏视野。
  2. **生成瞬间一次性取景引导（二选一，改动均 ≤10 行）**：
     - **方案 A（推荐，直接复用现有能力）**：在 `game.mjs` 提交 `createdAircraft` 成功后，自动触发一次 `scene.setAircraftView(createdAircraft.id)`，并在对话/状态栏提示「已对准飞机，移动或按 Esc 返回自由视角」，复用现有 `stopAircraftView()` 退出链路。
     - **方案 B（保持自由视角）**：放宽 `scene.mjs` 中 `pointerPitch` 上限（当前 `0.36 rad` 约 `20.6°` 略低，建议放宽至 `0.55 rad`），在 `createdAircraft` 提交时将 `pointerPitch` 一次性抬升至对准飞机高度的仰角，无需切换视角模式即可直接看见飞机在前方盘旋。
  3. **可测取景指标**：在 `scene.observe().physicsInteraction.flyingAircraft` 项中增加基于当前相机投影矩阵计算的 `inView`（飞机包围盒中心及关键角点是否落在视锥 NDC `[-1, 1]` 内），供本地 QA 自动化断言「生成后首帧可见」。
- **QA 核验点**：正常玩家入口输入生成飞机指令后，不手动点按钮即可在首帧画面中完整看到盘旋飞机；按下 WASD / 鼠标拖拽 / Esc 后自然恢复自由操控。

### 3.3 导航对话（Navigation & Spatial Dialogue）

- **现状与差距**：
  1. `server/mimi-sidecar/output-format.ts`（L82-83）已正确拦截泛化飞行请求（「创建一个在天上飞的东西」会先 `clarify` 询问是否生成前方草地上空盘旋的螺旋桨飞机）并阻止将飞行降格为地面静态物，这与原版不静默降格的原则一致。
  2. 但飞机真正生成与起飞后，`game.mjs`（L552、L1865）的回复是固定模板短句：`「飞机」已到前方上空，准备盘旋。` -> `「飞机」已在前方上空开始盘旋。`，**未包含引擎实际确认的方位、距离、高度、尺寸或视角指引**；对比 `QA-model-generation-experience.md` 中原版回复（明确给出「前方约 14 m」、尺寸及部件描述），体素端在空间导航信息上明显不足。
  3. 在多轮对话中，玩家若先收到泛化飞行请求的 `clarify` 追问，或后续追问「飞机在哪 / 飞到哪去了」，当前缺少一键确认快捷入口，且 `query` 仅回复 `查到 N 个对象`，未联动方位播报与「看飞机」机位。
- **最小接线建议**：
  1. **用引擎权威坐标生成空间回执**：在 `game.mjs` 的 `reportAircraftMotion(observation)` 与提交回执处，用 `scene.position()`、`scene.readLookAngles()` 和 `aircraft.nativePos` 实时计算水平距离（米）、离地高度（米）及相对玩家朝向的方位词（正前方 / 左前方 / 右前方 / 身后），将对话回执升级为真实数据文案，例如：`「飞机」已在你正前方约 9.2 m、离地约 5.0 m 上空开始盘旋（盘旋半径 3 m），可拖动抬头或点「看飞机」跟看。`
  2. **泛化澄清的轻量衔接**：当 `plan.result.kind === 'clarification'` 且上下文涉及飞行器模板建议时，保留当前对话上下文或在消息区提供快捷回复按钮，减少玩家重复描述。
  3. **查询与观察视角打通**：在 `query` 结果包含 `role === '飞行器'` 时，于结果摘要中附带实时距离/高度，并提供直达 `scene.setAircraftView(id)` 的操作入口，形成「问在哪 -> 报方位 -> 一键看」的导航闭环。
- **QA 核验点**：实机生成飞机后，对话回复中的距离、高度和方位与 `window.elsewhereObservation` 的 `player` / `flyingAircraft[0].nativePos` 数值一致（误差 `< 0.5 m`）；泛化飞行请求不被降格为地面静态物，且不支持动作给出精确澄清。
