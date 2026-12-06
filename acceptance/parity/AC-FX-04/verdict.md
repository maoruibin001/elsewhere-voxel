# AC-FX-04 独立非作者 QA 审验与签收单 A 记录

- **审验角色**：独立非作者 QA Agent（WO-5）
- **负责工单 / 阶段**：F · M2
- **体素冻结候选**：`5f786281209102d51b0855a56f8ce81830de6f56`（`trackedClean: true`，Chrome `158.0.8127.108`）
- **原版只读源码规格**：`537c21ccd68c38a714bd0c253504612e204e5a9d`（定位 `08:L103 · 01:L116` · 场景 `G2 同一火源与天气面板；固定远景捕方向`）
- **普通玩家入口**：#environment-panel 环境应用、#fire-weather-panel 脚下点火/雨风/停雨与水场视图
- **体素侧 B3 实测媒体**：4 份（`b3-01-before.png`、`b3-02-during.png`、`b3-03-after.png`、`b3-04-motion.png`）
- **体素侧证据总计**：`ordinary-chrome-b3-media+readback`（含历史保留原件共 11 份）
- **真实外部模型调用数**：`realModelCalls: 0`
- **历史文件整理核验**：原生雨风方向 WebGPU 证据存放于子目录（voxel/ordinary-weather/、d3-native-fire-weather/）；现保留全部真机截图/视频并补齐顶层读回。

## 签收单 A（源码规格对等）

- **结论**：`passed`
- **审验路径**：`source-spec-and-b3-ordinary-chrome`
- **核验依据**：独立核验 `voxel/readback.json`、`voxel/candidate.json` 与全部 B3 截图/媒体头及 SHA-256 摘要，逐项对照只读原版源码规格 `537c21ccd68c38a714bd0c253504612e204e5a9d` 与普通玩家入口观测读回，确认无报错（`pageErrors: []`）、无脏树（`trackedClean: true`）、无付费模型调用（`realModelCalls: 0`）。

## 签收单 B（UE 5.8 实机对照 · UE-LIVE-BENCH）

- **结论**：`pending-UE-live-bench`（绝不与签收单 A 混签）
- **说明**：原版 UE 5.8 实机截图/视频对照尚未执行（原版侧实机媒体 0 份），正式 A+B 双单「对等」留待 `UE-LIVE-BENCH` 实机配对完成后另行签发。
