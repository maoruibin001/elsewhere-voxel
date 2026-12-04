# Elsewhere v2 B3 R1 — 严格门禁实跑与逐 AC 持久化报告

- **固定基线 V16**: `d85256827169d3d94e91296aeed10276f79b841f`
- **固定源码 U**: `537c21ccd68c38a714bd0c253504612e204e5a9d`
- **门禁结论**: **FAIL (exit 1)**（只要存在 V16 真实差异失败，门禁必非零退出）
- **正式完整对等签收**: **0 / 90**（局部规则通过、跳过与注册表校验均不计为正式通过）
- **逐 AC 持久化落盘**: 90/90 均已真实写出 `expected/*.expected.json`、`actual/*.actual.json` 与 `raw/*.raw.log`

## 一、可执行套件实跑汇总

- **总计断言**: 60 条（**PASS 38** / **FAIL 15** / **SKIP(独立阻塞) 7**）

| 套件文件 | 退出码 | PASS | FAIL（真实差异） | SKIP（独立阻塞） |
| --- | ---: | ---: | ---: | ---: |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/m1-journey.test.ts` | 1 | 2 | 2 | 2 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/high-risk-rc02.test.ts` | 1 | 1 | 3 | 0 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/high-risk-fx05.test.ts` | 1 | 1 | 1 | 0 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/high-risk-fx02.test.ts` | 1 | 2 | 2 | 0 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/high-risk-tx03.test.ts` | 1 | 1 | 2 | 0 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/high-risk-ai03.test.ts` | 0 | 3 | 0 | 1 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/high-risk-be05.test.ts` | 1 | 1 | 1 | 0 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/high-risk-wb08-and-blocked.test.ts` | 1 | 1 | 1 | 4 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/m2-robocraft-slice.test.ts` | 1 | 6 | 1 | 0 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/m2-behavior-rules-slice.test.ts` | 0 | 8 | 0 | 0 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/m2-planner-store-slice.test.ts` | 1 | 5 | 2 | 0 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/m2-web-sandbox-slice.test.ts` | 0 | 5 | 0 | 0 |
| `.runtime-cache/expert-v2-gemini-b3-r1/cases/ac90-catalog.test.ts` | 0 | 2 | 0 | 0 |

## 二、90 项 AC 观测状态分布（均未签发完整对等）

| 观测状态 | AC 数 | 说明 |
| --- | ---: | --- |
| `BLOCKED_DEPLOY_BOUNDARY` | 2 | fullParitySigned = false |
| `BLOCKED_MISSING_ASSET` | 2 | fullParitySigned = false |
| `BLOCKED_NEEDS_BROWSER_E2E` | 16 | fullParitySigned = false |
| `BLOCKED_NO_REAL_MODEL` | 5 | fullParitySigned = false |
| `FAIL` | 9 | fullParitySigned = false |
| `PARTIAL_RULE_PASS` | 35 | fullParitySigned = false |
| `SPEC_PROPOSAL` | 21 | fullParitySigned = false |
