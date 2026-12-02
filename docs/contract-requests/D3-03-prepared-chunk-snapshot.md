# D3-03 · 已准备区块候选的只读快照

关联 FX-01、TX-01、QS-06 和区块编辑时延门槛。D3 用 C 的 `ChunkPatchSnapshot` 读取中心区块和六个明确的同版邻块，异步准备网格和 Rapier 半开体素盒。现有 `ChunkPatchPublisher.prepare()` 只交出品牌句柄与新旧世界版本，可读快照在 `publish()` 后才公开。真实装配需在写入前从同一个待接纳候选准备渲染及碰撞。

C 在候选 `def3639` 提供 `publisher.inspectPrepared(prepared)`。对于有效句柄返回 `{ ok: true, snapshot, changedChunkKeys }`，否则返回 `ChunkPatchFailure`。键包含删除，排除无实际变化的区块。候选世界的 `worldRevision` 为 `prepared.nextRevision`。D3 的 `dirtyChunkSurfaceKeys(changedChunkKeys)` 会把变化键扩展到有效的六个面邻块。以后若提供变更范围，该函数也接受 `Pick<ChunkDiff, 'key' | 'bounds'>` 来减少工作。每次 `readChunk` 继续返回调用方拥有的 cell buffer，允许 Worker transfer。未修改邻块沿用基线版本，缺块返回 `undefined`。读取不消耗句柄，也不发布权威状态。`cancel(prepared)` 用于释放未接纳候选。

H 在固定步接纳点对应原品牌句柄复核候选和依赖的中心及邻块版本。先验证渲染及碰撞候选，按 C 的事务顺序成对发布。D3 不读取 C 私有索引，也不在渲染端重复应用部分 `ChunkDiff`。若 C 有已有候选发布口可提供等价语义，可沿用该入口。
