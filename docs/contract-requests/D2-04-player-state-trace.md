# D2 固定步玩家状态证据

请 C 在 `src/contracts/services/player-input.ts` 的 `player-input@1` 追加下列方法，适用 PL-01 和 §7 的玩家运动状态核对。

```ts
export interface PlayerKinematicState {
  x: number;
  y: number;
  z: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  rotationW: number;
  verticalSpeed: number;
  yaw: number;
  pitch: number;
  grounded: boolean;
}
export interface PlayerStateTrace {
  append(simTick: number, state: Readonly<PlayerKinematicState>): void;
  finish(): Blob;
}
export type PlayerStateTraceComparison =
  | { readonly equal: true; readonly comparedTicks: number }
  | { readonly equal: false; readonly divergence: {
      readonly simTick: number;
      readonly field: keyof PlayerKinematicState | 'firstTick' | 'endTick';
      readonly expected: number | boolean;
      readonly actual: number | boolean;
    } };

// 追加到 PlayerInputService
createStateTrace(firstTick: number, endTick: number): PlayerStateTrace;
compareStateTraces(expected: Blob, actual: Blob): Promise<PlayerStateTraceComparison>;
```

首尾包含在内，允许 tick 0，最多 36,001 行。一段输入实录如含初态，宿主先追加 `firstTick - 1` 的真实初态，再从 fixed record 阶段逐步追加。宿主可复用一个对象，直接读取玩家 Transform 位置和四元数、KCC grounded、模拟的垂直速度和视角 yaw/pitch。yaw/pitch 为弧度，取模拟侧视角值。已暂停或角色未移动的 tick 仍需记录。输入和世界事件仍用各自原有档案。宿主合并输入实录证据时，继续通过输入服务的追帧丢步门禁。候选、种子、SDK 和范围由宿主的 manifest 关联。

`append` 同步复制字段，拒绝缺 tick、重复 tick、超范围、非布尔 grounded 或非有限数。有效输入不分配对象。信息不足不能结束。完成产出一次性 Blob，比较时验证完整档案并返回第一个不同的 tick 和字段。比较按有限值的 IEEE-754 精确表示执行，区分 `-0` 和 `+0`。持久档是 EWPS v1，固定小端 64 位数值行和单字节 grounded，独立于输入档案。该档案用于核对玩家的公开运动状态。
