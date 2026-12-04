# Elsewhere v2 B3 — 90 项规格转可执行用例交付总索引

- **固定基线 V16**: `d85256827169d3d94e91296aeed10276f79b841f`
- **固定源码 U**: `537c21ccd68c38a714bd0c253504612e204e5a9d`
- **固定参考 R**: `1750eb9f367fd1536390d43899c444d0eb1bb671`
- **唯一写入目录**: `H/.runtime-cache/expert-v2-gemini-b3/`（零产品源码改动、未合入、零真实模型调用、未触碰 29354/用户数据/留出题/凭证/原版二进制）

## 一、一键实跑命令

```bash
# 运行全部 9 份可执行 TypeScript 套件并生成 JSON / Markdown 报告
bun ./.runtime-cache/expert-v2-gemini-b3/runners/run-all.ts

# 复用已跑通的 M1 本地键鼠路线（dry-run 查看隔离参数，绝不碰 29354）
bun ./.runtime-cache/expert-v2-gemini-b3/runners/run-m1-local.ts --stage <隔离V16产物目录> --dry-run
```

## 二、目录结构

- `STARTED.md` — 首批真实落盘的启动标记与边界声明
- `harness/status.ts` — 严格状态分层（`PASS` / `FAIL` / `BLOCKED_MISSING_ASSET` / `BLOCKED_NO_REAL_MODEL` / `BLOCKED_NEEDS_BROWSER_E2E` / `BLOCKED_DEPLOY_BOUNDARY` / `SPEC_PROPOSAL`）
- `harness/fake-idb.ts` — 内存级 IndexedDB + Web Locks 隔离夹具（供 TX-03 不触碰真实用户存储）
- `runners/run-m1-local.ts` — 复用 `acceptance/baseline/2026-12-05-d852568-continuation/m1-browser-visible-chat-locator/normal-m1.mjs` 的 TS 启动包装器（`--text-build` + `EW_PROBE_PORT=0`）
- `runners/run-all.ts` — 全套 TS 用例运行器与报告生成器
- `catalog/ac90-registry.ts` — 按 B2 覆盖全部 90 项规格（排除 AI-02）的独立 case、正常入口、预期/实际输出路径、U 源码锚点与负例注册表
- `reports/b3-execution-summary.json` / `reports/b3-execution-summary.md` — 实跑机器可读与人类可读汇总报告

## 三、已写且能跑 vs 仍是规格建议

### A. 已写且能跑（9 份 TypeScript 测试文件，共 31 条实跑用例：PASS 14 / FAIL 11 / SKIP 6）

1. **`cases/m1-journey.test.ts`**（M1 J1–J12，覆盖 AC-BL-06 / AC-TX-02 / AC-TX-04 基线复用）
   - **PASS (1)**: 校验 `normal-m1.mjs` 与基线产物（退出码 0、零 pageerror、单源、修订 `0→1→1→2→2→2→3→3→4`、同原件 `house-1`、登二楼 `y>2.6`、8 张截图完整）
   - **FAIL (2)**: `M1-J10-LOCAL-GAP`（V16 本地快道拒绝计划原句「把门框改成蓝色」，仅认「把门刷成蓝色」）、`M1-J8-LOCAL-GAP`（本地快道不识别「放个可推的箱子」）
   - **SKIP (2)**: `M1-REAL-MODEL-BRANCH`（`BLOCKED_NO_REAL_MODEL`）、`M1-UNFINISHED-J11-J12`（`BLOCKED_NEEDS_BROWSER_E2E`）
2. **`cases/high-risk-rc02.test.ts`**（AC-RC-02）
   - **PASS (1)**: 8,192 占格合法、16,385 越界拒绝、重叠/断连拒绝
   - **FAIL (2)**: 8,193 与 16,384 满额占格被 V16 `assembly.ts` / `robocraft-runtime.ts` 的 8,192 上限错误拒绝
