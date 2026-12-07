# 契约变更申请 WO5-01：调整飞机默认低空巡航高度与盘旋半径以保证默认视角可见

- **涉及文件**：`src/contracts/services/stored-structures.ts`（`v1.82`）
- **变更内容**：
  - `aircraftAltitudeMeters`: `6.5` → `3.8`（中心高度 `4.3 m`，仍高出草原最高树冠 `3.16 m` 达 `0.64 m`，高出玩家身高 `1.8 m` 达 `2.0 m`）
  - `aircraftOrbitRadiusMeters`: `5.5` → `3.2`（与低空飞鸟 `defaultBirdFlightIntent` 的 `3.2 m / 2.8 m` 处于同一默认视角可见空域）
- **原因**：原 `6.5 m / 5.5 m` 使刚建成的飞机整体位于第三人称跟随相机视锥体上沿之外，普通玩家发送「创建一个飞机」后在默认画面中完全看不到飞机。调整后不改变接口签名，保持所有旧存档、物理碰撞与 `aircraftCorridorBounds` 计算兼容。
