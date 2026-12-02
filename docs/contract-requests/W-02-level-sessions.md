# W-02 · 关卡切换、存档槽和底图

对应 WB-01、WB-05。旧 Web 的普通入口先选择场景，场景布局、对话和镜头随之切换。体素宿主同时需要让同一地图的不同存档槽彼此独立，并保留老的 `prairie` 存档。

## W 服务的增量

由 C 在 `src/contracts/services/levels.ts` 冻结以下只读消费形状。现有 `LevelService.list/get/prepare` 保留。

```ts
export interface LevelSaveSelection extends LevelRef {
  readonly slotId: string;
}

export interface LevelSessionTarget {
  readonly level: LevelCatalogEntry;
  readonly slotId: string;
  readonly storageSlot: string;
}

export interface LevelSwitchCandidate {
  readonly target: LevelSessionTarget;
  readonly initialTerrain: WorldPatch | null;
}

export interface LevelSwitchFailure {
  readonly ok: false;
  readonly code: LevelFailure['code'] | 'SAME_SESSION' | 'STALE_CANDIDATE' |
    'INVALID_HEAD' | 'ALREADY_QUEUED' | 'CANCELLED' | 'PUBLISH_REJECTED' | 'SESSION_CLOSED';
  readonly path: string;
  readonly message: string;
}

export interface LevelSwitchReceipt {
  readonly ok: true;
  readonly admittedTick: number;
  readonly previous: LevelSessionTarget | null;
  readonly active: LevelSessionTarget;
  readonly worldRevision: number;
}

export type LevelSwitchHead = Pick<StoredWorldHead, 'slot' | 'worldRevision'>;

export interface LevelSession {
  active(): LevelSessionTarget | null;
  prepare(selection: LevelSaveSelection, context: Omit<LevelPreparationContext, 'worldRevision'>):
    { readonly ok: true; readonly candidate: LevelSwitchCandidate } | LevelSwitchFailure;
  queue(candidate: LevelSwitchCandidate, head: LevelSwitchHead, publish: (simTick: number) => boolean):
    Promise<LevelSwitchReceipt | LevelSwitchFailure>;
  cancel(candidate: LevelSwitchCandidate): boolean;
  close(): void;
}

// 在 LevelService 加入
createSession(initial?: { readonly selection: LevelSaveSelection; readonly head: LevelSwitchHead }): LevelSession;
```

- 一个内核实例同一时间拥有一个 W 关卡会话。`initial` 仅用于启动时接纳已恢复并校验的场景。已运行后的切换只从固定 `admit` 阶段发布。
- 存档槽短名从 1 到 48 个 ASCII 字母、数字、连字符或下划线组成，首字符为字母或数字。槽键由地图的精确 `id`、修订和槽短名构成 `level:<id>@<revision>:<slotId>`。`prairie@1/default` 使用既有 `prairie` 键。启动 `initial` 也需校验键名；H 注册现存草原的无补丁目录项即可沿用原档，不复制布局。
- `prepare` 的固定 `worldRevision: 0` 仅描述生成新档时的不可撤销底图。目标已有存档时直接恢复目标的完整持久状态。有效新选项令前一候选过期。旧票据、头的槽名不匹配、取消或发布失败均保留活动目标。
- `queue` 的 `candidate` 必须是原对象。H 先冷准备并保留目标的 C 存档拥有权，实际验证同源网格、Rapier 支撑和首个完成绘制。固定回调只把已经就绪的场景和存档指针作为一组切换，回调不得重入 W 或调用世界写入。回调返回 `true` 时 W 同 tick 更新活动目标。返回 `false` 或抛错时 H 保持旧指针不动，W 返回 `PUBLISH_REJECTED`。候选使用的画布、Worker 和存档句柄由 H 回收。

## C 与 H 的底图衔接

`StoredStructureService.planAdd` 是可撤销的玩家建造，并会推进到版本 1。关卡启动不能用它提交初始地形。建议 C 添加 `prepareLevelInitialState(initial: BrowserWorldState, level: LevelCatalogEntry, patch: WorldPatch | null): { readonly ok: true; readonly state: BrowserWorldState } | WorldStoreFailure`。该函数复用 C 的压缩格点校验，从版本 0 生成可持久、不可撤销的关卡底图。

持久快照应保留精确关卡身份、底图压缩盒及出生位姿（或冻结且能在离线解析的等价字段）。C 的区块投影用底图与玩家编辑在一次权威准备中生成网格及碰撞。C 的撤销、检查点和哈希保留该底图；相同初始编辑下，不同关卡身份或底图应产生不同的权威摘要。旧场景快照省略该字段仍可打开和回放。W 不新增存储或发布区块的入口。

H 保留实际活动场景和存档锁，先打开并验证目标槽的独立候选。OpenWorld 当前会在首次取得锁时建立目标槽的初始持久头，即使随后 GPU 失败。若要连这个完整的初始头也一起延迟，请由 C 让 `StoreService` 提供耐久认领前的候选读取能力。当前 W 只保证失败不会发布选择、覆盖旧槽或提交半完成世界；初始头是否已被 C 建立由 H 诊断记录。
