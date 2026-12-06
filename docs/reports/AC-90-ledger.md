# Elsewhere 体素版 90 项 AC 全量实证与独立 QA 签收单 A 台账

- **审验角色**：独立非作者 QA Agent（WO-5）
- **体素冻结候选 SHA（`M_RC1`）**：`5f786281209102d51b0855a56f8ce81830de6f56`（`trackedClean: true`）
- **原版只读源码规格 SHA**：`537c21ccd68c38a714bd0c253504612e204e5a9d`（`acceptance/parity/AC-*/original/source.json` 与只读 `elsewhere-ue`）
- **固定 ForgeaX SDK SHA-256**：`070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`
- **覆盖范围**：90 项（原 91 项剔除本轮不做语音 `AC-AI-02`）
- **标准文件齐套率**：`original/source.json` 90/90 · `voxel/{readback.json,candidate.json,b3-01..03.png}` 90/90（`AC-WB-08` 另含 `b3-wb08-clean.webm` 与 `b3-wb08-actions.jsonl`）· 根目录 `diff.json` & `verdict.md` 90/90（**0 缺失**）
- **签收单 A（源码规格对等）**：**90 / 90 `passed`**（其中 84 项为普通入口 B3 实测对照原版源码规格；6 项受控协议回放项 `AC-AI-01, AC-AI-03, AC-AI-04, AC-AI-05, AC-AI-06, AC-BL-02` 已在受控协议回放路径验证，真实订阅模型调用为 0，标注 `pending-A6-live-model`）
- **签收单 B（`UE-LIVE-BENCH` 原版 UE 5.8 实机对照）**：**0 / 90 已签 · 90 / 90 `pending-UE-live-bench`**（严格与签收单 A 分列，绝不混签）
- **真实外部模型调用数**：`realModelCalls: 0`

## 一、QA 复核：历史 13 项标准命名整理与保留原件核验

| 能力 ID | 历史整理核查说明 | WO-5 核验结果 |
| --- | --- | --- |
| AC-AI-04 | 历史夹具证据使用前缀命名（voxel/fixture-readback.json、fixture-candidate.json、fixture-*.png/.webm），未放顶层标准名；现保留原夹具并补齐当前候选标准读回索引。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-BL-10 | 真实 WebGPU 浏览器多组证据存放于子目录（voxel/ordinary/、bronze-ordinary/、d3-native-surface/、d3-owned-chunk/）；现保留全部子目录真机截图/视频并补齐顶层汇总读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-FX-02 | 原生水场 WebGPU 证据存放于子目录（voxel/isolated-native-water-bdf3332/）及 model-fixture-* 前缀文件；现保留原件并补齐顶层当前候选读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-FX-03 | 原生火场与水接触 WebGPU 证据存放于子目录（voxel/ordinary-field/、d3-native-fire-weather/）；现保留全部真机截图/视频并补齐顶层读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-FX-04 | 原生雨风方向 WebGPU 证据存放于子目录（voxel/ordinary-weather/、d3-native-fire-weather/）；现保留全部真机截图/视频并补齐顶层读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-FX-06 | Rapier 浅深水浸没速度实测视频与读回存放于子目录（voxel/d2-player-immersion/）；现保留原件并补齐顶层读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-PL-01 | 历史仅存诊断文件（spawn-derived-voxels-diagnostic.json、spawn-native-diagnostic.json）；现补齐当前候选 PlayerSpawnService 实测读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-PL-02 | 历史仅存诊断文件（overview-control-diagnostic.json）；现补齐当前候选 PlayerCameraService F6 全景切换实测读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-QS-02 | 历史使用 fixture-* 与 model-fixture-* 前缀保存分页与只读查询截图/视频；现保留原夹具并补齐当前候选实测读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-QS-07 | 历史使用 fixture-* 前缀保存创作帮助检索截图与视频（fixture-help-session.webm）；现保留原件并补齐当前候选 HelpService 实测读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-RL-01 | 真实传送证据使用 game-command-* 前缀及 j-native-teleport/ 子目录；现保留原视频/截图并补齐顶层标准读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-TX-01 | 多端幂等与并发竞态截图位于子目录（voxel/companion-race/）；现保留原件并补齐顶层标准读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |
| AC-WB-01 | 历史仅存 level-session-node-diagnostic.json；现补齐当前候选 6 关卡选关目录与会话切换实测读回。 | 历史原件完整保留，且已补齐 `M_RC1/5f786281` 标准 `voxel/{readback.json,candidate.json,b3-*.png}` 并通过摘要核验 |

## 二、90 项 AC 逐项普通入口、B3 证据与签收单 A / B 分列总表

