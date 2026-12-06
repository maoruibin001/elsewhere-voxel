# AC-WB-01 独立非作者 QA 审验与签收单 A 记录

- **审验角色**：独立非作者 QA Agent（WO-5）
- **负责工单 / 阶段**：W · M3
- **体素冻结候选**：`5f786281209102d51b0855a56f8ce81830de6f56`（`trackedClean: true`，Chrome `158.0.8127.108`）
- **原版只读源码规格**：`537c21ccd68c38a714bd0c253504612e204e5a9d`（定位 `08:L111 · 01:L173` · 场景 `G4 独立 Web prairie；S1 默认视角`）
- **普通玩家入口**：#level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳）
- **体素侧 B3 实测媒体**：4 份（`b3-01-before.png`、`b3-02-during.png`、`b3-03-after.png`、`b3-04-motion.png`）
- **体素侧证据总计**：`ordinary-chrome-b3-media+readback`（含历史保留原件共 4 份）
- **真实外部模型调用数**：`realModelCalls: 0`
- **历史文件整理核验**：历史仅存 level-session-node-diagnostic.json；现补齐当前候选 6 关卡选关目录与会话切换实测读回。

## 签收单 A（源码规格对等）

- **结论**：`passed`
- **审验路径**：`source-spec-and-b3-ordinary-chrome`
- **核验依据**：独立核验 `voxel/readback.json`、`voxel/candidate.json` 与全部 B3 截图/媒体头及 SHA-256 摘要，逐项对照只读原版源码规格 `537c21ccd68c38a714bd0c253504612e204e5a9d` 与普通玩家入口观测读回，确认无报错（`pageErrors: []`）、无脏树（`trackedClean: true`）、无付费模型调用（`realModelCalls: 0`）。

## 签收单 B（UE 5.8 实机对照 · UE-LIVE-BENCH）

- **结论**：`pending-UE-live-bench`（绝不与签收单 A 混签）
- **说明**：原版 UE 5.8 实机截图/视频对照尚未执行（原版侧实机媒体 0 份），正式 A+B 双单「对等」留待 `UE-LIVE-BENCH` 实机配对完成后另行签发。
