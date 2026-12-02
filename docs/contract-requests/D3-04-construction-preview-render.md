# D3-04 · 世界空间施工预览

关联 BL-02、BL-04。E1 的 `ConstructionHandle` 控制固定步粗框、施工和取消。D3 用固定 SDK 的 `EditorAssistanceState` 提供按相机投影的世界空间预览。宿主提供已解析锚点及每模块的已编译占据盒，不需要把模型口令或事务句柄交给渲染。

建议 C 在 `src/contracts/services/render.ts` 发布 `ConstructionPreviewRenderService`（`construction-preview-render@1`），使用固定 SDK 的 type-only 宿主入参。

```ts
interface ConstructionPreviewHost {
  readonly world: World;
  readonly assets: Pick<AssetRegistry, 'create' | 'release'>;
}

interface ConstructionPreviewLease {
  setModuleBoxes(moduleId: string, occupiedLocalCells: readonly Aabb[]): void;
  sync(): boolean;
  close(): void;
}

interface ConstructionPreviewRenderer {
  open(view: Pick<ConstructionHandle, 'planId' | 'bounds' | 'modules' | 'phase' | 'tick'>,
    anchorMeters: Vec3): ConstructionPreviewLease;
  dispose(): void;
}

interface ConstructionPreviewRenderService {
  create(host: ConstructionPreviewHost): ConstructionPreviewRenderer;
}
```

`open` 提交粗框。包围盒及实心盒采用锚点相对的整数半开格点，Y 朝上，锚点以米传入并按 C 的 0.25 m 规则取整。H 以已经解析的同一个锚点贯穿预览和真实放置流程。有构造形状的模块应先传 D1 的非重叠占据盒，再由 E1 标记 ready，模块进度启动后逐步显示真实占据。暂无形状时只保留粗框。`sync` 在显示帧准备阶段读取 E1 当前工作状态，返回本次是否变更贡献。取消后立即移除当前贡献，合流或场景退出时主动 `close`。同一个预览器只持有一个计划。

SDK 辅助图形使用一次性 owner 与共享盒网格，无可选取原件、物理体、存档或权威世界写入。采集如何表示临时辅助图形由 H/I 另行核对。
