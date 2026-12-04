# K0-Q R2 缩小复修交付报告

- **固定基线**：`d85256827169d3d94e91296aeed10276f79b841f`（V16）
- **固定 SDK**：`070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`
- **唯一输出目录**：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q-r2/`
- **针对 R1 的补丁**：`patches/k0-q-r2-orchestrator.patch`（SHA-256: `5f17cf1334f43b2b5b7e9a4b21eee9829f5d8db699717a116bbaaef4cc79113d`，已对 R1 副本逐字节验证干净应用）
- **边界声明**：未重做 R1 已通过的 A7/A8 浏览器动作；未改动产品源码、R1 目录、原版脚本、固定 SDK、用户存档或端口 29354；不读凭证与留出题，真实模型调用 `0`。

## 一、三项精确改动说明（仅改 `run-k0-q-suite.ts`）

1. **产物身份防假红（`validateStepEvidence` + `classifyOrchestratorStep`）**
   - 不再凭 `{outcome: 'FAIL', injectionVerified: true}` 放行。每步核验 `evidenceKind`、`gateId`/`taskId`、`genuineModelCalls === 0` 及完整 `artifactIdentity`（`artifactMode`、固定 `baseCandidateSha`/`baseSdkDigest`、`baseStageManifestSha256`、`baseGameMjsSha256`、`deliveredGameMjsSha256`、`isModifiedDelivery`、`appliedTransformations`）。
   - `pure` 步骤强制 `isModifiedDelivery === false`、零变换且入口哈希未变；G1 校验 Web Locks 包装精确模式（`enable-weblock-queue-auto-enter` / `force-weblock-ifAvailable-failfast`）、`tabBAfterRelease.wrapperHits >= 1`、入口字节未变及 `autoEntered`/固定步读回；G2 校验 `/chunks/*.js` 唯一匹配（`matchCount === 1`）、`beforeSha256 !== afterSha256` 及 ROI 残影/固定步读回；G3 校验 `/game.mjs` 唯一匹配、`beforeSha256 === baseGameMjsSha256`、`afterSha256 === deliveredGameMjsSha256`、单 POST、真实固定步 `>= 120` 及重开持久化读回。
   - 每步执行前清理旧证据与 `a7-calibration-samples.jsonl`，校验证据文件 `mtime` 新鲜度，增加子进程超时（`--step-timeout-ms`，默认 `120000` ms，超时报 `PROCESS_TIMEOUT`）。
   - 先比对子进程原始退出码，再做身份与读回校验，彻底修复 R1 中 `INJECTION_NOT_VERIFIED` 被覆盖成 `EXIT_CODE_MISMATCH_GOT_2_EXPECTED_2` 的问题。

2. **A7 非默认样本数透传与回读（`parseA7SamplesArg` + `buildSuiteSteps` + `validateStepEvidence`）**
   - 编排器 `--a7-samples=N`（默认 `3`，范围 `1..30`）显式转为子脚本参数 `--samples=N`。
   - 强制回读 `parsedJson.samples === N`（PASS 时同时校验 `successful === N` 且 `maxDeltaFrames60Hz <= 2`），数量不符记 `ERROR`（`A7_SAMPLE_COUNT_MISMATCH`）；A7 超容限记行为 `FAIL` 并在顶层返回退出码 `2`。

3. **诊断模式与产品门禁独立预期及退出规则（`--suite-mode=diagnostic|product` + `evaluateSuiteVerdict`）**
   - **诊断模式（`--suite-mode=diagnostic`，默认，8 项）**：预期 A7=`PASS`、G1 绿对照=`PASS`、G1/G2/G3 三个真实回种=`FAIL`，纯 V16 三项独立记录状态。若 A7 转红、对照转红或回种转绿，顶层返回 `suiteOutcome: 'FAIL'`（退出码 `2`），不归类为 `ERROR`/崩溃。
   - **产品门禁模式（`--suite-mode=product`，4 项纯输入：`a8-gate1/2/3-pure` + `a7-calibration`）**：要求全部 4 项均为 `PASS`；纯 V16 产品红使顶层返回 `suiteOutcome: 'FAIL'`（退出码 `2`）。
   - 顶层退出码严格分列：`0`=`PASS`、`2`=`FAIL`（行为失败或诊断预期不符）、`3`=`NOT_RUN`、`4`=`ERROR`。

## 二、专门正负例与真实 R1 证据回放结果

- 执行命令：`node --experimental-transform-types --test q-r2-contract.test.ts` -> **4/4 PASS**（0 失败，真实模型调用 0）：
  1. 防假红负例：缺身份（`MISSING_ARTIFACT_IDENTITY`）、未命中注入保留原根因（`INJECTION_NOT_VERIFIED`）、旧文件（`STALE_EVIDENCE_JSON`）、超时（`PROCESS_TIMEOUT`）、异源 gateId（`FOREIGN_GATE_ID`）、G2 前后 SHA 相同、G3 错误变更目标全部归 `ERROR`，合法 G1/G2/G3 回种归行为 `FAIL`。
  2. A7 样本透传：`N=1` 与 `N=7` 精确生成 `--samples=1` / `--samples=7`，回读数不符归 `ERROR`，A7 行为红使顶层退出 `2`。
  3. 模式与退出码：覆盖诊断正常 `0`、诊断对照红 `2`、诊断回种绿 `2`、产品纯 V16 红 `2`、产品全绿 `0`。
  4. **真实 R1 归档回放**：直接加载 `H/acceptance/qa-v2/q-r1/run/` 的 8 份真实无头 Chrome 证据，`diagnostic` 模式全部通过严格身份校验并得 `PASS (exit 0)`，`product` 模式得 `FAIL (exit 2)`（3 项纯 V16 产品红）。

## 三、直接运行命令

```bash
# 1) 零成本单元正负例与真实 R1 证据回放
node --experimental-transform-types --test \
  /Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q-r2/q-r2-contract.test.ts

# 2) 诊断模式（固定 stage，自定义 A7 样本数，如 N=1 或 N=7）
node --experimental-transform-types \
  /Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q-r2/run-k0-q-suite.ts \
  <V16_STAGE_DIR> <NEW_OUTPUT_DIR> --suite-mode=diagnostic --a7-samples=3

# 3) 产品门禁模式（纯 V16 应退出 2）
node --experimental-transform-types \
  /Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q-r2/run-k0-q-suite.ts \
  <V16_STAGE_DIR> <NEW_OUTPUT_DIR> --suite-mode=product --a7-samples=3
```