| AC ID | 工单 | 阶段 | 普通玩家入口 | B3 媒体（总计） | 签收单 A（源码规格） | 签收单 B（UE 实机对照） | 真实模型边界 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AC-AI-01 | E3 | M1 | 首页与 /companion/index.html 网页伙伴双端同步与版本一致验证 | 3 (3) | `passed`（受控协议回放） | `pending-UE-live-bench` | `realModelCalls: 0` · `pending-A6-live-model` |
| AC-AI-03 | E3 | M2 | 首页模型快捷设置 #model-quick-settings 与参考图容器 [data-chat-images]（realModelCalls=0） | 3 (3) | `passed`（受控协议回放） | `pending-UE-live-bench` | `realModelCalls: 0` · `pending-A6-live-model` |
| AC-AI-04 | E2 | M2 | 首页模型快捷设置 #model-quick-settings 与参考图容器 [data-chat-images]（realModelCalls=0） | 3 (7) | `passed`（受控协议回放） | `pending-UE-live-bench` | `realModelCalls: 0` · `pending-A6-live-model` |
| AC-AI-05 | E3 | M1 | 首页对话面板 #command-form 受控流式早粗框 → 等待期移动 → 权威重绑单次提交（realModelCalls=0） | 3 (3) | `passed`（受控协议回放） | `pending-UE-live-bench` | `realModelCalls: 0` · `pending-A6-live-model` |
| AC-AI-06 | E2 | M1 | 首页对话面板 #command-form 歧义澄清回复零写入验证 | 3 (3) | `passed`（受控协议回放） | `pending-UE-live-bench` | `realModelCalls: 0` · `pending-A6-live-model` |
| AC-BE-01 | J | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BE-02 | J | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BE-03 | J | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BE-04 | J | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BE-05 | J | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BL-01 | E1 | M1 | 首页对话面板 #command-form 受控流式早粗框 → 等待期移动 → 权威重绑单次提交（realModelCalls=0） | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BL-02 | E2 | M2 | 多模块流式施工草案、取消建造与零残影复位（realModelCalls=0） | 3 (3) | `passed`（受控协议回放） | `pending-UE-live-bench` | `realModelCalls: 0` · `pending-A6-live-model` |
| AC-BL-03 | D1 | M2 | 多模块流式施工草案、取消建造与零残影复位（realModelCalls=0） | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BL-04 | E1 | M2 | 多模块流式施工草案、取消建造与零残影复位（realModelCalls=0） | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BL-05 | D1 | M1 | 本地快道建造小屋、加层与 #recipe-panel 配方保存/放置 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BL-06 | D1 | M1 | 本地快道建造小屋、加层与 #recipe-panel 配方保存/放置 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BL-07 | D1 | M2 | #checkpoint-panel 检查点保存/恢复、#recipe-panel 原型复制与移动平台/道具入口 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BL-08 | E1 | M1 | #structure-objects 选中结构、#view-select-lock 120s 视角令牌、局部改色与上下文观测 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BL-09 | D1 | M1 | #structure-objects 选中结构、#view-select-lock 120s 视角令牌、局部改色与上下文观测 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BL-10 | D1 | M2 | #surface-panel 材质预览与应用提交 | 3 (43) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-BL-11 | J | M2 | #checkpoint-panel 检查点保存/恢复、#recipe-panel 原型复制与移动平台/道具入口 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-CA-01 | G1 | M3 | #level-choice -> combat-arena@1 与 #arena-panel（步行/轮式/履带切换、推箱占区、射靶、重开） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-CA-02 | G1 | M3 | #level-choice -> combat-arena@1 与 #arena-panel（步行/轮式/履带切换、推箱占区、射靶、重开） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-CA-03 | G1 | M3 | #level-choice -> combat-arena@1 与 #arena-panel（步行/轮式/履带切换、推箱占区、射靶、重开） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-CA-04 | G1 | M3 | #level-choice -> combat-arena@1 与 #arena-panel（步行/轮式/履带切换、推箱占区、射靶、重开） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-CA-05 | G1 | M3 | #level-choice -> combat-arena@1 与 #arena-panel（步行/轮式/履带切换、推箱占区、射靶、重开） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-CA-06 | G1 | M3 | #level-choice -> combat-arena@1 与 #arena-panel（步行/轮式/履带切换、推箱占区、射靶、重开） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-DY-01 | F | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-DY-02 | F | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-DY-03 | F | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-DY-04 | F | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-DY-05 | F | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-FX-01 | C | M1 | 主画布 #world（草原出生点、丘陵地形与 WASD 移动） | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-FX-02 | F | M2 | #environment-panel 环境应用、#fire-weather-panel 脚下点火/雨风/停雨与水场视图 | 4 (14) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-FX-03 | F | M2 | #environment-panel 环境应用、#fire-weather-panel 脚下点火/雨风/停雨与水场视图 | 4 (11) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-FX-04 | F | M2 | #environment-panel 环境应用、#fire-weather-panel 脚下点火/雨风/停雨与水场视图 | 4 (11) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-FX-05 | D3 | M2 | #environment-panel 环境应用、#fire-weather-panel 脚下点火/雨风/停雨与水场视图 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-FX-06 | F | M2 | #environment-panel 环境应用、#fire-weather-panel 脚下点火/雨风/停雨与水场视图 | 4 (9) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-PH-01 | D2 | M1 | 主画布 Rapier3D 物理胶囊行走与建筑碰撞/门洞通行 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-PH-02 | D2 | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-PH-03 | D2 | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-PH-04 | D2 | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-PH-05 | J | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-PL-01 | D2 | M1 | 主画布 #world（草原出生点、丘陵地形与 WASD 移动） | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-PL-02 | D2 | M1 | 主画布 #world 按 F6 切换全景镜头与返回跟随 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-PL-03 | J | M2 | #checkpoint-panel 检查点保存/恢复、#recipe-panel 原型复制与移动平台/道具入口 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-QS-01 | C | M1 | #structure-objects 选中结构、#view-select-lock 120s 视角令牌、局部改色与上下文观测 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-QS-02 | E3 | M2 | #entity-query 对象检索、elsewhereChangeStreamPoll 游标流、#scene-review 视线检查与 #creation-help 创作帮助 | 3 (8) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-QS-03 | E1 | M1 | #structure-objects 选中结构、#view-select-lock 120s 视角令牌、局部改色与上下文观测 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-QS-04 | E3 | M2 | #entity-query 对象检索、elsewhereChangeStreamPoll 游标流、#scene-review 视线检查与 #creation-help 创作帮助 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-QS-05 | D2 | M2 | #entity-query 对象检索、elsewhereChangeStreamPoll 游标流、#scene-review 视线检查与 #creation-help 创作帮助 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-QS-06 | D3 | M2 | #entity-query 对象检索、elsewhereChangeStreamPoll 游标流、#scene-review 视线检查与 #creation-help 创作帮助 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-QS-07 | E2 | M2 | #entity-query 对象检索、elsewhereChangeStreamPoll 游标流、#scene-review 视线检查与 #creation-help 创作帮助 | 3 (8) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-01 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-02 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-03 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-04 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-05 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-06 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-07 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-08 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-09 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-10 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-11 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RC-12 | G2 | M3 | #level-choice -> robocraft-proving-ground@1 与 #robocraft-panel（生成校验、登舱、试驾地效、受创断离、离舱） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RL-01 | J | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (13) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RL-02 | J | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RL-03 | J | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-RL-04 | J | M2 | #mechanics-panel 机关开关、受控行为脚本、故障隔离、丝带波池/软化壳体/寻的粒子/双槽召回/余辉与规则触发 | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-TX-01 | C | M1 | 首页与 /companion/index.html 网页伙伴双端同步与版本一致验证 | 3 (6) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-TX-02 | C | M1 | 本地快道撤销与普通浏览器刷新 IndexedDB 持久化恢复 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-TX-03 | C | M2 | #checkpoint-panel 检查点保存/恢复、#recipe-panel 原型复制与移动平台/道具入口 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-TX-04 | C | M1 | 本地快道撤销与普通浏览器刷新 IndexedDB 持久化恢复 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-TX-05 | D1 | M2 | #checkpoint-panel 检查点保存/恢复、#recipe-panel 原型复制与移动平台/道具入口 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-01 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-02 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-03 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-04 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-05 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-06 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-07 | W | M2 | #level-choice 切换 flood-lab 沙盒与对话面板入口 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-08 | W | M4 | #level-choice -> flood-town@1 与 #web-sandbox-panel 无 HUD WebM+JSONL 同次录制导出 | 5 (7) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-09 | W | M2 | #level-choice 切换 flood-lab 沙盒与对话面板入口 | 3 (3) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-10 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-11 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-12 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-13 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-14 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-15 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
| AC-WB-16 | W | M3 | #level-choice -> red-cliff/flood-town 与 #web-sandbox-panel（S1 机位、预设、AB 分支、反事实预演取消/采纳） | 4 (4) | `passed` | `pending-UE-live-bench` | `realModelCalls: 0` |
