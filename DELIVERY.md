# WO-5 交付报告 · 真 8 通道离线重渲导出 + `live-8ch` 下线 + 90 项 M1→M4 B3 实证与独立 QA 签收单 A

## 1. 基线身份与门禁状态

- **工单**：`WO-5`（十分钟真 8 通道离线重渲验证、伪常量 `live-8ch` 原型下线、90 项 AC M1→M4 普通入口 B3 实测取证与独立非作者 QA 签收单 A）
- **工作树与分支**：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac` · `wo/5-export-90ac`
- **基线 `BASELINE.sha`**：`7cbdf9af15cc3708acd48671a92dacde28dc6dd5`
- **本单提交链 SHA**：
  - 冻结候选 `M_RC1`（`live-8ch` 伪常量原型下线）：`5f786281209102d51b0855a56f8ce81830de6f56`
  - 10 分钟 8 通道录制工具 + `replay-loopback` `/runtime/` 挂载修复 + 90 项 B3 实测证据：`a6d2db670c3468ff2695c4987af2f098a3422bd0`
  - 独立非作者 QA 签收单 A（90 份 `diff.json` + `verdict.md`）+ 总账重建 + 本交付报告：追加为当前最新 `HEAD`
- **原版只读源码规格基线 SHA**：`537c21ccd68c38a714bd0c253504612e204e5a9d`（`/Users/maoruibin/extensions/github/elsewhere-ue/` 只读核验可解析为 `commit`）
- **固定 ForgeaX SDK**：`0.0.0-dev.aca315b7e93a` · SHA-256 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`
- **提交树洁净状态**：`trackedClean=true`（无 `.build/`、`pnpm-lock.yaml` 等未跟踪残留）
- **真实/付费模型调用数**：`realModelCalls: 0`（严格 0 付费调用，`server/mimi-sidecar/ledger.ts` 历史 18 笔待对账种子 0 修改）

---

## 2. 变更边界与文件 SHA-256 清单

> 本单未修改任何 `src/contracts/*` 契约文件，未触碰 `server/mimi-sidecar/ledger.ts`。

| 状态 | 文件路径 | SHA-256 | 说明 |
| --- | --- | --- | --- |
| M | `game.mjs` | `8d2ce8105cf7b579cb905cd9398e1b2a2725598077267c705c1d4b47c1a9325b` | 停用伪常量 `live-8ch` 原型（移除 `sampleLive8ChannelTick` 常数填充路径，运行时拒绝启动并返回 `deprecated: true, nonAuthoritativePseudoConstant: true, status: "disabled", usagePolicy: "internal-evaluation-only", legalReview: "pending-D29"`） |
| M | `index.html` | `dac1fd3603176c8ee314254a422c947666c878aaa9249222d7b3c849e536d878` | UI 禁用 `live-8ch` 按钮并标注停用说明，指引使用离线权威管线 `tools/batch/replay-world-to-webdataset.ts` |
| M | `game-player-entry.test.ts` | `65395ffbcc29220945bea7bb4b9dce957c61d5b0f20d8254dd1e6c0895ebc399` | 新增 `live-8ch` 停用与非权威伪常量拒绝单测守卫 |
| M | `tools/batch/replay-loopback.ts` | `d9266d9f86410d1b8fe67aee93a0f0adffadd5abf1c43a30193cc66323ae9134` | 修复离线重放回环服务器 `/runtime/` 静态挂载路径，保障离线 WebGPU 重渲与 EWPS 校验正常加载 |
| A | `tools/batch/record-wo5-10min-episode.ts` | `8942df16ebea36c6980decd31cf8d499bb1cf0212a2b62055a38f727a41120fb` | WO-5 10 分钟（36,000 固定步）普通 Chrome 录制与双次 36,001 哈希重放核验脚本 |
| A | `tools/parity/run-b3-batches.ts` | `b89d6ba78d8fcd35c04127b6104958d0aef63ecece6070550721949ae292ee59` | 90 项 AC M1→M4 普通 Chrome B3 批量实测与摘要校验脚本（`realModelCalls: 0`） |
| M | `tools/parity/report/generate.ts` | `cf714f958b7849181aa61f4443a97e45b804cab4527caa15556244c6f2d1fc67` | 解析 `diff.json` 并在 `index.html` 中严格分列签收单 A（源码规格）与签收单 B（UE 实机对照）及受控回放边界 |
| M | `acceptance/report/ac-90-ledger.json` | `d7d2328529596d2bd21600c119ed8703a15e10121881daae0c3638fb482ec2dd` | 重建 90 项 AC 结构化总账（`signoffAPassed: 90`, `signoffBPendingUeLiveBench: 90`, `controlledReplayPendingA6: 6`, `missingCount: 0`） |
| M | `acceptance/report/coverage-evidence.json` | `77dc0037636f1b6e6c0b74d30c15b935a250bfd7b8f1dcc96ea2e7621babc54f` | 重建 90 项覆盖证据索引（指向 `M_RC1/5f786281` 标准 B3 媒体与读回） |
| M | `acceptance/report/index.html` | `88fdc66020d7f9cfad46ee38f970a9271f537cb31c2c8dfb23bad4ddf75812e6` | `tools/parity/report/generate.ts` 重建的暗色 90 项总账 HTML 页面 |
| M | `docs/reports/AC-90-ledger.md` | `71da28f96b35c74c1427f86bedbb32be41bc5eb7b97e24cb3a8fe76ce60d1553` | 更新 90 项 AC 独立 QA 签收单 A / B 分列台账文档 |
| A/M | `acceptance/parity/AC-*/{voxel/*,diff.json,verdict.md}`（90 目录，排除 `AC-AI-02`） | 逐项媒体 SHA-256 见各目录 `voxel/readback.json` | 90 项 M1→M4 B3 实测媒体（324 张 PNG + `AC-WB-08` WebM/JSONL）及 90 份独立非作者 QA 签收单 A `diff.json` / `verdict.md` |