3. **`cases/high-risk-fx05.test.ts`**（AC-FX-05）
   - **PASS (1)**: 预览不改 committed、取消零写、提交匹配 previewRevision、非法预设与曝光/雾密越界拒绝
   - **FAIL (1)**: V16 仅 5 档（`daylight/golden-hour/night/dense-fog/capture-neutral`），缺少原版 U 的 `morning/noon/dusk/overcast`
4. **`cases/high-risk-fx02.test.ts`**（AC-FX-02）
   - **PASS (2)**: 水场高障碍保干/打通低路径漫流、错 kind/未知 ID/越界深度拒绝
   - **FAIL (2)**: V16 `water-candidate.ts` 拒绝 3.0 m 与 15.0 m 深度（上限硬编码 2 m），且白名单缺失 `radiusMeters`（原版 1–100 m）
5. **`cases/high-risk-tx03.test.ts`**（AC-TX-03）
   - **PASS (1)**: 保存不增修订、重名拒、玩家占房拒恢复、安全恢复与撤销恢复闭环
   - **FAIL (2)**: V16 `world-store.ts` 错误接受不符合 U `LCValidId` 的 `「测试 档」/bad--name/trailing-/UpperStart`，且错误拒绝 41/128 字符合法小写 ID（上限硬编码 40）
6. **`cases/high-risk-ai03.test.ts`**（AC-AI-03）
   - **PASS (3)**: 4 张/20 MiB/40Mpx/2048 边/1 MiB 上限与 APNG/动画 WebP/GIF 拒绝、`analyze` 模式协议与客户端零写拦截（mock fetch 零实模）
   - **SKIP (1)**: `AI-03-REAL-MODEL-END-TO-END`（`BLOCKED_NO_REAL_MODEL`）
7. **`cases/high-risk-be05.test.ts`**（AC-BE-05）
   - **PASS (1)**: 同场一好一坏规则故障隔离与替换恢复
   - **FAIL (1)**: V16 声明式 `script-rule` 拒绝原版 U JS/QuickJS 脚本契约
8. **`cases/high-risk-wb08-and-blocked.test.ts`**（AC-WB-08 / AC-BL-07 / AC-WB-07 / AC-WB-09）
   - **PASS (1)**: Web 沙盒录制隐藏 HUD、合法 WebM EBML 头与 player/world JSONL 日志
   - **FAIL (1)**: `game.mjs` 使用 30 fps / VP9 优先而非原版 U `captureStream(20)` / VP8 优先
   - **SKIP (3)**: `AC-BL-07`（`BLOCKED_MISSING_ASSET`）、`AC-WB-07`（`BLOCKED_MISSING_ASSET`）、`AC-WB-09`（`BLOCKED_DEPLOY_BOUNDARY`）
9. **`cases/ac90-catalog.test.ts`**（全量 90 项注册表完整性校验）
   - **PASS (3)**: 90 项无重无漏且排除 AI-02、13 组计数对齐 B2、每项入口与预期/实际路径唯一、可执行文件真实存在

### B. 仍是规格建议（77 项，全部登记在 `catalog/ac90-registry.ts`）

- 均已按 B2 分配独立 Case ID、正常入口、`reports/expected/<id>.expected.json`、`reports/actual/<id>.actual.json`、固定源码 U 行号与负例约束，并细分状态：
  - `BLOCKED_NO_REAL_MODEL`: 5 项（AC-AI-01/04/06、AC-BL-01/02）
  - `BLOCKED_NEEDS_BROWSER_E2E`: 21 项（PL-01..03、AI-05、BL-04、QS-06、PH-01、FX-06、DY-02/03、CA-02..06、RC-03/05/07/08/09、WB-05）
  - `BLOCKED_DEPLOY_BOUNDARY`: 2 项规格建议 + 1 项可执行跳过（RC-11/12 源码不足、WB-09 注入边界）
  - `SPEC_PROPOSAL`: 49 项（待后续按里程碑逐批转为自动化 TypeScript 或浏览器驱动用例）
