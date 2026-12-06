# WO-2 交付文档 · 驿站可通行与室内镜头收口

## 1. 基线身份

- **工单编号**：`WO-2`（驿站可通行与室内镜头收口）
- **分支**：`wo/2-inn-stairs`
- **工作树**：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-2-inn-stairs`
- **`BASELINE.sha`（`M_THIN`）**：`61ac8db5837feab5a7bebbbc1f89c6ac2dd6989f`
- **本单代码提交 SHA**：`3fc731433c839ea9721ac842ee82d7796b36e8d1`（本交付文档随后单独提交于同一分支，最终 `HEAD` 保持 `trackedClean=true`）
- **固定 ForgeaX SDK**：`0.0.0-dev.aca315b7e93a`
- **固定 ForgeaX SDK SHA-256**：`070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`
- **`trackedClean`**：`true`（不带 `--allow-dirty` 通过 `node tools/build/verify-thin-chain-gate.ts`）

---

## 2. 变更边界与文件 SHA-256

未修改任何 `src/contracts/*` 文件（无需契约变更申请）；未修改 `game-construction-turn.ts`、`game-construction-episode.ts`、`src/contracts/construction-presentation.ts`、`server/mimi-sidecar/ledger.ts`；未改动默认走速、未关闭碰撞、未开启跳跃。

### 新增文件（提取自参考叶片）
| 文件路径 | 来源 | SHA-256 |
| --- | --- | --- |
| `src/world/internal/stair-traversal.ts` | `8386a8643ea430c48402a1c35b0a2704846ec4dd` | `de3cfaa7f9014aac34d79dc6fa94af965e65314c7cc1101531485df966531550` |
| `src/world/internal/stair-traversal-fixtures.ts` | `8386a8643ea430c48402a1c35b0a2704846ec4dd` | `4197998f1117f3c20e0f6f455ceb682de6becf2c551acac73ee3c62187c965fd` |
| `src/world/stair-traversal.test.ts` | `8386a8643ea430c48402a1c35b0a2704846ec4dd` | `8976f099da90502bb2fab3111031dea33adfa284801abab60ee2375629f0fbf7` |
| `game-inn-stairs-rapier.test.ts` | `8386a8643ea430c48402a1c35b0a2704846ec4dd` | `0cbef986f2f56730eae1e85ef29f8f01f1020928604251522601dd120bc142c0` |
| `browser-acceptance.inn-stairs.ts` | `8386a8643ea430c48402a1c35b0a2704846ec4dd`（适配 WO-1 流式 NDJSON 原子重绑、内外侧路线与 PNG 近黑像素复算） | `4059ad4982b6f28fce6811216dbeb0f64b36e9ce55fa3495ef520f8e03d8be9d` |
| `src/player/internal/indoor-camera.ts` | `e8d58cfc6d917fcdb331fe293bed9431f23a5e13` | `b8940dee0fdccad44e01a4c8375b55a2d209e469d790596a9044f086a0fc4077` |
| `src/player/indoor-camera.test.ts` | `e8d58cfc6d917fcdb331fe293bed9431f23a5e13` | `dd3bfd148325cbafe916834d9317bb88d080cd4c5354c8459152b3448a4014a9` |

### 修改文件（最小接线）
| 文件路径 | 变更说明 | SHA-256 |
| --- | --- | --- |
| `src/world/internal/model-structure-placement.ts` | 在单次 `compileModelStructure` 中调用 `repairStairTraversalBounded`；不可修复时返回 `STAIR_UNWALKABLE`（0 写档）；修复后输出带独立 `-repaired` `planId` 的权威 `preview.plan` / `preview.modules`，以兼容 WO-1 `bindAuthoritativePreview` 零间隙原子重绑 | `400e524dd87600b1ec08d235a7dfa4f26f9837ba22be028e4ebb36f15e25fa81` |
| `scene.mjs` | 仅接入最小室内补光（`indoorFillA`/`indoorFillB`）、结构包围盒跟踪（`structureBounds`）与防穿墙/防贴顶室内跟随镜头（`resolveSceneFollowCamera`），未回滚基线 | `8fb28131cc3c1f5880b35a905b418b9af2b1ba08efb9b142fddd60fa7ebdcf3e` |

---

## 3. 执行命令、退出码与原始证据

| 验收项 | 执行命令 | 退出码 | 原始证据绝对路径 |
| --- | --- | --- | --- |
| Rapier 物理矩阵 + 楼梯 + 室内镜头单测（15/15 通过，覆盖 `0.051` / `0.08333` m/tick × `x = 1.10 / 1.35 / 1.50`） | `node --test --test-reporter=tap src/world/stair-traversal.test.ts src/player/indoor-camera.test.ts game-inn-stairs-rapier.test.ts` | `0` | `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-2-inn-stairs/.runtime-cache/wo-2-inn-stairs-evidence/targeted.tap` |
| 正式 5 关薄链门禁（无 `--allow-dirty`，`trackedClean=true`） | `node tools/build/verify-thin-chain-gate.ts` | `0` | `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-2-inn-stairs/.runtime-cache/thin-chain-gate-out/readback.json` 及 `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-2-inn-stairs/.runtime-cache/wo-2-inn-stairs-evidence/verify-thin-chain-gate.log` |
| 普通 Chrome 草原新档 · 原始破损驿站 · **内侧路线**（相对 `x = 1.1091 m`） | `node browser-acceptance.inn-stairs.ts <STAGE> .runtime-cache/wo-2-inn-stairs-evidence/repaired-old-inner repaired-old inner` | `0` | `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-2-inn-stairs/.runtime-cache/wo-2-inn-stairs-evidence/repaired-old-inner/readback.json`、`darkness-metrics.json`、`00-outdoor-before.png`、`01-built.png`、`02-entered-1f.png`、`03-upper-deck.png`、`04-upper-deck-settled.png`、`05-upper-deck-after-ordinary-drag.png` |
| 普通 Chrome 草原新档 · 原始破损驿站 · **外侧路线**（相对 `x = 1.3641 m`） | `node browser-acceptance.inn-stairs.ts <STAGE> .runtime-cache/wo-2-inn-stairs-evidence/repaired-old-outer repaired-old outer` | `0` | `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-2-inn-stairs/.runtime-cache/wo-2-inn-stairs-evidence/repaired-old-outer/readback.json`、`darkness-metrics.json` 及同套 5 张实景截图 |
| 普通 Chrome 草原新档 · 标准两层驿站 · **内侧路线**（相对 `x = 1.1091 m`） | `node browser-acceptance.inn-stairs.ts <STAGE> .runtime-cache/wo-2-inn-stairs-evidence/valid-inner valid inner` | `0` | `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-2-inn-stairs/.runtime-cache/wo-2-inn-stairs-evidence/valid-inner/readback.json`、`darkness-metrics.json` 及同套 5 张实景截图 |
| 普通 Chrome 草原新档 · 标准两层驿站 · **外侧路线**（相对 `x = 1.3641 m`） | `node browser-acceptance.inn-stairs.ts <STAGE> .runtime-cache/wo-2-inn-stairs-evidence/valid-outer valid outer` | `0` | `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-2-inn-stairs/.runtime-cache/wo-2-inn-stairs-evidence/valid-outer/readback.json`、`darkness-metrics.json` 及同套 5 张实景截图 |

### 普通 Chrome 实测关键数值（Chrome `158.0.8127.108`，WebGPU）
- **WO-1 原子重绑与单次提交**：4 组运行均完整经历 `施工范围已显示` → `正在逐段施工` → `结构已经建好。`，单次提交 `rev 0 → 1`，`unknownPreviewModuleErrorCount: 0`，`pageErrors: []`。
- **内侧路线（`repaired-old` / `valid`）**：第一级踏步相对 `x = 1.1091 m`，转角平台脚底 `y = 1.2525 m`（目标 `1.20–1.32 m`），二楼脚底 `y = 2.7538 m`（目标 `2.70–2.82 m`，相对出生点爬升 `+2.7038 m`）。
- **外侧路线（`repaired-old` / `valid`）**：第一级踏步相对 `x = 1.3641 m`，转角平台脚底 `y = 1.2525 m`，二楼脚底 `y = 2.7538 m`（爬升 `+2.7038 m`）。
- **室内默认镜头 / 静止 / 普通鼠标拖镜**：全部 5 帧实景 PNG 画布近黑像素比（RGB ≤ 6）均为 `0%`，无遮挡黑屏。
- **刷新持久化**：`page.reload()` 后 `revision = 1`，`structures = ["structure-1"]`，`structureSurfaces > 0`。

---

## 4. 未测项与边界诚实披露

- **`realModelCalls: 0`**：本工单未发起任何真实/付费 Codex 或第三方大模型调用；所有 Chrome 实测均通过本地回环受控 NDJSON 夹具回放完成，不代表真实线上模型已签收，也不代表 90 项能力已全量对等。
- **未修改隔离区**：未触碰 `main`、`integration`、其他 worktree、`127.0.0.1:29354`、`elsewhere-ue`、`elsewhere-voxel-holdout-sealed`；未执行 `npm install`、`git push` 或添加 remote。