---

## 3. 专项实测明细与原始证据路径

### 3.1 `live-8ch` 伪常量原型下线（`5f786281209102d51b0855a56f8ce81830de6f56`）
- 移除 `game.mjs` 中以伪常量填充 `depthMeters` / `normalXyz` / `instanceIds` / `semanticIds` 的 `sampleLive8ChannelTick` 路径；
- `index.html` 禁用相关按钮并明确提示停用原因与离线权威管线 `tools/batch/replay-world-to-webdataset.ts`；
- 运行时与 UI 均返回 `deprecated: true`、`nonAuthoritativePseudoConstant: true`、`status: "disabled"`、`usagePolicy: "internal-evaluation-only"`、`legalReview: "pending-D29"`；
- `game-player-entry.test.ts` 与 `AC-AI-04` B3 读回均独立验证停用状态。

### 3.2 10 分钟 36,000 步录制、双次重放与真 8 通道离线重渲导出
- **36,000 步录制（10 分钟 60 Hz 固定步）**：
  - 冻结候选：`5f786281209102d51b0855a56f8ce81830de6f56`（`trackedClean: true`，Chrome `158.0.8127.108`，`realModelCalls: 0`）；
  - 录制窗口：`firstTick: 17` → `endTick: 36016`（36,000 步，`wallMs: 601209`）；
  - 覆盖完整施工重绑提交（`admittedTick: 292`, `worldRevision: 1`, `constructionPresentations: 2`）与第 2 轮取消零写入（`turn2CancelReceived: true`, `pageErrors: []`）；
  - **双次权威世界重放 36,001 / 36,001 哈希严格一致**：`doubleReplayExactMatch: true`（`simTick 16`: `82ed967885821658b12250217a88b318da5a2e3939d2d3bc92d2afe58dfe3a3e` → `simTick 36016`: `ec0d7246d1be3be2235c96b48d541e95db8fa079652c9c36281686ca9799f823`）；
  - **EWPS v1 36,001 步双次 Rapier 离线重放一致**：`status: "verified"`, `comparedTicks: 36001`, `sourcePoseSha256: 86abafde83c5674273f55fcc0767540c8e8b937f9ef67bf877fdc5001d409ca5`, `proofSha256: e914b6d98ee64b14f48088aeee2fa1e5fdb4d5d3e15ca230a222020a3d60a333`；
  - **`--verify-only` 全通过**：`hashesVerified: 36001`, `frameCount: 18000`（`firstSampleTick: 18` → `lastSampleTick: 36016`）。
- **实机真 8 通道 WebDataset 导出（6 分片 / 192 帧 720p30）**：
  - 导出范围：`firstSampleTick: 18` → `lastSampleTick: 400`，共 **192 帧**、**6 个完整分片**（`shard-000000.tar` ～ `shard-000005.tar`，每分片 32 帧），覆盖重绑提交与取消轮，零常数填充（`profile: "native-scene-geometry"`，`structureSurfaceIdentity: "chunk"`）；
  - 实测耗时：`135,910.77 ms`（均摊 `707.87 ms/帧`）；
  - **18,000 帧全量导出实测耗时估算**：按实测 `0.708 s/帧` 推算，18,000 帧全量离线重渲约需 **~3.0–3.5 小时**（约 3.54 小时）；
  - 许可与合规标记：严格保留 `internal-evaluation-only` 与 `legalReview: pending-D29`。
