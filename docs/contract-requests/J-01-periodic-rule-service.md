# J-01 · 周期规则的调度和接纳接口

本轮 J 实现原创的定时触发器，作为 BE-04、BE-05 所需的固定步状态、资源边界及接纳顺序的基础。已经有 `BehaviorSpec`、固定步 `rules`/`admit` 阶段与 `CommandEnvelope`/`CommandBus`，请求 C 冻结 `RuleService` 和 `RuleKinds` 公共 token。本轮暂用私有实现和内核测试夹具。

C 已在 `ba215d9` 冻结公共 token 和冷配置、请求读取及快照契约。J 在 `171626d` 完成实际注册。世界绑定、持久迁移和普通入口证据仍待接线。

建议以 `BehaviorSpec` 承载规则定义。`type = 'periodic-trigger'`，`behaviorId` 为 1–64 位 ASCII 规则 ID，`parameters` 仅包含 `firstTick`、`periodTicks`、`cooldownTicks` 三个整数字段。`firstTick` 为严格晚于配置快照的绝对模拟 tick，`periodTicks >= 1`，`cooldownTicks >= 0`，范围是 32 位无符号 tick。首拍执行一次，后续请求选择不早于冷却边界的下一个周期对齐 tick。比如首次第 1 步、周期 3、冷却 5，触发第 1、7、13 步。

`rules` 阶段只写本模块 FIFO。建议接纳侧使用 `takeRequest(target): boolean`，填入调用方复用的 `{ ruleId: string, simTick: number }`，按 `(simTick, ruleId)` 读取。作用由接纳侧从当前会话中已验证的规则绑定解析为既有 `CommandEnvelope`，经过现有 `CommandBus` 校验，保留作用目标和权限检查。请 C 明确接纳队列的生命周期、重复请求键和持久事件字段。J 不改变其他模块和世界，也不发出模型请求。

当前实现最多处理 256 条规则及 1,024 条待接纳请求。满队列时优先保留既有请求，只丢弃新请求并累计 `droppedRequests`，规则按原周期继续。建议读模型包含 `simTick`、每条规则的下一触发拍、待接纳请求和溢出计数，用于重放和故障观测。规则装卸与替换请通过 C 的正式持久写入流程，冷重启时钟、待接纳请求迁移和撤销语义待明确。`RuleKinds` 的注册签名可据此冻结，避免在本模块引入替代的公共 token。
