# Elsewhere v2 B3 — 90项规格转可执行用例（STARTED）

- **状态**: STARTED
- **启动时间**: 2026-12-04T14:43:31-08:00
- **固定基线**: V16 `d85256827169d3d94e91296aeed10276f79b841f`
- **唯一写入目录**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-b3/`
- **只读输入**:
  - `H/docs/reports/EXPERT-v2-B2-source-spec-next.md`
  - `H/docs/reports/EXPERT-v2-B-source-spec-inventory.md`
  - `H/docs/reports/EXPERT-v2-B4-QA-continuation.md`
  - 执行方案 v2（待定位具体路径）
  - `H/acceptance/baseline/2026-12-05-d852568-continuation/m1-browser-visible-chat-locator/normal-m1.mjs`
- **边界承诺**:
  - 仅在 `H/.runtime-cache/expert-v2-gemini-b3/` 下写入文件
  - 不修改任何产品实现代码或仓库受控文件，不强行合入
  - 不打开留出题/凭证，不运行原版，不使用真实模型，不触碰端口 29354 与用户数据
  - 当前产品确有规格差异的用例必须真实失败（FAIL）；缺资产或受限于禁真实模型/无环境依赖的用例标注独立状态