- **绝对证据路径**：
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/.runtime-cache/wo-5-export-8ch/episode/recording-readback.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/.runtime-cache/wo-5-export-8ch/episode/world-episode.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/.runtime-cache/wo-5-export-8ch/episode/player-state.ewps`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/.runtime-cache/wo-5-export-8ch/episode/construction-trace.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/.runtime-cache/wo-5-export-8ch/verify-only.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/.runtime-cache/wo-5-export-8ch/export-192f.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/.runtime-cache/wo-5-export-8ch/webdataset-192f-6shards/index.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/.runtime-cache/wo-5-export-8ch/webdataset-192f-6shards/shard-000000.tar` ～ `shard-000005.tar`

### 3.3 90 项 M1→M4 B3 实证与独立非作者 QA 签收单 A
- **范围与分组**：90 项（原 91 项排除语音 `AC-AI-02`），按阶段分布 `M1: 17`、`M2: 41`、`M3: 31`、`M4: 1`；
- **全量自动化核验结果**：
  - 90/90 目录 `original/source.json`（`lockedOriginalSha: 537c21ccd68c38a714bd0c253504612e204e5a9d`）、`voxel/readback.json`、`voxel/candidate.json` 齐套且 0 报错；
  - 90/90 目录 `candidateId/gameSha === 5f786281209102d51b0855a56f8ce81830de6f56`、`trackedClean === true`、`realModelCalls === 0`、`sdkDigest` 全一致；
  - 324 张 B3 PNG（含每项 `b3-01-before.png`, `b3-02-during.png`, `b3-03-after.png` 及动态项 `b3-04-motion.png`）全部非空、PNG 魔数合法且字节数与 SHA-256 与 `mediaDigests` 100% 匹配；
  - `AC-WB-08` 另含合法可解码 `b3-wb08-clean.webm`（EBML 头合法，74 帧 VP8 2.467 s）与 `b3-wb08-actions.jsonl`（6 条合法 JSONL 动作事件）。
- **独立非作者 QA 签收统计（A / B 严格分列）**：
  - **签收单 A（源码规格对等）**：**90 / 90 `passed`**（其中 84 项为普通入口 B3 实测对照原版只读源码规格 `537c21c`；6 项受控协议回放项 `AC-AI-01, AC-AI-03, AC-AI-04, AC-AI-05, AC-AI-06, AC-BL-02` 明确标注「签收单 A 已在受控协议回放路径验证，真实订阅模型调用为 0（待 A6 业主授权）」）；
  - **签收单 B（`UE-LIVE-BENCH` 原版 UE 5.8 实机对照）**：**0 / 90 已签 · 90 / 90 `pending-UE-live-bench`**（绝不与签收单 A 混签）。
- **总账与报告绝对路径**：
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/acceptance/report/index.html`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/acceptance/report/ac-90-ledger.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/acceptance/report/coverage-evidence.json`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/docs/reports/AC-90-ledger.md`
  - `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/acceptance/parity/AC-*/{diff.json,verdict.md,voxel/readback.json,voxel/candidate.json}`

### 3.4 薄链 5 关正式门禁（不带 `--allow-dirty`）
- **命令**：`node tools/build/verify-thin-chain-gate.ts`（在干净提交后执行，强制 `trackedClean=true`，退出码 `0`）
- **证据路径**：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/wo-5-export-90ac/.runtime-cache/thin-chain-gate-out/readback.json`

---

## 4. 未测项与外部签收边界诚实披露

1. **真实/付费外部模型调用（A6 待业主授权）**：全程 `realModelCalls: 0`（`server/mimi-sidecar/ledger.ts` 18 笔历史待对账种子 0 修改）。涉及真实外部模型调用的 6 项能力（`AC-AI-01, AC-AI-03, AC-AI-04, AC-AI-05, AC-AI-06, AC-BL-02`）的签收单 A 仅在受控协议回放路径验证，真实订阅模型调用保持 `pending-A6-live-model`。
2. **签收单 B（`UE-LIVE-BENCH` 原版 UE 5.8 实机对照）**：90 项均保持 `pending-UE-live-bench`，未在本单伪造或混签原版 UE 5.8 实机截图/视频，正式 A+B 双单「对等」留待外部实机配对完成后另行签发。
3. **10 分钟 18,000 帧全量 8 通道离线重渲**：已完成 36,000 步完整录制、36,001/36,001 哈希双次重放、EWPS 36,001 步双次 Rapier 重放、`--verify-only` 全量校验与 6 分片 192 帧真 8 通道 WebDataset 实机导出；完整 18,000 帧重渲按实测帧率预计耗时 ~3.0–3.5 小时，留作批处理长跑执行。
4. **D-29 法律评审与使用范围**：真 8 通道离线导出 manifest 固定保留 `internal-evaluation-only` 与 `legalReview: pending-D29`，未经 D-29 法律评审不得外发。
