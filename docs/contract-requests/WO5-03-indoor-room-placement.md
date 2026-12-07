# 契约变更申请 WO5-03：室内房间感知摆放（`indoorBoundsMeters` 与 `ModelIndoorContext`）

- **涉及文件**：
  - `src/contracts/services/stored-structures.ts`（`v1.84`）：`ModelStructurePlacementContext` 增加可选 `indoorBoundsMeters?: Aabb`。
  - `src/contracts/services/planner.ts`（`v1.84`）：`ModelSceneContext` 增加可选 `indoorContext?: ModelIndoorContext`（房间名、相对玩家的室内前后左右净空范围与层高）。
- **原因**：原放置上下文将整栋小屋/建筑的外包围盒作为实心障碍写入 `obstaclesMeters`，导致玩家站在室内要求「在我面前生成沙发」时，室内所有位置都被误判为与房间碰撞而被迫外推到室外草坪。新增可选字段向后兼容所有既有测试与旧存档。
