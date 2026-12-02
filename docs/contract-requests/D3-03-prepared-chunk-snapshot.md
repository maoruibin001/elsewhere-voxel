# D3-03 · 已准备区块候选的只读快照

关联 FX-01、TX-01、QS-06 和区块编辑时延门槛。D3 用 C 的 `ChunkPatchSnapshot` 读取中心区块和六个明确的同版邻块，异步准备网格和 Rapier 半开体素盒。现有 `ChunkPatchPublisher.prepare()` 只交出品牌句柄与新旧世界版本，可读快照在 `publish()` 后才公开。真实装配需在写入前从同一个待接纳候选准备渲染及碰撞。

建议在 `ChunkPatchPublisher` 增加 `readPrepared(prepared: PreparedChunkPatch)`。有效句柄返回 `{ snapshot: ChunkPatchSnapshot, dirtyBounds: readonly Pick<ChunkDiff, 'key' | 'bounds'>[] }`，其中候选世界的 `worldRevision` 为 `prepared.nextRevision`。只暴露变更边界，调用方据此合并实际触及共用面的邻块。每次 `readChunk` 继续返回调用方拥有的 cell buffer，允许 Worker transfer。未修改邻块沿用基线版本，缺块返回 `undefined`。过期、已消费、其他发布者和非法句柄返回 `undefined`。读取不消耗句柄，也不发布权威状态。

H 在固定步接纳点对应原品牌句柄复核候选和依赖的中心及邻块版本。先验证渲染及碰撞候选，按 C 的事务顺序成对发布。D3 不读取 C 私有索引，也不在渲染端重复应用部分 `ChunkDiff`。若 C 有已有候选发布口可提供等价语义，可沿用该入口。
