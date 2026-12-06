# Elsewhere 体素版 · 薄链工程标准与开发 Agent 交付门禁（v1.0）

**生效基线**：`wo/thin-chain`（源自 `integration` @ `a0760173ed5d8a51e3c02e3a748aedc558effc54`，固定 ForgeaX SDK SHA-256 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`）。
**适用范围**：`WO-2`（驿站楼梯与室内镜头）、`WO-3`（V16 视觉/简洁 UI + 自主运动/推箱/蓝石）、`WO-4`（常驻 Codex + D4 暂定框 + D6 双标签锁）、`WO-5`（十分钟真 8 通道导出 + 90 项 C1/B3 逐项清零）及所有后续工单。与旧工单碎片说明冲突时，**以本标准 + `docs/dispatch/ARCHITECTURE.md` + `docs/dispatch/COMMON.md` 为准**。

---

## 一、六条不可违背的薄链架构铁律（机器检验）

1. **单一冻结基线（禁止跨未合流分支派单）**
   - 任何新工单必须直接从最新通过门禁的 `integration`（合入本薄链后）切出独立 worktree；严禁以旧快照（如 `e8d58cf`、`5207a7f`、`d852568`）作为工作基线。
   - 历史资产（如 `8386a86` 的 5 个纯楼梯文件、`d852568` 的人形/阴影/运动叶片）只能以**增量移植到当前统一基线**的方式复用，禁止整文件回滚 `game.mjs` 或 `scene.mjs`。

2. **单一回合所有权 & 零死代码**
   - `game-construction-turn.ts` 中的 `createConstructionTurnController` 是施工回合（`requestId` → 早期粗框 → 权威重绑 → 施工生长 → 接纳/取消/失败）的**唯一状态所有者**。
   - 严禁在 `game.mjs` 重新引入分散的 `activeConstruction`/`earlyConstruction` 平行闭包标志，严禁新增未被运行时调用的“仅单测协调器”（`game-construction-thin-chain.test.ts` 已加静态守卫）。

3. **单次放置权威（严禁二次 `placeModelStructure` 漂移）**
   - `submit()` 中每回合**最多调用一次** `storedStructures.placeModelStructure(...)`（`game-construction-thin-chain.test.ts` 强制断言调用数为 `1`）。
   - 施工演出结束后提交前，只能调用非变更安全守卫 `verifyCompiledStructureClearance(...)` 核验玩家是否走入占位；若冲突则安全拒绝（0 写档 + 清屏重绘），**严禁重新放置偏移锚点或几何**，否则会破坏与录制轨的 `checkCommittedGeometry` 一致性。

4. **施工录制 v2 不可变分段契约（`src/contracts/construction-presentation.ts`）**
   - 只要早期粗框与最终权威方案在 `anchorMeters`、`planId`、`bounds`、`modules`（数量/ID/顺序/依赖）上存在任何差异，必须走 `bindAuthoritativePreview(...)` → `episode.rebind(...)`。
   - 重绑前所有已录 tick 永久锁定在 `segment[0]`（保留原锚点/宽度/模块表），重绑后从 `lastTick + 1` 无缝开启 `segment[1]`，单调继承 `skipped`，保持同一 `requestId` 与唯一一次世界提交。
   - 严禁在 `activeInputEpisode?.construction` 活跃时跳过早期粗框录制（`recordEpisode: !activeInputEpisode?.construction` 为明确禁区）。
   - 解码器 `decodeConstructionPresentationTrace` 与离线播放器 `createConstructionPresentationReplay` 同时兼容 `schemaVersion: 1`（无重绑单段）与 `schemaVersion: 2`（多段重绑/早粗框）。

5. **单源规划与材质协议（流式与终态严格同源）**
   - `src/command/planner/protocol.ts`（`openCreationMaterials`）、`structure-candidate.ts`（`readLggCoarsePlan`、`readLggModule`、`cutout`/`cutouts[]`）、`structure-stream.ts`、`src/content/internal/grid-lgg.ts`、`server/mimi-sidecar/output-format.ts` 共享同一份合法材质与开口校验。
   - 非法材质（如 `"blue"`、`"foreign"`、`"unsupported"`）必须在流式与终态双侧 fail-closed 拒绝，**严禁静默降级为 `"stone"`**。
   - 模板扩展（如 `WO-3` 的 `pony-v1/v2`、`bird-v1`、`aircraft-v1`）通过 `createStructureStreamParser({ allowTemplatePreview: true, expandTemplate })` 注入，严禁另起第二套流式 JSON 解析器。

6. **终态零残影清理铁律**
   - 任何回合退出（`committed` / `cancelled` / `failed` / 异常抛错）都必须经 `constructionTurns.terminate(...)` 收口：关闭所有视觉与采集 lease、关闭 presenter handle、闭合录制器保留取消前粗框 tick、隐藏 `#construction-controls` 并清空 `#construction-status`（杜绝残留“施工范围已显示”）、并在非提交终态强制 `await scene.renderCommitted(); refresh()`（杜绝取消残影）。

