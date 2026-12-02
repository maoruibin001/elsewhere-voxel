# E3-03 · 稳定实体查询与对象面板

能力 QS-02。E3 消费已经发布的 `world-entities@1` 只读快照。该快照的 `worldId`、`sessionEpoch`、`worldRevision` 和 `viewRevision` 共同标识本次世界事实。查询页与读取选择绑定同一标识。变化后返回 `resync-required`，对象面板保留明确提示，等待重新同步。

`entity-query@1` 提供 `begin`、`page`、`select`、`readStamp` 与 `mount`。`begin` 接受名称或别名、角色、区域、来源、父实体、关系与重叠包围盒过滤。距离顺序读取宿主冻结的米制世界坐标，以已知原点排序，缺原点时使用已知包围盒中心。未知距离排在最后。等距离按稳定实体、部件 ID 升序。可选半径按包围盒最近点判断。游标冻结筛选、原点、页大小、顺序与版本，可重复读取同一页。仅凭几何不推断角色或区域，过滤未知语义的对象稳定地不命中。读取选择返回当前实体与标识，写许可由其他服务负责。

E2 建议增 `ModelPlanOptions.query?: 'allow' | 'only'` 与 `ModelResult` 的 `{ kind: 'query'; query: { filters?: {name?,role?,area?,source?}; order?: 'id'|'distance'; limit?: number } }`。`only` 会话仅可返回查询和澄清。模型可以将玩家文字变成有界语义筛选，但不生成坐标、实体身份、世界版本、游标或写入许可。真实模型成功回执仍带同一已校验回合的原文，H 从发令瞬间记录的玩家位置补足距离顺序，再从权威实体快照执行查询和显示。普通对象面板的手动筛选不消耗模型额度。
