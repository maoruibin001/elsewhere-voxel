# D1-01 · 小屋配方契约与单事务放置 [TX-05]

当前草原世界支持独立小屋 ID、占地校验与一次建造撤销。`build` 的写入入口现在固定一层、默认棕门。D1 实现独立持久化配方库，保存两项可移植数据。请 C 在 `src/contracts/services/content.ts` 发布以下契约，并为当前世界计划器增加可选外观。

```ts
export interface HouseAppearance {
  readonly floors: 1 | 2;
  readonly doorColor: string;
}

export interface HouseRecipeRef {
  readonly name: string;
  readonly revision: number;
}

export interface HouseRecipe extends HouseRecipeRef {
  readonly schemaVersion: 1;
  readonly appearance: HouseAppearance;
  readonly parent?: HouseRecipeRef;
}

export type HouseRecipeWrite =
  | { readonly ok: true; readonly recipe: HouseRecipe }
  | {
      readonly ok: false;
      readonly reason: 'INVALID_NAME' | 'INVALID_APPEARANCE' | 'INVALID_REVISION' | 'NOT_FOUND' | 'CONFLICT';
      readonly message: string;
    };

export interface RecipeRegistry {
  list(): Promise<readonly HouseRecipe[]>;
  read(ref: HouseRecipeRef): Promise<HouseRecipe | null>;
  save(name: string, appearance: HouseAppearance, expectedRevision: number): Promise<HouseRecipeWrite>;
  copy(source: HouseRecipeRef, name: string): Promise<HouseRecipeWrite>;
}

export const RecipeRegistry = defineService<RecipeRegistry>('recipe-registry@1');
```

- `list` 返回每个名称的当前版本，并按名称的稳定字符串键排序。`read` 返回指定的不可变版本，未找到返回 `null`。
- 名称 NFC 归一化，修剪首尾空格，长度 1–40（UTF-16 代码单元），不含控制字符，大小写敏感。门色为六位 `#rrggbb`，保存统一用小写。外观只保留层数和门色。
- `save` 使用 `expectedRevision: 0` 新建。更新已有名称需要当前版本，写入新版本后旧版本仍可读取。`copy` 从指定的持久版本创建一个名称不同、从版本 1 起始的配方，记录 `parent`。创建与版本更新均在一笔严格的 IndexedDB 事务内更新版本和当前指针，同一名称发生写入冲突时不覆盖既有版本。
- D1 只存放配方自身的数据。库用同源独立数据库，世界检查点、放置、撤销与当前场景状态继续由 C 的世界存储处理。库不可用或其记录异常以 I/O 错误返回，保留已有数据。
- 请 C 允许 `planWorldCommand` 接受 `{ type: 'build'; appearance?: HouseAppearance }`。没有 `appearance` 时旧建造路径及默认值不变；传入时整体验证楼层、门色和当前几何限高，再走既有占地及安全验证、独立房屋 ID、单事务建造与一次撤销。非法参数应明确拒绝，且不改变世界。
- 请 C 在 `perf/budgets.json` 添加 `D1-recipe-storage`，样本 `copyMs` 至少 30 次，`p95Max: 100`。这是浏览器内已预热配方库复制的诊断预算。普通页面的输入反馈、粗盒、可进时延各由独立路径测量。

H 装配流程为从已提交的小屋读外观，保存到配方库；放置时读取界面选中的确切版本，按当前玩家的同一建造锚点和安全位置校验提交 `build`。配方发版或复制不会触发实例写入。旧实例的坐标、ID 与运行状态不进入配方。
