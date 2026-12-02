# D3-05 · 干净八通道的施工几何

I-02、BL-04 与 §7.3。采集档用来自同次编译的已占据格盒，按伴随轨迹逐 tick 更新可见实体。施工中的实体进入正常的 RGB、深度、世界法线、可见面 ID 与 TemporalV1。它们属于渲染场景，不创建 Rapier 刚体或碰撞器，也不加入存档、WorldPatch 或世界哈希。采集输出不混入 editor-assistance 线框、对话、DOM。

建议 C 在 `src/contracts/services/render.ts` 增加 `ConstructionCaptureGeometryService`（`construction-capture-geometry@1`）。`create(host: ConstructionPreviewHost)` 返回 `open(view, anchorMeters)`、`dispose()`，其中 `open` 沿用 `ConstructionPreviewRenderer['open']` 的入参，返回扩展现有 `ConstructionPreviewLease` 的 `bindings()`。`bindings()` 只返回当前可见盒，按声明顺序和原样盒下标排列。元素为 `{ readonly visualEntity: number; readonly moduleId: string; readonly boxIndex: number }`。`setModuleBoxes` 每个模块接收且只接收一次同次编译的盒序列，包括空序列。无待施工的清除帧，绑定为空。

H 在采集准备时调用 `sync()`，然后将 `bindings()` 同步合入当前帧的应用 ID 快照，最后提交原有 D3 四附件采集。应用按 `{ requestId, moduleId, boxIndex }` 分配确定的 ID，使用明确的施工语义类别。每个盒对应 SDK 的一个非 instanced draw item，I 使用该回执的原生 `visible-surface` 与 records 取材质槽、三角形编号和面法线。首次露出的像素允许原生 TemporalV1 motion-invalid，保留按 I 现有约定编码。

在 `admittedTick` 的采样之前，H 移除施工呈现并采用正式录制的世界修订，禁止同帧双份几何。取消或失败立即调用 `close`，同时撤除绑定。相同请求的盒排序来自 C 已冻结的 `ConstructionPresentationTrace`；重放和线上用相同变换与资产规格。当前轨迹只包含盒范围，施工档使用固定的专用 opaque 材质。逐材质同样出现在预览需要 C/D1 给同源盒保留材质来源，单独提案。
