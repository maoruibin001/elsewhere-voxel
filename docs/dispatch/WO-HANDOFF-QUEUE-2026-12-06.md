# Elsewhere 体素版 · 后续开发 Agent 工单派发队列（WO-2 ～ WO-5）

所有工单统一挂在 `WO-1` 薄链基线（合入 `integration` 后的 `M_THIN`）上执行，并强制遵守 [THIN-CHAIN-STANDARD.md](THIN-CHAIN-STANDARD.md) 与 [COMMON.md](COMMON.md)。

---

## WO-2 · 驿站可通行与室内镜头收口（可与 WO-3 并行，基于 `M_THIN`）

- **基线**：`M_THIN`（`WO-1` 合入后的 `integration` SHA）。
- **唯一负责人**：D2（楼梯物理/室内镜头）+ H（薄链装配核验）。
- **参考源（仅提取叶片，不回滚基线）**：
  - `8386a8643ea430c48402a1c35b0a2704846ec4dd` 的 5 个纯楼梯文件：`src/world/internal/stair-traversal.ts`、`src/world/internal/stair-traversal-fixtures.ts`、`src/world/stair-traversal.test.ts`、`game-inn-stairs-rapier.test.ts`、`browser-acceptance.inn-stairs.ts`；
  - `e8d58cfc6d917fcdb331fe293bed9431f23a5e13` 的 `src/player/internal/indoor-camera.ts`、`src/player/indoor-camera.test.ts` 及 `scene.mjs` 室内镜头最小接线。
- **允许写入边界**：上述楼梯与室内镜头文件、`src/world/internal/model-structure-placement.ts`（在单次 `compileModelStructure` 中调用 `repairStairTraversalBounded` 并输出修复后的权威 `preview.plan`/`preview.modules`）、`scene.mjs`（仅室内镜头）。**严禁修改** `game-construction-turn.ts`、`game-construction-episode.ts`、`src/contracts/construction-presentation.ts` 或改动默认走速/关闭碰撞/开启跳跃。
- **普通玩家入口通过条件**：
  1. `node tools/build/verify-thin-chain-gate.ts` 全 5 关通过（`trackedClean=true`）；
  2. Rapier 物理矩阵测试覆盖 `0.051` / `0.08333` m/tick × 横向 `x = 1.10 / 1.35 / 1.50` 全绿；
  3. 普通 Chrome 草原新档从输入框发送**原始破损驿站样例**与**标准两层驿站样例**：先粗框 → 经 `WO-1` 原子重绑（0 次 `Unknown construction preview module` 报错）→ 单次提交（`rev 0→1`）→ **内侧（相对 `x ≈ 1.109`）与外侧两条路线**纯 WASD 无跳上转角平台（`1.20–1.32 m`）并到达二楼（`2.70–2.82 m`）→ 室内默认镜头、静止与普通鼠标拖镜无遮挡黑屏 → 刷新后二楼与楼梯保留。
- **必须交付的原始证据**：`targeted.tap`、内外侧两条普通 Chrome `readback.json`、5 张实景截图 + 近黑像素复算 JSON、`verify-thin-chain-gate` 日志。
- **合流顺序**：与 `WO-3` 并行开发，二者依次快进 `integration` 汇合成单一候选 `M_PLAYABLE`。

---

## WO-3 · V16 视觉/阴影/简洁 UI 回归恢复 + 自主运动/可推木箱/蓝石渲染收口（可与 WO-2 并行，基于 `M_THIN`）

- **基线**：`M_THIN`（`WO-1` 合入后的 `integration` SHA）。
- **唯一负责人**：D3（人形/阴影/预编译/简洁 UI）+ D1/D2/J（运动/推箱/蓝石）+ C（契约审核）+ H（装配）。
- **参考源（严格增量移植，禁止整文件覆盖 `game.mjs`）**：
  - V16 `d85256827169d3d94e91296aeed10276f79b841f`：`scene.mjs` 14 部件人形 + `DirectionalLight` 太阳实时阴影（`shadowDistance: 72`, `pcfVogel`）+ `prairieTrees` 投影、`runtime/prairie-room-lighting.ts`、`tools/build/prairie-shader-programs.ts` + `preloadPrairieResources`、`index.html`/`game.css` 的 `#scene-settings` 折叠弹窗与 `#model-quick-settings` 紧凑布局；
  - `core-20261206-autonomous-move-r1` 已落盘叶片（须先在宿主机挂 `node_modules` 过 `tsc` 与边界扫描）：`src/contracts/{autonomous-motion,aircraft,world,command}.ts`（C 审）、`src/motion/*`、`runtime/{autonomous-motion-*,pushable-prop,aircraft-propeller,dynamic-props-session}.ts`、`src/kernel/stored-dynamic-props.ts`、`src/command/planner/structure-templates.ts`（通过 `WO-1` 的 `expandTemplate` 钩子接入 `structure-stream.ts` 与 `protocol.ts`，**禁止另建第二套流解析器**）、`scene.mjs` 中的 `blue-stone`/`blue-glass` 真实蓝色材质渲染。
