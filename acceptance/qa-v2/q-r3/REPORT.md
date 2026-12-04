# K0-Q R3 纯产品门禁防假绿交付报告

- **固定基线**：`d85256827169d3d94e91296aeed10276f79b841f`（V16）
- **固定 SDK**：`070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`
- **唯一输出目录**：`/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q-r3/`
- **补丁交付**：
  - 增量补丁（R2→R3）：`patches/k0-q-r3-orchestrator.patch`（SHA-256: `3600465761afab9ba069ff5fd2c74b8f26f000fc59e569b397a67c119d455a16`）
  - 合并补丁（R1→R3）：`patches/k0-q-r3-from-r1-orchestrator.patch`（SHA-256: `67a9bb76483b6670a8652334df3d080ceaab4fc4fa913e66097ab2f21e2a3769`）
  - 两份补丁均已对原 R2/R1 `run-k0-q-suite.ts` 副本逐字节验证干净应用。
- **边界声明**：仅改 `run-k0-q-suite.ts` 的纯产品语义与一致性校验，完整保留 R2 的采样透传、模式分离、超时处理与三种真回种；未改动 R1/R2 目录、产品源码、固定 SDK、原版、用户存档或端口 29354，未读凭证与留出题，不 push，真实模型调用 `0`。

## 一、纯产品防假绿精确改动

1. **纯 G2（`A8-GATE-2-CANCEL-ROUGH-BOX-GHOST`, `evidenceKind: 'pure'`）**
   - 强制要求精确两个必需场景：`pure-build-cancel`（`cancelKind: 'construction-cancel'`）与 `pure-early-planning-cancel`（`cancelKind: 'model-cancel'`），拒绝 `cases: [{}]` 或缺任一场景（`G2_PURE_REQUIRED_CASES_MISSING` / `G2_PURE_CASE_MISSING_*`）。
   - 每场景核验 `injectRetainOverlayOwner === false`、`mockPlanPosts === 1`、`errors.length === 0`、非天空 ROI（`roi.length === 4` 且 `roi[1] >= 0.30`）、`previewMask.maskPixels >= 40`、`afterCancelMask.maskPixels === previewMask.maskPixels`、`fixedStepDelta > 0` 以及 `obs.revision`/`obs.structuresCount` 数值存在。
   - 由原始读回独立推导每个场景的真实结果（`residualCyanPixels <= 15 && obs.revision === 0 && obs.structuresCount === 0`）与顶层汇总结果；任一场景或顶层 `outcome` 与真实读回矛盾即判 `ERROR`（`G2_PURE_CASE_OUTCOME_MISMATCH` / `G2_PURE_OUTCOME_INCONSISTENT`），`identityVerified: false`。

2. **纯 G3（`A8-GATE-3-TERMINAL-LATE-SECOND-COMMIT`, `evidenceKind: 'pure'`）**
   - 强制要求精确三个必需场景：`cancel-then-late-final`（期望 `rev=0, structures=0`）、`terminal-reject-then-late-final`（期望 `rev=0, structures=0`）、`successful-single-final`（期望 `rev=1, structures=1`），拒绝 `cases: [{}]` 或缺任一场景（`G3_PURE_REQUIRED_CASES_MISSING` / `G3_PURE_CASE_MISSING_*`）。
   - 每场景核验 `mockPlanPosts === 1`、`errors.length === 0`、真实固定步 `observedFixedStepDelta >= 120`、`revisionTimeline.length >= 2`、`observedMaxRevision`、`finalSample` 及 `reloadObs`（重开持久化）数值齐全。
   - 由原始读回独立推导每场景及顶层真实结果；凡声明 `PASS` 而 `terminal-reject-then-late-final` 实际写 `rev1`/重开 `rev1` 等冲突一律判 `ERROR`（`G3_PURE_CASE_OUTCOME_MISMATCH` / `G3_PURE_OUTCOME_INCONSISTENT`）。

3. **纯 G1（`A8-GATE-1-DUAL-TAB-LOCK-RELEASE`, `evidenceKind: 'pure'`）**
   - 核验锁占期间 `tabBWhileHeld.sendDisabled === true`；声明 `PASS` 时必须同时满足 `autoEntered === true`、`tabBAfterRelease.sendDisabled === false`、`tabBPostEnterSimTickDelta > 0` 且 `tabBReady.frameId > 0`；声明 `FAIL` 时必须满足 `autoEntered === false`、`waitedAfterReleaseMs >= 8000` 且 `tabBAfterRelease.sendDisabled === true`，否则判 `ERROR`。

## 二、实测验证结果

执行命令：
```bash
node --experimental-transform-types --test \
  /Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q-r3/q-r2-contract.test.ts \
  /Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q-r3/q-r3-pure-anti-false-green.test.ts
```

结果：**8/8 PASS**（0 失败，真实模型调用 0）：
- 两条独立 QA 反例（真实 R1 `a8-gate2-pure` / `a8-gate3-pure` 仅改 `outcome: 'PASS'`、`cases: [{}]`、退出码 `0`）均被严格拦截为 `ERROR`（`identityVerified: false`）。
- 缺场景、篡改单场景/顶层 `outcome`、零固定步或不足 120 步、G1 锁死伪造 `PASS` 均归 `ERROR`；真正满足全部行为断言的纯 G1/G2/G3 返回 `PASS`。
- R2 原有 4 项契约测试（防假红、A7 `N=1`/`N=7` 透传回读、诊断/产品双模式、真实 R1 8 份归档证据回放）全部保持通过。
