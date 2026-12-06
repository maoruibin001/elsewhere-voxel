# AC-PL-02 独立非作者 QA 审验与签收单 A 记录

- **审验角色**：独立非作者 QA Agent（WO-5）
- **负责工单 / 阶段**：D2 · M1
- **体素冻结候选**：`5f786281209102d51b0855a56f8ce81830de6f56`（`trackedClean: true`，Chrome `158.0.8127.108`）
- **原版只读源码规格**：`537c21ccd68c38a714bd0c253504612e204e5a9d`（定位 `08:L48 · 01:L37` · 场景 `G1 同一角色前后切 F6；S2 可复算相对机位`）
- **普通玩家入口**：主画布 #world 按 F6 切换全景镜头与返回跟随
- **体素侧 B3 实测媒体**：3 份（`b3-01-before.png`、`b3-02-during.png`、`b3-03-after.png`）
- **体素侧证据总计**：`ordinary-chrome-b3-media+readback`（含历史保留原件共 3 份）
- **真实外部模型调用数**：`realModelCalls: 0`
- **历史文件整理核验**：历史仅存诊断文件（overview-control-diagnostic.json）；现补齐当前候选 PlayerCameraService F6 全景切换实测读回。

## 签收单 A（源码规格对等）

- **结论**：`passed`
- **审验路径**：`source-spec-and-b3-ordinary-chrome`
- **核验依据**：独立核验 `voxel/readback.json`、`voxel/candidate.json` 与全部 B3 截图/媒体头及 SHA-256 摘要，逐项对照只读原版源码规格 `537c21ccd68c38a714bd0c253504612e204e5a9d` 与普通玩家入口观测读回，确认无报错（`pageErrors: []`）、无脏树（`trackedClean: true`）、无付费模型调用（`realModelCalls: 0`）。

## 签收单 B（UE 5.8 实机对照 · UE-LIVE-BENCH）

- **结论**：`pending-UE-live-bench`（绝不与签收单 A 混签）
- **说明**：原版 UE 5.8 实机截图/视频对照尚未执行（原版侧实机媒体 0 份），正式 A+B 双单「对等」留待 `UE-LIVE-BENCH` 实机配对完成后另行签发。