- **普通玩家入口通过条件**：
  1. `node tools/build/verify-thin-chain-gate.ts` 全 5 关通过（`trackedClean=true`）；
  2. 首屏可见 14 部件人形与地面/墙面/树木实时太阳阴影，次要工具默认收入「场景设置」弹窗；
  3. 同一候选普通 Chrome 草原新档（0 真模型，受控协议回放）一次跑通：
     - **蓝石拱门**：实景呈蓝色、可走穿、刷新保留；非法材质 `"blue"` 严拒 0 写（不退灰石）；
     - **小马**：自主行走 > 0.5 m + 4 条腿关节活动 + 原生刚体；
     - **飞机/低飞鸟**：持续低飞盘旋 + 螺旋桨/双翼活动 + 刚体；
     - **可推木箱**：推进产生真实位移、撞墙不穿、刷新保留姿态；
     - **静态负例**：保持静止；**双非空槽同名对象切换**：零串档泄漏；
     - **既有水体/瀑布**：涉水与水流回归不退化。
- **必须交付的原始证据**：首屏阴影/简洁 UI 截图、蓝石色度采点与正负例读回、小马/飞机/木箱/水体普通入口读回与 ≥ 5 s 录屏、跨槽隔离回归读回、`npm test` / `check:boundaries` 日志。
- **合流顺序**：与 `WO-2` 共同汇入 `integration` → 形成冻结候选 `M_PLAYABLE`（合流后必须在 `M_PLAYABLE` 同候选复跑 `WO-1 + WO-2 + WO-3` 联合回归）。

---

## WO-4 · 速度与稳健性：常驻 Codex + D4 暂定粗框 + D6 双标签锁队列（串行依赖 `M_PLAYABLE`）

- **基线**：`M_PLAYABLE`（`WO-1 + WO-2 + WO-3` 合流后的 `integration` SHA）。
- **唯一负责人**：E2（常驻 `app-server` + A2 版本锁定 + A3 wire log + A4 回放）+ E1（D4 ≤ 350 ms 暂定粗框）+ C（D6 Web Locks 排队）。
- **写入边界**：`server/mimi-sidecar/{codex,handler,config}.ts`（**严禁改动 `ledger.ts` 历史 18 笔种子**）、`src/command/planner/`（小轮廓优先与按意图瘦身提示词）、`runtime/scene-readiness.ts`（增 `OCCUPIED` / `FAILED` 终态）、`src/store/internal/world-store.ts` & `world-store.mjs`（取锁提前、去 `ifAvailable: true` 改为可中止排队）。
- **普通玩家入口通过条件**：
  1. `node tools/build/verify-thin-chain-gate.ts` 全 5 关通过（`trackedClean=true`）；
  2. **D6 双标签**：两个标签同开草原，第二标签 ≤ 1 s 显示明确排队提示（不卡「正在进入草原」），关闭首页后 ≤ 2 s 自动进入可玩草原；
  3. **D4 暂定粗框**：普通发送开放造物后，p95 ≤ 100 ms 清空并出回执，p95 ≤ 350 ms 出现标注「暂定」的线框（零写世界，取消即清），模型真实轮廓到达后走 `WO-1` `bindAuthoritativePreview` 无缝替换（录制器 `segment[0] kind='tentative'` → `segment[1] kind='early-coarse'` → `segment[2] kind='authoritative'`）；
  4. **常驻 Codex & A2/A3/A4**：20 次无付费冷/暖建连探针无子进程泄漏，关服自动回收，A8 回种三缺陷（取消残影/双标签卡死/迟到二次提交）全红转绿，29 场景有头 Chrome `npm run perf` 达标。
- **合流顺序**：合入 `integration` → 形成冻结候选 `M_RC1`（具备经业主特批 1+1 真模预检与试玩切换资格）。

---

## WO-5 · 十分钟真 8 通道离线重渲 + 90 项能力逐项迁移清零（90 项盘点立即可并行）

- **基线**：90 项 C1/B3 盘点立即可并行启动；十分钟真 8 通道终验固定在 `M_RC1`。
- **唯一负责人**：I（离线 8 通道 WebDataset 导出）+ 非作者 QA（C1/B3 90 项逐项签收）+ H（总装台账）。
- **通过条件**：
  1. `M_RC1` 普通入口录制 36,000 固定步（含重绑提交轮、取消轮、交互移动），双次世界重放 36,001 哈希逐 tick 一致，经 `tools/batch/replay-world-to-webdataset.ts` 导出真实 720p30 八通道（RGB/深度/法线/实例 ID/部件 ID/语义 ID/运动矢量/相机，零常数填充）、完整 WebDataset tar 分片与 manifest（含实际规划模型路由与 `internal-evaluation-only / pending-D29` 标记）；明确下线或标注降级 `game.mjs` 的伪常量 `live-8ch`；
  2. 90 项能力（排除 `AI-02`）按 M1→M2→M3→M4 顺序从同一冻结候选普通入口逐项补齐 B3 用例、体素媒体、读回与非作者签收（签收单 A 按只读源码规格 `537c21c`，不与签收单 B `UE-LIVE-BENCH` 混签）。
