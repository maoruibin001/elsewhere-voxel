# D1-03 · BL-10 材质目录与版本化预览

BL-10 需要菜单和对话共用一份目录，按同一版本重放材料，并允许取消整批预览。D1 请求在 `src/contracts/services/material.ts` 发布下列窄口。现有 `MaterialDef` 继续承载材质 ID、密度、可燃性和语义分类。

```ts
export type SurfaceCategory = 'stone' | 'wood' | 'metal' | 'cloth' | 'glass' | 'emissive';

export interface SurfacePresetRef {
  readonly id: MaterialId;
  readonly revision: number;
}

export interface SurfaceAppearance {
  readonly preset: SurfacePresetRef;
  readonly category: SurfaceCategory;
  readonly tint: Vec3;
  readonly roughness: number;
  readonly metallic: number;
  readonly emissive: number;
  readonly normalStrength: number;
  readonly wetness: number;
}

export interface SurfacePreset extends SurfacePresetRef {
  readonly name: string;
  readonly material: MaterialDef;
  readonly appearance: SurfaceAppearance;
}

export interface SurfacePatch {
  readonly preset?: SurfacePresetRef;
  readonly values?: Partial<Omit<SurfaceAppearance, 'preset'>> & { readonly preset?: MaterialId };
}

export interface SurfaceScope {
  readonly worldId: string;
  readonly sessionEpoch: number;
  readonly worldRevision: number;
  readonly selectionToken: string;
}

export interface SurfaceSelection {
  readonly scope: SurfaceScope;
  readonly targets: readonly { readonly ref: Ref; readonly appearance: SurfaceAppearance | null }[];
}

export interface SurfaceEditPlan {
  readonly scope: SurfaceScope;
  readonly changes: readonly { readonly ref: Ref; readonly appearance: SurfaceAppearance }[];
}

export type SurfaceEditFailure = {
  readonly ok: false;
  readonly code: 'INVALID_INPUT' | 'UNKNOWN_PRESET' | 'EMPTY_SELECTION' | 'STALE_SCOPE' | 'STALE_PREVIEW' | 'RESOURCE_LIMIT';
  readonly message: string;
};

export interface SurfacePreviewSession {
  read(): { readonly previewRevision: number; readonly plan: SurfaceEditPlan } | null;
  preview(scope: SurfaceScope, patch: SurfacePatch):
    | { readonly ok: true; readonly previewRevision: number; readonly plan: SurfaceEditPlan }
    | SurfaceEditFailure;
  prepareCommit(expectedPreviewRevision: number): { readonly ok: true; readonly plan: SurfaceEditPlan } | SurfaceEditFailure;
  cancel(): void;
}

export interface MaterialRegistry {
  list(): readonly SurfacePreset[];
  read(ref: SurfacePresetRef): SurfacePreset | undefined;
  material(id: MaterialId): MaterialDef | undefined;
  bindPreview(readSelection: () => SurfaceSelection | undefined): SurfacePreviewSession;
}

export const SurfacePresets = defineRegistry<string, SurfacePreset>('surface-presets@1');
export const MaterialRegistry = defineService<MaterialRegistry>('material-registry@1');
```

- D1 登记原版公开的 18 个预设 ID 和素材类别，造型、色板数据和试件使用原创内容。键为 `id@revision`，`read` 接受确切历史版本，`material` 返回该 ID 的当前最高注册版本。原有 `stone` 保留只读物性回查。D3 用 `appearance.tint` 的线性 RGB，不从十六进制重新量化已经提交的覆写。
- H 先用当前真实世界解析 ID、组、标签、部件或 UI 选择，供回调返回实际授权目标。模型只取得由 H 给本回合分配的引用。D1 不接受模型提供的坐标、组释义或可信快照。重开、切关、世界版本变化和选择变化会使旧预览提交失效。
- `tint` 为三个 0–1 线性分量，roughness/metallic/wetness 为 0–1，emissive 为 0–50，normalStrength 为 0–2。应用明确预设时先载入预设，随后应用此次数值。没有预设时保留目标当前参数，目标没有表面时使用默认石灰石。预设身份与类别如随 values 传入，只允许与有效预设一致。空值、类型/范围不合法、未授权目标、重复原件、未知版本均整批拒绝。
- 输出是不可变提案。预览不写世界，取消清临时层。H 成功完成一次 C 事务后清预览；同一计划的并发和重试沿用 C 的原请求号、作用域和版本校验。原版单批部件上限为 16,384。D1 只做冷路径，正式性能场景预计测 100 个表面的 P95，申请 `D1-material-preview.previewMs` 至少 120 次、p95 ≤ 5 ms。
- C 后续另提供有权威版本、可撤销和可重放的表面覆写。当前 `StoredStructure.ops` 只有压缩盒 `materialId`，还需稳定 Ref 或压缩盒所属分组，以及持久化 exact preset revision + appearance。H 与 D3 以同一提交版号应用临时材质和正式材质。地面与部件的属性变化不改变或重建占据编辑。PH-02 根据选中预设密度更新需要重算的动态刚体。
