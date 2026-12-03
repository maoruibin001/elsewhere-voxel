# D3-06 · 原生表面材质呈现（BL-10）

C 请发布 `src/contracts/services/surface-render.ts` 的 `SurfaceRenderService`，令牌 `surface-render@1`。D1 提供预览方案，C 提供当前耐久有效覆写，H 提供场景中实际拥有独立材质槽的稳定目标。D3 只同步渲染材质，不修改权威世界、物理或存档。

```ts
interface SurfaceRenderBinding {
  readonly ref: Ref;
  readonly entity: EntityHandle;
  readonly slot: number;
  readonly baseMaterial: AssetHandle<'material'>;
}

interface SurfaceRenderInput {
  readonly worldId: string;
  readonly sessionEpoch: number;
  readonly worldRevision: number;
  readonly bindings: readonly SurfaceRenderBinding[];
  readonly committed?: Pick<StoredSurfaceProjection, 'worldId' | 'worldRevision' | 'read'>;
  readonly preview?: SurfaceEditPlan;
}

type SurfaceRenderResult = { readonly ok: true; readonly changedSlots: number } | {
  readonly ok: false;
  readonly reason: 'STALE_SCOPE' | 'INVALID_BINDING' | 'NATIVE_UPDATE_FAILED';
  readonly message: string;
};

interface SurfaceRenderSession {
  present(input: SurfaceRenderInput): SurfaceRenderResult;
  dispose(): void;
}

interface SurfaceRenderService {
  bind(host: { readonly world: World; readonly assets: Pick<AssetRegistry, 'create' | 'release' | 'validate'> }): SurfaceRenderSession;
}
```

- `present` 在打开、预览、提交、取消、撤销及绑定重建时调用。`bindings` 是当前场景全部可独立编辑材质槽，H 为每槽提供未覆写前的基材，包含正常门框颜色等其他路径的最新效果。预览和持久材料共同决定有效值。预览部件比同次整根预览优先。省略 `preview` 显示 `committed`，省略 `committed` 使用基材。
- 一个真实槽只对应一个绑定。已存在多个 draw 共用该槽时，需要先由其网格生产方拆出独立的槽，才允许承诺部件级编辑。整根覆写展开到绑定提供的全部该根槽位；部件覆写只命中给定稳定 `Ref`。
- 拒绝陈旧世界及非法目标批，保留上次成功显示。失败前不保留任何新材质。关闭或换场释放会话拥有的材质和纹理。当实体仍在场且槽仍由本会话占用时，关闭前恢复基材。
- 原生引擎对象仅由 H 创建场景时传入渲染适配器，参考 `water-surface-render@1`。跨玩法模块只传 `Ref` 和 C、D1 的语义类型。
- `changedSlots` 统计 ECS 实际更新。H 应等待同一正式绘制得到真正画面后回执，如需验证离线逐帧匹配，须在 I 的重渲染入口传入同一版 `committed`。
