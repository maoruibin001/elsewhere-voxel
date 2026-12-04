# E2-09 · RL-01 本轮玩家传送授权

`PlannerService.teleportAuthorization(input)` 从一条明确的第一人称位移命令取出地点描述 `targetText`。只有明确要求从空中落下或允许无支撑落点时附 `allowAirborne: true`。询问、条件、否定、引用、组合操作和含混地点均不授权。本谓词不选择实体，也不会执行传送。

`ModelPlanOptions.teleport` 接受 `ModelTeleportContext { targets: readonly { ref: string; label: string }[]; allowAirborne?: true }`。H 按原话的地点描述在当次权威实体视图中查找实际参照，只有唯一可确认的目标才提供可用引用。没有唯一目标时该回合只允许澄清。最多 32 个临时 `t1` 至 `t32` 可用来呈现澄清信息。只有玩家原话允许时，浏览器和侧车才接受空中权限标记，标记不进入模型输入或输出。

`ModelTeleportResult { kind: 'teleport'; teleport: { targetRef: string } }` 只引用唯一的本轮目标。模型原文不能附加坐标、速度、持久 ID、世界、落点、范围或权限。客户端和侧车核对本轮语义授权、引用范围和同回合原文。H 冻结并复核世界、会话、版本、玩家原话和目标实体，经 `player-teleport@1` 处理原生支撑与胶囊，保持 J 的成功和失败回执。

传送可与已支持的结构、水和开放查询协商。纯查询和参考图不能授予位移。协商时其他模型结果的 `teleport` 字段为 `null`，未协商则保持原协议。
