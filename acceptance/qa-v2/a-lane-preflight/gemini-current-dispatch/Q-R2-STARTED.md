# K0-Q R2 (缩小复修) — STARTED

- **Task**: Elsewhere v2 Q R2 · 缩小复修（仅修三点）
- **Baseline**: `d85256827169d3d94e91296aeed10276f79b841f` (V16)
- **Fixed SDK**: `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`
- **Reference Request**: `H/acceptance/qa-v2/q-r1/QA-Q-R2-REQUEST.md`
- **Output Root**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q-r2/`
- **Started At**: `2026-12-04T15:33:15-08:00`
- **Scope & Constraints**:
  - 仅在 `H/.runtime-cache/expert-v2-gemini-q-r2/` 输出，不覆盖 `expert-v2-gemini-q/` 或 `expert-v2-gemini-q-r1/`。
  - 只修三点：1) 产物身份防假红；2) A7 非默认样本数正确透传并回读；3) 诊断模式和产品门禁用各自预期及退出规则。
  - 不重做 R1 已通过的 A7/A8 动作，不修产品，不碰原版、固定 SDK、用户存档与端口 29354，不读凭证与留出题，零真实模型调用。
  - 独立交付针对 R1 的补丁与三项修复的专门正负例测试。
