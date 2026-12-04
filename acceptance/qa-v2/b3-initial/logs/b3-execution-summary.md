# Elsewhere v2 B3 — 可执行用例实跑报告

- **固定基线 V16**: `d85256827169d3d94e91296aeed10276f79b841f`
- **固定源码 U**: `537c21ccd68c38a714bd0c253504612e204e5a9d`
- **固定参考 R**: `1750eb9f367fd1536390d43899c444d0eb1bb671`
- **运行环境**: `/opt/homebrew/Cellar/bun/1.3.10/bin/bun` (Bun 1.3.10)
- **零违规自检**: 产品改动=否 · 真实模型调用=0 · 触碰 29354=否 · 留出题/凭证=未读 · 原版二进制=未运行

## 一、可执行套件实跑汇总

- **总计执行**: 31 条（**PASS 14** / **FAIL 11**（均为 V16 真实规格差异） / **SKIP(独立阻塞状态) 6**）

| 用例文件 | PASS | FAIL（V16 真实差异） | SKIP（独立阻塞） |
| --- | ---: | ---: | ---: |
| `.runtime-cache/expert-v2-gemini-b3/cases/m1-journey.test.ts` | 1 | 2 | 2 |
| `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-rc02.test.ts` | 1 | 2 | 0 |
| `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-fx05.test.ts` | 1 | 1 | 0 |
| `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-fx02.test.ts` | 2 | 2 | 0 |
| `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-tx03.test.ts` | 1 | 2 | 0 |
| `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-ai03.test.ts` | 3 | 0 | 1 |
| `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-be05.test.ts` | 1 | 1 | 0 |
| `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-wb08-and-blocked.test.ts` | 1 | 1 | 3 |
| `.runtime-cache/expert-v2-gemini-b3/cases/ac90-catalog.test.ts` | 3 | 0 | 0 |

## 二、逐条实跑明细

### `.runtime-cache/expert-v2-gemini-b3/cases/m1-journey.test.ts`
- **PASS**: M1-LOCAL-REUSE: 已跑通的本地键鼠路线 normal-m1.mjs 与基线产物完整可复用（J1/J2-local/J3/J4/J5/J6/J7/J9/J10）
- **FAIL**: M1-J10-LOCAL-GAP [EXPECTED_FAIL_ON_V16]: 计划原句「把门框改成蓝色」在 V16 本地快道当前被拒（仅认「把门刷成蓝色」）
- **FAIL**: M1-J8-LOCAL-GAP [EXPECTED_FAIL_ON_V16]: 计划原句「放个可推的箱子」在 V16 本地快道当前无法识别
- **SKIP**: M1-REAL-MODEL-BRANCH [BLOCKED_NO_REAL_MODEL] 保留 M1 真实模型分支（默认路线 J2/J8/J10 实模规划与未配置显式反馈；B3 禁止调用真实模型，待 K1/C2 实模预算另跑）
- **SKIP**: M1-UNFINISHED-J11-J12 [BLOCKED_NEEDS_BROWSER_E2E] 保留 M1 未完成项（J11 F6 全景朝向/40m/s 平移/24–108° FOV/全输入捕获边界；J12 整段世界编辑导出与跨机逐 tick 重放）

### `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-rc02.test.ts`
- **PASS**: RC-02-BASE: 8,192 占格合法接受，16,385 占格超界拒绝，重叠/断连/重名拒绝
- **FAIL**: RC-02-8193-ACCEPT [EXPECTED_FAIL_ON_V16]: 原版规格允许 8,193 占格，当前 V16 8,192 上限错误拒绝
- **FAIL**: RC-02-16384-ACCEPT [EXPECTED_FAIL_ON_V16]: 原版规格允许满额 16,384 占格（assembly.ts 与 robocraft-runtime.ts 均须接受）

### `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-fx05.test.ts`
- **PASS**: FX-05-TX-CONTRACT: 预览不改 committed、取消零写、提交匹配 previewRevision、非法预设与参数拒绝
- **FAIL**: FX-05-SIX-PRESETS [EXPECTED_FAIL_ON_V16]: 原版 U 六档预设（morning/noon/golden-hour/dusk/night/overcast）须全部存在且可预览

### `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-fx02.test.ts`
- **PASS**: FX-02-SIM-BARRIER-AND-FLOW: 水场低地漫入、高障碍保干、打通低路径后湿润、移除/抽干生效
- **PASS**: FX-02-REJECT-INVALID-INTENTS: 错 kind、未知 sourceRef、深度 < 0.05 m 或 > 15 m 均拒绝
- **FAIL**: FX-02-DEPTH-3M-AND-15M [EXPECTED_FAIL_ON_V16]: 原版 U 支持水深 0.05–15 m（3 m 与 15 m 须接受），V16 仅限 2 m
- **FAIL**: FX-02-RADIUS-1-TO-100M [EXPECTED_FAIL_ON_V16]: 原版 U 支持显式水场半径 1–100 m，V16 白名单缺失 radiusMeters

