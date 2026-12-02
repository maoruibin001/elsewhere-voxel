# D2-06 · 固定步全景相机与输入归档

PL-02 的 F6、WASD 与滚轮由现有玩家输入的 `input` 阶段采样，在 `control` 更新相机后分派角色输入。原版 `project/Source/ProjectLC/PrairieView.cpp` 在进入时按角色控制朝向向后 35 m、向上 27 m，平移 40 m/s，滚轮每档改变 4°，范围 24°–108°。进入与退出沿用同一世界，角色控制朝向和位置独立于全景状态。相机读取不推进模拟。

## 新增 `src/contracts/services/player-camera.ts`

```ts
export interface PlayerCameraAnchor {
  x: number;
  y: number;
  z: number;
  yawRadians: number;
}

export interface PlayerOverviewPose extends PlayerCameraAnchor {
  pitchRadians: number;
  horizontalFovRadians: number;
}

export type PlayerCameraSnapshot =
  | { readonly mode: 'player'; readonly horizontalFovDegrees: number }
  | { readonly mode: 'overview'; readonly horizontalFovDegrees: number;
      readonly positionMeters: Vec3; readonly yawRadians: number };

export interface PlayerCameraService {
  mode(): PlayerCameraSnapshot['mode'];
  /** Reads into caller-owned storage, or returns false in player view. */
  readOverview(out: PlayerOverviewPose): boolean;
}

export const PlayerCameraService = defineService<PlayerCameraService>('player-camera@1');
```

## 在 `player-input@1` 追加字段和方法

```ts
// PlayerMotionPort
  /** Copies the current actor center and follow-camera yaw. Unready scenes return false. */
  readCameraAnchor?(out: PlayerCameraAnchor): boolean;

// PlayerInputSample
  /** One F6 press at this fixed tick, without keyboard autorepeat. */
  readonly overviewToggle?: true;
  /** Signed wheel detents in [-64, 64]. Positive zooms in. Omit zero. */
  readonly overviewWheel?: number;

// PlayerInputLog
  /** Camera state immediately before its first sample. Omit the fresh default. */
  readonly initialCamera?: PlayerCameraSnapshot;

// PlayerInputService
  /** Queues a signed integer wheel detent count for the next fixed tick. */
  addWheelSteps(steps: number): boolean;
```

摄像机运行时状态与旧视角朝向分开。初始快照记录 FOV，包括退出全景后仍保留的滚轮值。全景初态另带镜头坐标和 Y-up 偏航角。FOV 是水平角度，宿主按 SDK 相机所需转换到垂直角。未带快照时从普通角色镜头和默认 90° 水平全景 FOV 开始。暂停行须省略两个全景操作字段。滚轮为非零安全整数，快照 FOV 为 24–108 的整数且坐标和角度有限。旧日志中不新增占用的按钮位，现有键掩码和 `schemaVersion: 1` 语义保留。

请 C 扩展 `EWPI` 读写。无全景操作和初始相机状态时沿用原有 v1 字节布局。包含全景字段时由编码器发布向后读取兼容的 v2 线格式，由 C 确定实际位布局；v2 需支持可选开场相机快照和每行全景操作、拒绝非法字段。世界 JSON 实录保留同一份 `PlayerInputLog`。开场已经处于全景，或之前滚轮值已改变，在此后启动十分钟录制都应有足够数据重放。
