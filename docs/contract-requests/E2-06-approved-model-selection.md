# E2-06 · AI-04 低成本模型选择与路由回执

`planner@1` 增加 `ModelPlanOptions.model?: string` 和 `PlannerService.models?(): Promise<ModelCatalogStatus>`。回执使用既有 `ModelRoute.model`、`threadId` 和 `turnId`。`models` 成功回执包含宿主指定的 `defaultModel` 与可选项，选项包含 `model`、`label` 和 `supportsImages`。失败回执包含 `code` 和可见的 `message`。宿主在发令时冻结所选模型 ID，之后的选择应用于下一条新请求。

`EW_MIMI_MODEL` 是 owner 明确批准的默认模型。可选 `EW_MIMI_ALLOWED_MODELS` 接受最多 16 个逗号分隔的批准模型 ID，必须包含默认。目录只发布与当前 Codex app-server `model/list` 相交的选项，不从目录推断价格或扩大批准范围。只有显式选择或配置了批准名单的文本请求才要求发令时重新核对实际目录；已有无选择、无附加名单的默认调用继续校验实际线程和完成回合。

目录从现有同源 `/api/model-plan/status?models=1` 读取，普通状态接口保持原格式。无批准、无当前支持、参考图能力不适用和实际重新路由都返回明确失败。任何失败均不会自动切换模型。同一请求 ID 若改变所选模型则返回冲突。思考级别沿用既有低档，未开放更高费用的服务层级。D-29 下唯一支持的规划路径为 Codex。
