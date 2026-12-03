# E2-08 · FX-02 水源规划提议

`planner@1` 增加可选的 `ModelPlanOptions.water`，使用 `ModelWaterContext { sources: readonly { ref: string; label: string }[] }`。空目录允许提出在玩家脚下引水。H 从可授权的本次选择生成最多 32 个 `w1` 至 `w32` 的临时引用，并为每个引用保留自己的世界、槽位、会话、版本和稳定水源 ID 绑定。模型只收到引用和简短可见标签。

成功提议 `ModelWaterResult { kind: 'water'; water: ModelWaterIntent }`。`place-here` 可带玩家明确表达的 `depthMeters` 和 `inletMetersPerSecond`；`update` 还需当前引用，明确要求移到脚下时可带 `moveHere: true`；`remove` 只带当前引用。米制水深为 0.05 至 2 m，补水速度为 0.1 至 3 m/s，空值沿用 F 现有默认值或当前值。含坐标、持久 ID、模拟字段、超界数值或未授权引用的提议无效。歧义和无法表达的目标保持澄清。

该协商与结构和开放查询共存。纯只读查询、参考图分析和参考图创作各用原有独立协商。E2 客户端与侧车校验本请求的能力、引用和同回合原文。H 将建议映射到发令时冻结的宿主脚底位置及同一水场，交给 `water-authoring@1`，之后沿 C/F 现有事务接纳。
