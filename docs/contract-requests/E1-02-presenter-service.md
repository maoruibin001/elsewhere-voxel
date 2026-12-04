# E1-02 · 固定步施工演出服务

建议 C 在 `src/contracts/services/presenter.ts` 发布 `presenter@1`。E1 私有排程原型仅依赖已有的 `LggPlan`，覆盖 BL-01 的粗框和 BL-02 的施工演出。H 仍负责通过现有接纳路径处理结构事务。BL-04 的安全进入与实体完成时间需沿该路径独立实测。

## 服务接口

```ts
interface PresenterService {
  open(plan: LggPlan, timing: ConstructionTiming): ConstructionHandle;
  close(handle: ConstructionHandle): boolean;
}

interface ConstructionTiming {
  readonly firstTick: number;
  readonly previewTicks: number;
  readonly moduleTicks: number;
  readonly mode: 'staged' | 'together';
}

interface ConstructionModuleView {
  readonly moduleId: string;
  readonly bounds: Aabb;
  readonly startTick: number | null;
  readonly finishTick: number | null;
  readonly progress: number;
}

interface ConstructionHandle {
  readonly planId: string;
  readonly bounds: Aabb;
  readonly modules: readonly ConstructionModuleView[];
  readonly phase: 'preview' | 'building' | 'completed' | 'cancelled';
  readonly tick: number;
  readonly skipped: boolean;
  readonly admissionStarted: boolean;
  markReady(moduleId: string): boolean;
  requestSkip(): boolean;
  requestCancel(): boolean;
  beginAdmission(): boolean;
}
```

服务在 `growth` 阶段按固定顺序推进打开的句柄，绝对 tick 来自内核，`firstTick` 为句柄打开后将处理的首个固定步。`open` 校验并冻结边界，保留计划声明顺序，预先分配状态。读端可在演出帧直接访问稳定的句柄与模块视图。每次读取进度和阶段都反映当前 tick，采证时由调用方复制时间、阶段与模块标量。`close` 将句柄从调度器移除，处理接纳成功、明确拒绝或取消后的清理。服务应限制同时打开的句柄数。

`markReady` 只接收本计划内模块 ID，标记已校验、已备妥的实际预览数据。在同一固定步内有多个标记时，模块可见顺序由计划和依赖决定。`staged` 使用稳定拓扑顺序，同批就绪且无相互依赖的模块一起生长。`together` 等所有模块就绪再共享一个生长起点。D1 提供计划边界和依赖，宿主先统一为其渲染空间的轴对齐边界，E1 原样保留单位和坐标。

## 玩家入口与接纳

1. H 收到通过校验的 Codex 结构计划后打开句柄。渲染端依照 `bounds` 显示整体粗框，至少保留一个固定步，再用各模块的 `progress` 控制原创建造演出。当前完整回执可以同时标记所有模块，等到实际的分块预览数据就绪后才标记对应 ID。
2. 跳过只让就绪模块在下一次允许生长的固定步结束演出。提前跳过仍保留最短粗框和实际数据就绪等待。H 将跳过和取消记录到可重放输入的同一 tick 归属。相同计划、就绪事件与玩家输入顺序在重放时给出相同的阶段和进度。
3. 明确取消优先于同一固定步的跳过，也可以撤掉演出已完成但接纳还未开始的临时预览。`beginAdmission()` 是提交入口的一次性许可。H 在 `admit` 阶段检查完整事务前提，处理 `completed` 且无排队取消的句柄，并在正要调用现有接纳路径时取此许可。接纳后玩家的撤销应走既有可逆世界事务。持久日志、几何/碰撞接纳、世界哈希和 episode 记录均由既有事务路径负责。

当前 E1 原型调用者为定向测试和性能场景。公共服务注册及普通玩家体验须等 C 冻结契约并由 H 接通真实 Codex 路径。建议在性能门禁登记 `E1-construction-growth` 的 `previewScheduleMs` 每次 ≤ 2 ms（p95，200 批）和 `growthTickMs` 每次 ≤ 0.2 ms（p95，3,600 批）。两个样本指标均以 16 个独立任务为一批并折算单任务 CPU 时间；端到端渲染、首个施工和进入时延另行实测。
