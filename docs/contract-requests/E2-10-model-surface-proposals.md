# E2-10 · BL-10 对话材质的本轮授权与预览提议

原版 AC-BL-10 同时验收材料菜单和对话。典型原话为「把柱身改成青铜，地面用石灰石」。D1 `MaterialRegistry` 提供精确版本预设，H 提供真实表面选择，C 保存确认后的 `SurfaceEditPlan`。此申请为普通 Codex 路线增加只供预览的提议。

## 原话授权

建议 `PlannerService.surfaceAuthorization?(input)` 返回 `ModelSurfaceAuthorization | null`。`ModelSurfaceAuthorization` 含有序 `edits: readonly { targetText: string; presetText: string; values?: Omit<NonNullable<SurfacePatch['values']>, 'preset' | 'category'> }[]`。每条须由原话明确请求变更表面并分别点名目标与预设，最多 8 条。允许可明确归属本条的有限参数。数值范围由现有表面合同界定。条件、否定、引用、问句、确认上一轮或混入建造/删除等操作不授予本轮材质权限。数值不会来自模型结果。

H 用当前场景的真实对象和部件解析 `targetText`，用 D1 当前目录解析 `presetText` 到精确版本；对同名、未知、跨世界或失效候选不得猜测。有一条无法唯一解析，或多条命中同一真实表面，则整轮只允许澄清。H 保留原话、解析结果、完整 `SurfaceScope`、实际 Ref、精确预设版本和各条显式参数。

## 同源及模型输出

建议 `ModelPlanOptions.surface?: ModelSurfaceContext`，仅含 `pairs: readonly { targetRef: string; targetLabel: string; presetRef: string; presetLabel: string }[]`。同一轮至多 8 个配对。`s1`–`s8` 对应表面，`p1`–`p8` 对应已知预设，一个预设可被多个表面引用。数组只有两种可用形状：全部原话子句分别获授权，或空数组仅求澄清。模型只看到当轮的临时引用和面向玩家的标签；作用域、持久 ID、坐标、版本、材质资产/路径、参数值和确认权限由 H 保留。客户端和侧车各自核验请求格式与原话授权；重连或重复编号复用同一原文与协商范围，替换范围时拒绝。

建议为 `ModelResult` 增加 `ModelSurfaceResult`，值为 `{ kind: 'surface'; surface: { edits: readonly { targetRef: string; presetRef: string }[] } }`。模型原文沿现有 JSON 形状使用 `action:'surface'` 与同式 `surface`。输出必须逐条匹配本轮授权的顺序、次数及配对。禁止交换预设、重复目标、忽略任何一条、附加数值、引用外资产或夹带世界写入。解析后的成功响应必须和实际模型轮次原文重验一致。协商材质时该轮只接收 `surface` 或 `clarification`；澄清时 `surface:null`，其他原先要求的字段均为 `null`。图片、纯查询、传送、水源和其他协商写通道不可与材质同时启用。保留历史结构和查询格式中原有的空字段；未协商材质时旧格式原样兼容。

## 接纳

H 接到提议以原作用域复核实际目标和精确版本后展示预览。模型提议没有提交、撤销或持久权限。玩家普通入口取消不写入，明确确认才走 C 的同版事务。换关、版本变化、请求取消或结果无效均不能改变可持久世界。D1/C/D3 继续负责参数校验、原子变更、真实呈现和存档。真实模型验证通过普通入口走获批准的既有 Codex 路由，交付证据与本地协议夹具分别记录。
