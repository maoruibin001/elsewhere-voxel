# WO-4 交付报告 · 常驻 Codex + D4 ≤ 350 ms 暂定粗框 + D6 双标签锁队列 + A2/A3/A4/A8 + 29 场景 perf

## 1. 基线身份与门禁状态

- **工单**：`WO-4`（速度与稳健性：常驻 Codex + D4 暂定粗框 + D6 双标签锁队列 + A2/A3/A4/A8 + 29 场景有头 Chrome perf）
- **工作树与分支**：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6` · `wo/4-warm-codex-d4-d6`
- **基线 `BASELINE.sha`（`M_PLAYABLE`）**：`4b9b5837083cda11663617c7652024e1953247d2`
- **核心代码提交 SHA（实测 perf & Chrome 证据）**：`cf2fee707780f683106f70720028379f401a37b9`（本交付文档提交随后追加为最新 HEAD）
- **固定 ForgeaX SDK**：`0.0.0-dev.aca315b7e93a` · SHA-256 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`
- **提交树洁净状态**：`trackedClean=true`（无 `.build/`、`pnpm-lock.yaml` 等未跟踪残留）
- **真实/付费模型调用数**：`realModelCalls: 0`（严格 0 付费调用，`server/mimi-sidecar/ledger.ts` 历史 18 笔待对账种子 0 修改）

---

## 2. 变更边界与文件 SHA-256 清单

> 契约变更已按规范登记：`docs/contract-requests/WO4-01-world-store-lock-queue.md` 与 `src/contracts/CHANGELOG.md`（`v1.81`）。`src/contracts/construction-presentation.ts` 保持原样未改动（原生支持 `tentative` / `early-coarse` / `authoritative` 与 `schemaVersion: 1 | 2`）。

