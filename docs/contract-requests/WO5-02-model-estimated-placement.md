# 契约变更申请 WO5-02：模型自主估算摆放位置（`LggPlan.placement`）与脱敏空间上下文（`ModelSceneContext`）

- **涉及文件**：
  - `src/contracts/command.ts`（`v1.83`）：`LggPlan` 增加可选字段 `placement?: { readonly forwardMeters: number; readonly rightMeters: number }`。
  - `src/contracts/services/planner.ts`（`v1.83`）：`ModelPlanOptions` 增加可选字段 `sceneContext?: ModelSceneContext`，以玩家当前位置与朝向为原点提供已有结构的相对方位与尺寸摘要（零宿主内部 ID、零路径泄漏）。
- **原因**：原宿主在 `scene.buildAnchor()` 中将一切造物位置硬编码为玩家正前方 `6.5 m`，导致模型无法响应「左边」「右边」「水池旁边」「近一点」「远处」等空间语义，也无法根据造物体积和周围已有结构估算合理距离。新增可选字段完全向后兼容所有旧夹具与模板。
