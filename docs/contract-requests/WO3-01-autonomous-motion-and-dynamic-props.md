# 契约变更申请 · WO3-01 · 自主运动、飞行空域、可推动态刚体与持久化姿态

- **工单**：`WO-3`（V16 视觉/阴影/简洁 UI + 自主运动/可推木箱/蓝石渲染）
- **基线**：`M_THIN` (`61ac8db5837feab5a7bebbbc1f89c6ac2dd6989f`)
- **日期**：2026-12-06
- **目标版本**：`src/contracts/CHANGELOG.md` `v1.80`

## 变更文件

1. 新增 `src/contracts/autonomous-motion.ts`：定义 `AutonomousMotionIntent`、`AutonomousMotionActorState`、`AutonomousMotionSnapshot`、`AutonomousMotionService`（`autonomous-motion@1`）及 `pony-v1` / `pony-v2` / `bird-v1` 走廊与几何常量。
2. 新增 `src/contracts/aircraft.ts`：定义 `aircraft-v1` 机身与螺旋桨几何常量。
3. 增量扩展 `src/contracts/command.ts`：新增 `StructureMobility = 'static' | 'pushable' | 'flying'`，为 `LggPlan` 增加可选字段 `title`、`mobility`、`massKg`、`motionIntent`。
4. 增量扩展 `src/contracts/services/world.ts`：为 `BrowserWorldState` 增加可选 `autonomousMotionState`，为 `StoredStructure` 增加可选 `mobility` / `massKg` / `motionIntent`，新增 `StructureCompileDiagnostic`、`StoredDynamicPropPose`、`DynamicPropsArchive`、`StoredDynamicPropsArchiveReadback`，并为 `BrowserWorldStore` 增加可选 `saveSettledDynamicProps` / `loadSettledDynamicProps` 与检查点/恢复动态姿态结转字段。
5. 增量扩展 `src/contracts/services/stored-structures.ts`：新增飞机空域常量与 `aircraftCorridorBounds`，为 `ModelStructurePlacementContext` 增加可选朝向/障碍/地形采样字段，为 `ModelStructurePreview` 增加可选 `reconciledModuleIds`。

## 兼容性与薄链核查

- 所有现有类型、必填字段与 `schemaVersion: 1/2` 存档/录制格式保持向后兼容，旧存档省略新增可选字段。
- 严格遵守薄链架构铁律：不改变 `construction-presentation` v2 不可变分段契约、不改变 `verifyCompiledStructureClearance` 或单一回合所有权。