| 状态 | 文件路径 | SHA-256 | 说明 |
| --- | --- | --- | --- |
| A | `docs/contract-requests/WO4-01-world-store-lock-queue.md` | `9ab3f4f1c955ac74959767999daeb034ddab8b4a9b13a4fad901f25f88b149cd` | WO-4 契约变更申请（`OpenWorldOptions` 可中止排队选项） |
| M | `src/contracts/CHANGELOG.md` | `932592a7c9b0ef93a3d0869630f7ace2f4d03da8f71e606e2e7d2bdb302beedb` | 登记 `v1.81` |
| M | `src/contracts/services/world.ts` | `ead04bc08a7c5350c4a6f797272476f3a12cccfe59b3dfe5fdc2d01c712eec5a` | `OpenWorldOptions` 增可选 `signal` / `onLockWaiting` / `lockWaitNoticeMs` / `lockWaitTimeoutMs` |
| M | `server/mimi-sidecar/config.ts` | `64092deaf1072d7831b448067af5c5633753909135204005eab39ab6f2fa457a` | 新增 A2 `pinnedCodexVersion`、A3 `wireLogPath`、A4 `wireReplayPath`、常驻 `warmIdleTtlMs` |
| M | `server/mimi-sidecar/codex.ts` | `e723dfc06a639e7a3fdfa79494c1a2b3171cbf52229c3a647f183ea7a2af3ba1` | 常驻 `CodexWarmPool`（冷启动/暖复用/取消超时即时回收/进程退出零泄漏）+ A2 版本握手校验 + A3 脱敏 JSONL wire log + A4 离线确定性回放 |
| M | `server/mimi-sidecar/handler.ts` | `e4097623a4ffe7b27c7a0a4489f14e34d2181a47db65dc61be6a9630ace904bf` | 接入 `CodexWarmPool`、HTTP 关服自动回收与 `handler.close()` / `warmPoolStats()` |
| M | `server/mimi-sidecar/output-format.ts` | `396d0be7f7127645dad60dc803de3c8c9525bfa7542720ebbd08d4ad62b9dc65` | 接入小轮廓优先与按意图瘦身提示词 |
| A | `src/command/planner/prompt-profile.ts` | `a5938ce1809493f8cf3948099b271d284f015bb9bfb9a66ad0290f29f4069690` | 意图分类与瘦身结构指令生成器（单源材质与模板钩子） |
| A | `src/command/planner/prompt-profile.test.ts` | `f6621cba9146c51dfb3c21276bd7047ba9059ec1713c098ee2976dc4aa613a8b` | 提示词瘦身与单源材质单测 |
| A | `server/mimi-sidecar/warm-codex.test.ts` | `05999120d0c78dfb5f6e11057f542a403377be838a43b40c37b0581a19029796` | 20 次无付费冷/暖建连探针 + A2/A3/A4 + 0 子进程泄漏校验 |
| M | `game-construction-host.ts` | `89cb07c4e87aa1357356cabc8e609e0e6ae12e82db9146ef36dcdb4ae625329f` | 新增 `shouldShowTentativeWireframe` 与 `buildTentativeWireframePlan` |
| M | `game-construction-turn.ts` | `71eb49380ddaa10ddf87857db85f245567447b95b6375433dc9bb1aaea841366` | 单一回合控制器新增 `segmentKind`、`rebindEarlyCoarse` 与 `tentative` → `early-coarse` → `authoritative` 无缝重绑 |
| M | `game.ts` | `bd30f5be8798ad32e206e433df1721dae5620e345e161021c5a08ce387bceb16` | 导出 D4 暂定线框工具函数 |
| M | `game.mjs` | `4ddc19e5d8b8f20c4e11a021230ff17b0ed7f150f6f6a6288f4f0c121e8e1584` | 接入 D4 ≤ 350 ms 暂定粗框、D6 提前取锁/并行预暖/排队状态与 `pagehide` 优先释锁 |
| M | `index.html` | `c780a2f3e5febcba6ff909f750550162da526493483757f8d1ae55bb061108f4` | 首字节解析阶段 `navigator.locks.query()` 秒出排队提示（≤ 1 s 达标） |
| M | `game.css` | `b6dfe6d98f1e649ab52c7efa91ba4c79250b8310841a949fccb78cf3cced0e32` | 修复 `.command-controls` 左侧列宽与 `#command` flex 收缩，杜绝 `#send` 被 `#model-quick-settings` 遮挡 |
| M | `runtime/scene-readiness.ts` | `f4cc8ea7038b1cbc02209892a963c76926cbf1c048bf3df5a9e9d41abaf5b0ab` | 新增 `OCCUPIED` 与 `FAILED` 终态与 UI/守卫映射 |
| M | `runtime/scene-readiness.test.ts` | `244f4349817cbe9112423d2e9f2a2d7c068f5bc68a74bd2426053f0077f77383` | 新增 `OCCUPIED` / `FAILED` 单测 |
| M | `src/store/internal/world-store.ts` | `7a78468e4df35af5cbdc92de2d4484efda42f45b1f8b5ab73b66b1dc13843bfd` | 去掉 `ifAvailable: true`，改为可中止 Web Locks 排队等待 |
| M | `world-store.mjs` | `6d529104dfaff978aef990178ef1984fea9b340e81741e56298a20b1dd048fc7` | 同步去掉 `ifAvailable: true`，支持可中止排队与等待回调 |
| M | `perf/scenarios/C-idb-store.ts` | `1953b5342debf6463feceaf497386ed5355a4587d9426e15860f5d33a13c1e91` | 第二写者冲突用例使用 `lockWaitTimeoutMs: 150` 验证排队互斥 |
| M | `browser-acceptance.latency.ts` | `f0dab12a751abeb8c06850f22e1afae25c34a84f37982c006bab27edc6d19ce7` | 适配 WO-3 折叠 `#scene-settings` / `#model-settings` 及非 pending 回执观测 |
| A | `a8-regression-seeds.test.ts` | `d3726f93052742b08af350588df3ac499e485addb148cec38baad19ce531450b` | A8 回种三缺陷（取消残影/双标签卡死/迟到二次提交）全红转绿 + D4 三段 `schemaVersion: 2` 录制回放测试 |
| A | `browser-acceptance.wo4.ts` | `90809548f8a1ce85a675d850ffe03ce7589dbf86064aefc1cd02fba57d3db9e3` | WO-4 普通 Chrome D6 双标签排队 + D4 ≤ 350 ms 暂定粗框端到端验收脚本 |

---

## 3. 关键实测数值与原始证据路径

