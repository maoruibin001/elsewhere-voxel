# D3-07 · 压缩体素结构的独立材质槽（BL-10）

两种输入在当前公共契约中不可区分。

1. 同一个 8 米区块里相接的左右柱由不同的真实结构部件拥有，底材都是 `stone`。原网格可以把共面的顶面合成一张四边形，现有一个 `stone` 槽无法只预览左柱。按材质 ID 或几何边界猜选中对象会同时修改右柱，或命中不同高度的表面。
2. 后建实体在同一位置覆盖同材质的先建实体，随后被移除。`prepareLayer` 中的颜色和占据完全相等，当前 `surfaceKeys` 可以为空；最新归属、可选部件与捕获 ID 都应恢复给实际剩余的实体。不能将最后导出的区块几何反推为持久身份。

## 最小渲染切点

请 C 扩展 `ChunkSurfaceService.prepare(snapshot, keys, options?)`。保留无 `options` 的现有行为。世界层或经批准的独立夹具就每个所请求区块给实际记录，D3 不根据三角形推断身份。

```ts
type ChunkSurfaceRef = Pick<Ref, 'entityId' | 'partId'>;

interface ChunkSurfaceOptions {
  /** Zero means no named owner. Other entries index owners[label - 1]. Length is 32³. */
  readOwners(key: ChunkKey): {
    readonly owners: readonly ChunkSurfaceRef[];
    readonly labels: Uint16Array<ArrayBuffer>;
  } | undefined;
  /** A root selects the actual parts of that root. Unknown and fully occluded targets add no slots. */
  readonly independentTargets: readonly ChunkSurfaceRef[];
}

interface ChunkSurfaceDrawBinding {
  readonly drawItemIndex: number;
  readonly slot: number;
  readonly ref: ChunkSurfaceRef;
  /** A dedicated material slot for this owner. False means the base slot can be shared. */
  readonly independent: boolean;
}
```

- `ChunkSurfaceArtifact` 增加可选 `drawBindings` 数组。`materialIds` 仍按实际 SDK slot 排列，允许不同独立槽有同一底材。每槽 `slotName` 与 `sourceKey` 都必须唯一，现有 admission 对 `sourceKey === materialIds[index]` 的检查因此要按有归属的新输出调整。`drawBindings` 只公开真正产生可见几何的已知区块拥有者。H 用当前 `worldId` 补齐 `Ref`，用实际 `visualEntity` 和槽索引绑定 `surface-render@1`。H 只把 `independent` 的槽放入 `SurfaceRenderBinding`；其余 draw 共享基材槽。
- 同一几何版用底材与真实部件身份分隔可见 draw，但只给请求的真实部件拆独立材质槽。同一部件横跨多个区块时，两个区块映射到同一个稳定 `Ref`。隐藏面仍由占据决定。Rapier 区块碰撞仍由原始占据合并，不读取 owner 数据。
- D3 可先实测 Worker 纯 CPU 和独立 native。这一步不依赖 C 把原版数据写入存档。

## 耐久和采集接线

- D1 编译已经给同一次施工 `moduleRanges`。C 可在 `StoredStructure` 新增可选、经同次编译验证的 part 归属范围，随原 ops 一起保存与移动。每段用 moduleId 作为稳定 partId，显示名独立。旧档无法恢复的模块不得补造；至少保留真实结构根身份。相同单元格上的后一份已存结构覆盖前一份，包括相同材质。C 的版差应报告归属变化导致的表面无效化，即使占据和底材相同。
- 移动、缩放、重开、撤销和回放使用同一持久归属投影。预览和取消同 revision，H 需要原生 render-only 的材质槽映射替换入口，或在选择改变时单独准备可见候选。现行 paired admission `stage` 拒绝同 revision，且重接纳 Rapier，因此不能用它假装视觉预览是世界新版本。
- I 的 `RawEntityBinding.draws` 目前只能覆写 `part` 和 `semantic`。同一原生区块多根需要可选 per-draw `instance`，沿用同源真实 `drawItemIndex`。缺省保留早期记录的 entity-level instance。离线与在线应消费同一稳定 `Ref`/display binding 投影，再独立核对同帧 instance/part/semantic 和 RGB。