---

## 二、开发 Agent 强制验收标准（不通过即不准交付或合流）

任何开发 Agent 在写入 `DELIVERY.md` 或申请合入 `integration` 前，必须以 **0 真实/付费模型调用** 在本工作树执行一键标准门禁并全部退出码为 `0`：

```bash
# 本地开发提交前预检（允许未提交脏树）：
node tools/build/verify-thin-chain-gate.ts --allow-dirty

# 提交干净 commit 后正式交付与合流门禁（强制 trackedClean=true）：
node tools/build/verify-thin-chain-gate.ts
```

该门禁强制串行校验 5 关：
1. **SDK 防伪**：`node tools/build/verify-sdk.ts`（固定 ForgeaX `0.0.0-dev.aca315b7e93a` SHA-256 与 6 个 WASM + Rapier SIMD 摘要全匹配）。
2. **全量类型检查**：`./node_modules/.bin/tsc --noEmit`（0 错误）。
3. **生产暂存构建**：`node tools/build/stage.ts`（生成 `candidate-manifest.json`，正式交付必须 `trackedClean: true`）。
4. **全量单测 + Vitest + 架构边界**：`npm test`（含 585+ 项 Node 测试、薄链反例与守卫测试、Vitest、AST 模块边界与 `@deterministic` 扫描）。
5. **真实 Chrome WebGPU 普通玩家入口端到端门禁**：`browser-acceptance.thin-chain.ts`（0 真实调用，实测：发送清输入立即回执 → 流式早粗框 → 等待期间 W 移动且固定步推进 → 跨锚点/模块数/ID/多开口蓝石原子重绑单次提交 → 取消轮零写入 + UI 复位 + 画布重绘零残影 → 非法材质 fail-closed → 普通刷新持久化）。

### 交付文档 `DELIVERY.md` 必填字段（缺一项即退单）
1. **基线身份**：`BASELINE.sha`、本单提交 SHA、固定 SDK SHA-256、`trackedClean` 状态。
2. **变更边界**：完整新增/修改文件列表与 SHA-256；若修改 `src/contracts/*`，须先附 `docs/contract-requests/<单号>-<序号>.md` 并更新 `src/contracts/CHANGELOG.md`。
3. **命令与原始证据**：实际执行的命令、退出码、`.runtime-cache/thin-chain-gate-out/readback.json` 及本单专项普通 Chrome 读回与截图路径。
4. **未测项诚实披露**：明确列出任何未跑项（例如真实订阅调用必须明确记为 `0`），严禁将模块单测或夹具结果写成“真实模型已签收”或“90 项已对等”。

---

## 三、外部依赖边界与绝对禁区

- **0 真实模型调用**：所有开发 Agent 工单（`WO-2`～`WO-5` 编码与夹具阶段）严禁发起任何付费/真实 Codex 调用，严禁修改 `server/mimi-sidecar/ledger.ts` 中的 18 次历史待对账种子。
- **隔离禁区**：严禁读取 `/Users/maoruibin/extensions/github/elsewhere-voxel-holdout-sealed/`；严禁修改 `main`、`elsewhere-ue`、试玩目录（`29354`）、用户存档、凭证；严禁 `git push` 或添加 remote。
- **视频导出边界（D-29）**：真 8 通道数据以离线 `tools/batch/replay-world-to-webdataset.ts` 为准，manifest 固定保留 `internal-evaluation-only` 与 `legalReview: pending-D29`，不得把 `game.mjs` 的伪常量 `live-8ch` 作为 8 通道交付。
