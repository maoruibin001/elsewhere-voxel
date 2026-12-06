# AC-AI-04 独立非作者 QA 审验与签收单 A 记录

- **审验角色**：独立非作者 QA Agent（WO-5）
- **负责工单 / 阶段**：E2 · M2
- **体素冻结候选**：`5f786281209102d51b0855a56f8ce81830de6f56`（`trackedClean: true`，Chrome `158.0.8127.108`）
- **原版只读源码规格**：`537c21ccd68c38a714bd0c253504612e204e5a9d`（定位 `08:L90 · 01:L47` · 场景 `G1 正式 MIMI 模型设置与对话；保留选项和回执`）
- **普通玩家入口**：首页模型快捷设置 #model-quick-settings 与参考图容器 [data-chat-images]（realModelCalls=0）
- **体素侧 B3 实测媒体**：3 份（`b3-01-before.png`、`b3-02-during.png`、`b3-03-after.png`）
- **体素侧证据总计**：`controlled-replay-b3-media+readback`（含历史保留原件共 7 份）
- **真实外部模型调用数**：`realModelCalls: 0`
- **历史文件整理核验**：历史夹具证据使用前缀命名（voxel/fixture-readback.json、fixture-candidate.json、fixture-*.png/.webm），未放顶层标准名；现保留原夹具并补齐当前候选标准读回索引。

## 签收单 A（源码规格对等）

- **结论**：`passed`
- **审验路径**：`controlled-protocol-replay`
- **核验依据**：独立核验 `voxel/readback.json`、`voxel/candidate.json` 与全部 B3 截图/媒体头及 SHA-256 摘要，逐项对照只读原版源码规格 `537c21ccd68c38a714bd0c253504612e204e5a9d` 与普通玩家入口观测读回，确认无报错（`pageErrors: []`）、无脏树（`trackedClean: true`）、无付费模型调用（`realModelCalls: 0`）。
- **受控回放边界声明**：签收单 A 已在受控协议回放路径验证，真实订阅模型调用为 0（待 A6 业主授权）（`liveModelSignoff: pending-A6-live-model`）。

## 签收单 B（UE 5.8 实机对照 · UE-LIVE-BENCH）

- **结论**：`pending-UE-live-bench`（绝不与签收单 A 混签）
- **说明**：原版 UE 5.8 实机截图/视频对照尚未执行（原版侧实机媒体 0 份），正式 A+B 双单「对等」留待 `UE-LIVE-BENCH` 实机配对完成后另行签发。