### 3.1 常驻 Codex + A2/A3/A4（20 次无付费冷/暖建连探针）
- **命令**：`node --test server/mimi-sidecar/warm-codex.test.ts a8-regression-seeds.test.ts`（退出码 `0`，6/6 通过）
- **结果**：
  - 20 次连续探针（含第 11 次中途中止取消、第 19 次超时看门狗）：**3 次冷启动、17 次暖复用**；
  - 取消/超时即刻销毁子进程、关服自动回收后：**0 活跃/空闲子进程、3/3 历史 PID 全部退出（0 泄漏）**；
  - **A2 版本锁定**：匹配 `0.5.0` 通过，不匹配 `9.9.9-pinned` 立即 fail-closed 拒绝 `MODEL_PLAN_VERSION_MISMATCH` 且 0 进程泄漏；
  - **A3 Wire Log**：结构化 JSONL 严格脱敏（0 令牌/邮箱/`CODEX_HOME` 路径泄漏）；
  - **A4 离线回放**：从 wire log 确定性回放流式 `onCoarsePlan` / `onModuleReady` 与终态 `CodexPlanReceipt`，**0 新建子进程、0 真实模型调用**。

### 3.2 D6 双标签 Web Locks 排队（有头 Chrome 实测，`trackedClean: true`）
- **命令**：`EW_ACCEPTANCE_HEADED=1 node browser-acceptance.wo4.ts <clean-stage> .runtime-cache/wo-4-evidence`（退出码 `0`）
- **实测数值**：
  - 第二标签显示明确排队提示（`data-stage="occupied"`，文案「已有其他标签页打开此草原，正在排队等待（关闭原标签页后将自动进入）…」，不卡「正在进入草原」）：**`151.46 ms`**（门禁 ≤ 1000 ms）；
  - 关闭第一标签后第二标签自动接管进入可玩草原（`frameId > 0` 且发送按钮解锁）：**`70.53 ms`**（门禁 ≤ 2000 ms）；
- **证据路径**：
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/wo-4-evidence/d6-readback.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/wo-4-evidence/d6-tab2-queued.png`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/wo-4-evidence/d6-tab2-playable.png`

### 3.3 D4 ≤ 350 ms 暂定粗框（有头 Chrome 5 轮实测，`trackedClean: true`）
- **实测数值**：
  - 清空输入框并出回执：**p95 = `3.6 ms`**（门禁 ≤ 100 ms）；
  - 出现标注「暂定」的线框（`data-segment-kind="tentative"`，0 写世界）：**p95 = `25.5 ms`**（门禁 ≤ 350 ms）；
  - 4 轮取消均即时清除线框与状态栏，**0 写入（`revision === 0`）、0 残影**；
  - 第 5 轮完成 `tentative` → `early-coarse` → `authoritative` 三段无缝重绑并单次提交（`revision 0 → 1`，`structure-1`）；
- **证据路径**：
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/wo-4-evidence/d4-readback.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/wo-4-evidence/d4-tentative-wireframe.png`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/wo-4-evidence/d4-after-cancel.png`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/wo-4-evidence/d4-early-coarse.png`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/wo-4-evidence/d4-authoritative-committed.png`

### 3.4 A8 回种三缺陷全红转绿
- **测试文件**：`a8-regression-seeds.test.ts`（已纳入 `npm test` 自动执行）
- **结果**：Seed 1（取消残影）、Seed 2（双标签卡死）、Seed 3（迟到二次提交）均有明确负例守卫（注入缺陷必红）且当前实现全绿，并验证 D4 三段 `schemaVersion: 2` 轨迹经官方 `decodeConstructionPresentationTrace` + `createConstructionPresentationReplay` 完整解码与回放。

### 3.5 29 场景有头 Chrome `npm run perf`
- **命令**：`npm run perf -- --headed --out .runtime-cache/wo-4-evidence/perf-report.json`（退出码 `0`）
- **结果**：**29 / 29 场景全绿通过**（0 失败，所有延迟/帧率/内存/正确性预算达标）。
- **证据路径**：
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/wo-4-evidence/perf-report.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/wo-4-evidence/perf-run.log`

### 3.6 薄链 5 关正式门禁（不带 `--allow-dirty`）
- **命令**：`node tools/build/verify-thin-chain-gate.ts`
- **证据路径**：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-4-warm-codex-d4-d6/.runtime-cache/thin-chain-gate-out/readback.json`

---

## 4. 未测项诚实披露

- **真实/付费 Codex 订阅调用**：`0` 次（严格遵循 WO-4 绝对禁区；所有 Codex 建连、流式、取消、超时与回放验证均使用本地合成 STDIO mock `app-server` 与离线 wire log，未触碰外部网络、凭证或 `server/mimi-sidecar/ledger.ts` 中的 18 笔历史待对账种子）。
- **90 项 C1/B3 全量迁移签收与十分钟离线 8 通道 WebDataset 导出**：属于 `WO-5` 范围，本单未宣称完成。
