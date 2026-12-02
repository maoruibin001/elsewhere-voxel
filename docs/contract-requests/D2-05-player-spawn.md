# D2-05 · 持久世界中的安全出生点

PL-01 与 TX-04 共用需求 §2 的重开流程。固定出生点若已被持久结构占据，角色需要从上方或附近的可站立位置进入世界。查询在还原的实体与区块碰撞完成原生同步后进行，在线和离线初始装配共用。角色不会恢复上次关闭时的位置。

## 拟新增 `src/contracts/services/player-spawn.ts`

```ts
export interface PlayerSpawnRequest {
  readonly originMeters: Vec3;
  readonly capsule: { readonly radiusMeters: number; readonly halfSegmentMeters: number };
}

export interface PlayerSpawnProbe {
  sweepCapsule(query: {
    readonly centerMeters: Vec3;
    readonly motionMeters: Vec3;
    readonly capsule: PlayerSpawnRequest['capsule'];
  }):
    | { readonly ok: true; readonly truncated: boolean;
        readonly hits: readonly { readonly fraction: number; readonly upNormal: number }[] }
    | { readonly ok: false };
}

export type PlayerSpawnResult =
  | { readonly ok: true; readonly centerMeters: Vec3; readonly relocated: boolean }
  | { readonly ok: false; readonly code: 'SPAWN_INPUT_INVALID' | 'SPAWN_QUERY_FAILED' | 'SPAWN_NO_SAFE_POSITION' };

export interface PlayerSpawnService {
  choose(request: PlayerSpawnRequest, probe: PlayerSpawnProbe): PlayerSpawnResult;
}

export const PlayerSpawnService = defineService<PlayerSpawnService>('player-spawn@1');
```

`Vec3` 沿用 `src/contracts/world.ts` 的米制 Y-up 形状。`originMeters` 为胶囊中心，`halfSegmentMeters` 为两个球心之间的半长。传入零位移时，回调返回全部重叠或已截断的结果。非零位移返回第一碰撞批次，`fraction` 在 [0,1] 内，`upNormal` 为固体表面朝外法线的 Y 分量。结果必须来自与角色移动相同一刻的原生固体，过滤本角色和传感器。接口不传递物理引擎对象。

成功位置有完整胶囊净空与向上支撑。固定出生点安全时坐标原样返回。固定点被阻挡或悬空时，搜索有限的确定性邻域。失败时场景拒绝正式出场，保留持久世界并向宿主返回原因。服务只读，H 在正常出生前使用现有原生角色同步将成功位置应用到角色；查询不触发额外模拟 tick。
