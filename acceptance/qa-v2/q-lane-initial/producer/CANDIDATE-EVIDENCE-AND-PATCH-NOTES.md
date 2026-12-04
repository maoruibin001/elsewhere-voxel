# K0-Q 候选证据口径与源码根因说明（纯基线 vs 回种注入）

- **只读基线**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/qa-v16-locomotion.P8tyrj`
- **基线 SHA**: `d85256827169d3d94e91296aeed10276f79b841f`
- **固定 SDK Digest**: `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`
- **复用基线脚本**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/acceptance/baseline/2026-12-05-d852568-continuation/cold-start/measure.ts`
- **状态**: 所有正式源码与只读基线**零修改**；下方候审补丁仅存放于本目录 `candidate-patches/K0-Q-candidate-review-only.patch`，待 K0 封存后再决定是否合入。

## 1. 三项可回种门禁（A8）源码核查与纯/注入矩阵

| 门禁 | 脚本 | 纯 V16 `d852568` 预期行为（`evidenceKind: "pure"`） | 回种注入行为（`evidenceKind: "injected-reseed"`） | V16 源码精确位置 |
| --- | --- | --- | --- | --- |
| **Gate 1：双标签锁释放后不能自动进入（>= 8s）** | `a8-gate-1-dual-tab-lock.ts` | **原生复现 → RED**：Tab B 命中 `ifAvailable: true` 立即报错 `WORLD_IN_USE`，`#save-status` 落入 `未打开存档`，关闭 Tab A 释放锁后 `>= 8s` 仍无法自动进入 | 注入 `navigator.locks.request` 强制 `ifAvailable: true` → **RED**（未来 D6 自动排队修复后，可验证回种必红） | `src/store/internal/world-store.ts:320`、`world-store.mjs:238`、`game.mjs:3398` |
| **Gate 2：取消后粗框残影** | `a8-gate-2-cancel-ghost.ts` | 拆成两条独立用例：<br>1) `pure-build-cancel`（`#construction-cancel`）：**GREEN**（正对照，外层 `finally` 已调 `renderCommitted()`）<br>2) `pure-early-planning-cancel`（`#model-cancel` 在 `coarse-plan` 绘出后取消）：**诊断探针**，核验 `game.mjs:1997` 缺少 `renderCommitted()` 是否在无玩家输入下留青色线框残影 | 内存代理对 `/game.mjs`（不落盘改源）省略 `closeConstruction` 后的 `await scene.renderCommitted()` → 建造取消后残影像素不归零 → **RED** | 外层已重绘：`game.mjs:2178`<br>内层规划早取消缺重绘：`game.mjs:1995-2001` |
| **Gate 3：终态迟到二次提交** | `a8-gate-3-late-second-commit.ts` | 拆成两条独立用例（同回合连续采样 `>= 120` 固定步 `inputTick/revision`）：<br>1) `cancel-then-late-final`：点击 `#model-cancel` 后服务端迟到发 `final 200`，核验 `revision === 0`<br>2) `terminal-reject-then-late-final`：流先发终态 `final 422`，120ms 后迟到再发 `final 200`，探查 `client.ts:238` 未在首个 `final` 后停止解析是否导致 `revision` 误升至 `1` | 内存代理对 `/game.mjs`（不落盘改源）在同回合首提交后迟到触发第二次 `commitWorldPlan` → 观察到 `revision` 跃迁 `0 → 1 → 2` → **RED** | `src/command/planner/client.ts:238-241`、`game.mjs:1895-2270` |

## 2. A7 度量校准（外部录屏逐帧 vs 内部时间戳）

- **脚本**: `a7-wireframe-calibration.ts`
- **校准定义**:
  - **外部真值**：在 `#command` 按下 `Enter` 前启动 CDP `Page.startScreencast`（PNG 逐帧），以 `Date.now()` 锚定 `Enter` 时刻，在 Node 侧解码逐帧 PNG 并检测青色施工粗框（`construction-preview.ts` 边框 `[.08, .82, .95, 1]`，与基线帧差值 `cyanDeltaPixels >= 40`）首次出现的帧时间戳，计算 `externalEnterToWireframeMs`。
  - **内部时间戳**：读取 `window.elsewhereP0Telemetry().creationSamples.at(-1).t2CoarseMs`（`game.mjs:1624` 在 `presentConstruction().then(...)` 中相对 `submitStartedMs` 计算）。
  - **硬线**：每样本 `|externalEnterToWireframeMs - internalT2CoarseMs| / 16.667 <= 2` 帧；若实测超 2 帧，需检查 `Enter` 到 `submit()` 的事件排程差及 WebGPU submit 到 compositor 上屏的帧差。

## 3. 隔离候审补丁（K0 未封存前绝不改正式源）

- 位置：`candidate-patches/K0-Q-candidate-review-only.patch`
- 范围仅含两处最小修复候审（D6 双标签自动排队留待 K0 封存后在 D6 专项处理，避免与 K0 缺陷基线录屏冲突）：
  1. `game.mjs:1997`：规划期早取消关闭 `earlyConstruction` 后补一次 `await scene.renderCommitted(); refresh();`（消除规划期早取消粗框残影）。
  2. `src/command/planner/client.ts:238`：NDJSON 流收到首个 `final` 包后设置 `finalReceived = true` 并拒绝后续迟到 `final` / `coarse-plan` / `module-ready` 覆盖终态。

## 4. 执行与验证边界声明

- 本代理运行在受限沙盒内（`node` / Chrome 不可在当前会话直接拉起），上述脚本与候审补丁**已完成静态源码对齐并全部落盘**，但**尚未在当前会话中执行 Chrome/Node 实跑**；请交由独立 QA 在有 Chrome/Node 环境的隔离 stage 上运行 `run-k0-q-suite.ts`（单组顺序运行，勿与 GPU 性能组并行）。
