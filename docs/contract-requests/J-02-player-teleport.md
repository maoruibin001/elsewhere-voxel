# J-02 · 玩家即时传送的宿主端口 [RL-01]

请 C 冻结 `src/contracts/services/player-teleport.ts`（建议 v1.64），由 J 提供 `player-teleport@1`。RL-01 验收要求区分被挡、无支承与实际落地。D2 的出生恢复会在被挡时搜索邻域，RL-01 在明确请求点被挡时要直接拒绝。J 复用同一种原生角色胶囊查询，由 H 通过场景端口传入固定步的真实碰撞、位移和读回。

## 拟签名

```ts
type TeleportFeet = [number, number, number];

interface PlayerTeleportStamp {
  readonly worldId: string;
  readonly sessionEpoch: number;
  readonly worldRevision: number;
}
interface PlayerTeleportAuthorization extends PlayerTeleportStamp {
  readonly origin: 'ui.text' | 'companion.text';
  readonly rawText: string;
  readonly target: Ref;
  readonly allowAirborne?: true;
}
interface PlayerTeleportRequest {
  readonly requestId: string;
  readonly authorization: PlayerTeleportAuthorization;
}
type PlayerTeleportReason = 'INVALID_REQUEST' | 'REQUEST_MISMATCH' | 'BUSY' | 'STALE_SCOPE'
  | 'TARGET_GONE' | 'PLAYER_UNAVAILABLE' | 'QUERY_FAILED' | 'BLOCKED'
  | 'NO_SUPPORT' | 'LANDING_FAILED' | 'CANCELLED';
interface PlayerTeleportReceipt {
  readonly requestId: string;
  readonly status: 'applied' | 'rejected';
  readonly reason: PlayerTeleportReason | null;
  readonly playerWords: string;
  readonly target: Ref | null;
  readonly simTick: number | null;
  readonly fromFeetMeters: readonly [number, number, number] | null;
  readonly requestedFeetMeters: readonly [number, number, number] | null;
  readonly snappedFeetMeters: readonly [number, number, number] | null;
  readonly landedFeetMeters: readonly [number, number, number] | null;
  readonly landingErrorMeters: number | null;
  readonly supported: boolean | null;
  readonly supportRef: Ref | null;
  readonly blockerRef: Ref | null;
}
interface PlayerTeleportCollision {
  ref: Ref | null;
}
interface PlayerTeleportFloor extends PlayerTeleportCollision {
  yMeters: number;
  upNormal: number;
}
interface PlayerTeleportHost {
  readStamp(out: { worldId: string; sessionEpoch: number; worldRevision: number }): boolean;
  readPlayerFeet(out: TeleportFeet): number;
  readTargetFeet(target: Ref, out: TeleportFeet): 'ok' | 'missing' | 'unavailable';
  overlapCapsule(centerMeters: Vec3, out: PlayerTeleportCollision): 'clear' | 'blocked' | 'unavailable';
  raycastDown(fromMeters: Vec3, distanceMeters: number, out: PlayerTeleportFloor): 'hit' | 'miss' | 'unavailable';
  commitLanding(centerMeters: Vec3, grounded: boolean, actualFeetOut: TeleportFeet): boolean;
}
interface PlayerTeleportSession {
  request(request: PlayerTeleportRequest): Promise<PlayerTeleportReceipt>;
  close(): void;
}
interface PlayerTeleportService {
  bind(host: PlayerTeleportHost): PlayerTeleportSession;
}
```

授权由 H 从玩家本轮明确请求和受信选中的原件构造，稳定 ID、原话和当前场景代数在本地保存。模型只能从当次临时引用提议目标，位置及 airborne 选项的授权由宿主核对。目标不唯一时由 H 先澄清。授权请求从宿主正常命令入口进入。J 固定 `admit` 只处理已经排队的玩家瞬时效果，不直接写编辑历史或持久世界版本。H 负责按真实 `simTick` 归档效果和同请求复读。

`readPlayerFeet` 写真实胶囊脚底，返回该胶囊中心距脚底的米值（原版 scaled half height）；不可用时返回 0。`readTargetFeet` 同步取本轮已授权原件的当前世界落脚锚点，例如在喷泉旁由受信场景算出的对应空地位置。`overlapCapsule` 采用当前玩家胶囊，忽略玩家自己和感应体。`raycastDown` 提供第一原生命中的 Y、法线 Y 和已绑定的稳定引用，以 45° 为可走法线门槛。`commitLanding` 必须原子处理位移和读回。如原生位移失败或落脚与目标差超过 1 cm，应回滚位置及原速度并返回 false。成功才立即清速度和同步原生触发占用，写实际脚底。`readStamp` 返回 false 表示场景或物理不可查询；普通输入等待规划、暂停控制和没有实体编辑中的 writeback 不应改变已提交场景的查询能力。

原版 `LCPlayerControl.cpp` 的短支承半径是 0.50 m，胶囊离地量是 0.01 m。先检查请求点被挡，再查脚下支承。空中点在未明确授权直接落空时，先搜索同水平位置向下 50 m，再搜索上下 300 m 的最高面，最后按原先顺序考察同点和沿两水平轴各 ±1.5 m 的候选。候选和最终落点均复核，缺地形、被挡、原生位移失败保留原位置。原版默认一次传送不进入编辑撤销世界状态，H 应以瞬时效果日志记录。J 保留一条待处理请求和 256 条近期回执，宿主继续拥有会话和重放级权威去重。
