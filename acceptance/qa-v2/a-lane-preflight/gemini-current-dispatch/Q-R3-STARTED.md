# K0-Q R3 (最后修纯产品防假绿) — STARTED

- **Task**: Elsewhere v2 Q R3 · 纯产品防假绿（Pure G1/G2/G3 必需场景、行为读回与逻辑一致性校验）
- **Baseline**: `d85256827169d3d94e91296aeed10276f79b841f` (V16)
- **Fixed SDK**: `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`
- **Reference Request**: `H/acceptance/qa-v2/q-r2/QA-Q-R3-REQUEST.md`
- **Output Root**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q-r3/`
- **Started At**: `2026-12-04T15:47:20-08:00`
- **Constraints Confirmed**:
  - 仅写入 `H/.runtime-cache/expert-v2-gemini-q-r3/`，不修改 R1/R2 目录、产品源码、固定 SDK、原版、用户存档或端口 29354，不读凭证与留出题，不 push，真实模型调用 0。
  - 修复重点：对 G1/G2/G3 pure 严格校验必需场景列表、阶段、像素/ROI、真实固定步、revision/structuresCount/重开持久化以及与 `outcome`（PASS/FAIL）的逻辑一致性；任何缺失、空壳 `cases: [{}]` 或与 `outcome` 矛盾的伪造 PASS/FAIL 一律判 `ERROR`（`identityVerified: false`），绝不因身份合法就给假绿。保留 R2 采样透传、模式分离与原有真回种。