### `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-tx03.test.ts`
- **PASS**: TX-03-LIFECYCLE: 合法名称保存检查点不增修订、重名拒绝、改造→恢复→撤销恢复完整闭环、玩家占位时拒绝恢复
- **FAIL**: TX-03-REJECT-NON-LCVALIDID [EXPECTED_FAIL_ON_V16]: 原版 U 拒绝含空格/非小写/双连字符/尾连字符的名称（「测试 档」等）
- **FAIL**: TX-03-ACCEPT-41-TO-128-LCVALIDID [EXPECTED_FAIL_ON_V16]: 原版 U 允许 41 字符与 128 字符小写 LCValidId，V16 限 40 字符错误拒绝

### `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-ai03.test.ts`
- **PASS**: AI-03-SOURCE-LIMITS: 常量上限一致（4 张 / 20 MiB / 40M 像素 / 2048 边 / 1 MiB）且拒绝动画与坏图
- **PASS**: AI-03-ANALYZE-ZERO-WRITE-PROTOCOL: 分析模式仅允许只读 image-analysis / clarification，任何世界写入结果必须拒绝
- **PASS**: AI-03-CLIENT-ZERO-WRITE-MOCKED: 客户端在 analyze 模式拦截越权写入回执，且拒绝超 4 张图（零真实模型调用）
- **SKIP**: AI-03-REAL-MODEL-END-TO-END [BLOCKED_NO_REAL_MODEL] 带内嵌指令文字图片在真实模型下「只分析零写→再明确授权建造」（B3 禁止使用真实模型，待 K1/C2 实模预算另跑并比对世界哈希）

### `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-be05.test.ts`
- **PASS**: BE-05-FAULT-ISOLATION: 同场一好一坏规则隔离——坏规则标 fault 且速度归零，好规则继续驱动，替换后恢复
- **FAIL**: BE-05-QUICKJS-CONTRACT [EXPECTED_FAIL_ON_V16]: 原版 U 支持 JS/QuickJS 脚本契约，V16 声明式解释器拒绝标准 JS

### `.runtime-cache/expert-v2-gemini-b3/cases/high-risk-wb08-and-blocked.test.ts`
- **PASS**: WB-08-SANDBOX-RECORDING-BASE: 录制隐藏 HUD、产出合法 WebM EBML 头与含 player/world 来源的 JSONL 行动日志
- **FAIL**: WB-08-U-20FPS-VP8-PRIORITY [EXPECTED_FAIL_ON_V16]: 原版 U 申请 20 fps / VP8 优先 / 8 Mbps，V16 为 30 fps 且 VP9 优先
- **SKIP**: BL-07-FIXED-ASSET-FOUNTAIN [BLOCKED_MISSING_ASSET] 固定私有资产库 gitlink 1ca9e3b0d73597cbd375237a03bd193a404c3a35 本体未检出，无法从真实库检索/放置喷泉并核对网格、贴图与稳定部件 key
- **SKIP**: WB-07-LIBRARY-DISASSEMBLE-REMOUNT [BLOCKED_MISSING_ASSET] 固定私有资产库 gitlink 1ca9e3b0d73597cbd375237a03bd193a404c3a35 本体缺失，拆件 token 与 SDK 独立实例校验无法在真实库资产上完成
- **SKIP**: WB-09-LEGACY-INJECTION-BOUNDARY [BLOCKED_DEPLOY_BOUNDARY] 原版 /api/say 默认送 MIMI inbox；0.08x 慢动作与 flood-town 排除快道仅在显式注入 legacy handler 时存在，需按部署口径分别验默认断连/排队与注入时钟边界

### `.runtime-cache/expert-v2-gemini-b3/cases/ac90-catalog.test.ts`
- **PASS**: AC90-COMPLETENESS: 90 项规格无重无漏、排除 AI-02 且 13 组计数严格对齐 B2
- **PASS**: AC90-FIELDS-AND-PATHS: 每项均有独立正常入口、预期/实际输出路径、U 源码锚点与负例
- **PASS**: AC90-EXECUTABLE-FILES-EXIST: 已标记可执行的用例文件在磁盘上真实存在，缺资产/部署边界保持独立状态

## 三、90 项规格就绪度与 V16 状态分层

- **总计**: 90 项（不含范围外的 AC-AI-02）
- **已写且能跑（EXECUTABLE_TS）**: 10 项
- **已复用基线脚本可跑（EXECUTABLE_BROWSER_REUSE）**: 3 项
- **规格建议（SPEC_PROPOSAL，已配独立 case/入口/预期与实际路径）**: 77 项

| V16 状态分类 | 数量 | 说明 |
| --- | ---: | --- |
| `PASS` | 4 | 已实跑或复用基线通过当前已覆子规格 |
| `FAIL` | 6 | 当前 V16 实现与原版 U 存在确定差异，实跑真实失败 |
| `BLOCKED_MISSING_ASSET` | 2 | 缺固定资产库 gitlink 本体（BL-07 / WB-07） |
| `BLOCKED_NO_REAL_MODEL` | 5 | 需真实模型调用（B3 禁用实模） |
| `BLOCKED_NEEDS_BROWSER_E2E` | 21 | 需独立浏览器 WebGPU 键鼠/录屏/跨机重放 |
| `BLOCKED_DEPLOY_BOUNDARY` | 3 | 取决于部署/注入或原版源码不足口径（WB-09 / RC-11 / RC-12） |
| `SPEC_PROPOSAL` | 49 | 已按 B2 拆出独立 case、入口与路径，待转自动执行脚本 |

