# K0-Q R1 (A7/A8 验收工具复修) — STARTED

- **Task**: Elsewhere v2 Q R1 · 修复 A7/A8 验收工具
- **Baseline**: `d85256827169d3d94e91296aeed10276f79b841f` (V16)
- **Reference QA Receipt**: `H/acceptance/qa-v2/q-lane-initial/QA-Q-R1-REQUEST.md` & `README.md`
- **Output Root**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/H/.runtime-cache/expert-v2-gemini-q-r1/`
- **Started At**: `2026-12-04T15:12:00-08:00`
- **Constraints Confirmed**:
  - 所有修改与复验仅写入独立输出目录 `H/.runtime-cache/expert-v2-gemini-q-r1/`，保留原版 `expert-v2-gemini-q/` 脚本与 `q-lane-initial/` 原始结果。
  - 仅交付 QA 测试工具与可隔离回种夹具，不修改 V16 产品源码、固定 SDK、原版、真实玩家存档或端口 29354，不读凭证与留出题，真实模型调用 0。
  - 修复核心问题：
    1. 整合独立 QA 的实际正例对照与三种真回种（双标签真实 Web Locks 排队恢复绿对照 vs failfast 锁死红回种；取消残影同机位 ROI/像素差排除天空误判 + 真实 `editorAssistance` `frame.release(owner)` 残影回种 + 规划期取消 vs 建造期取消分列；迟到与重复拆分“取消后迟到”“拒绝后迟到终态写 rev1”“单 POST 重复编译双提交 rev0→1→2”三路径并追踪世界写入与真实固定步输入日志）。
    2. 状态机严格区分 `PASS` / `FAIL`（行为红线）/ `NOT_RUN`（缺夹具或未执行）/ `ERROR`（进程崩、超时、埋点异常或未命中注入），绝不把崩溃、缺 JSON、未命中注入或埋点异常记为反例 RED。
    3. 任何注入产物精确记录 stage manifest SHA-256、入口/变体 chunk SHA-256 与应用变更，不沿用原样身份字段。
