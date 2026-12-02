# E2-02 · Codex 回执原文与结构计划候选

## 规划回执

建议由 C 为现有 `planner@1` 成功返回值添加兼容的 `ModelPlanSuccess.rawOutput?: string`。它与同一结果自带的 `requestId`、`route` 一起使用。内容为本次经路由校验并已完成的 Codex 回合中，用于解析提议的 assistant 文本原文，保留格式与 Unicode。无原文的旧候选和协议失败可以省略该字段。保留原文时应用协议大小上限，超量不截断后冒充原文。失败、被拒的重路由、诊断夹具及本地回退不应写成已验证成功的 Codex 记录。

H 可用 `{ route, input, rawOutput }` 填写现有 `EditPlanningProvenance`，通过事务的 `requestId` 关联同一次输入。I 可把原文写入内部采集 `planning[].output`。澄清或未入账的规划需要另外决定由何处收录，世界提交日志本身不覆盖它们。浏览器只展示原有反馈与澄清字段，不把原文当作文案、指令或可执行内容。回执不附带认证信息、主机路径、CLI 原始错误或 reasoning，且不写公开日志。D-29 法务确认前，仅限内部试用。

## 开放式结构候选

现有 `LggPlan`、`LggModule` 与 D1 的 `grid-box-v1` 可组成新提议。E2 私有的原型接受 `{ plan, modules }`，只解析有界 UTF-8 JSON、半开整数格盒及可选切口，不执行内容、发送逐体素指令或触发提交。建议 C 与 H 冻结独立的结构计划入口能力再接线，保留当前四类文字动作的既有语义。H 依据实际宿主状态提供世界版本和材质目录，交 D1 的 `LggCompiler` 复核完整几何、依赖图及资源预算，再经 `CommandBus` 检查并接纳。流式预览、分段修订及最终一次提交仍需另行约定。
