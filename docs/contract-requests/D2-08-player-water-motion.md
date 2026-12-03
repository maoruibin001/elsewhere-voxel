# D2-08 · 固定步玩家浸水运动

能力 `FX-06` 的玩家部分，供 `DY-02` 后续实际泳池速度回归使用。

请求在 `player-input@1` 的 `PlayerMotionPort` 增加两个可选只读入口，并让 `move` 接受可选的第二个参数。

```ts
move(keys: Pick<ReadonlySet<string>, 'has'>, horizontalSpeedScale?: number): boolean | void;
readWaterBody?(feetMeters: [number, number, number]): number;
readWaterWorld?(): Pick<WaterWorldSession, 'sampleImmersion'> | undefined;
```

`readWaterBody` 将当前真实物理胶囊脚底的米制 XYZ 写入复用向量，返回从脚底到胶囊顶的米制总高。演员尚未就绪时返回 0。`readWaterWorld` 返回已经接到当前场景的 F 会话只读采样端，缺少水场时返回 `undefined`。不把 Rapier 或渲染对象交给玩家模块。

D2 在固定 `control` 阶段采上一已完成水场状态。在固定 `physics` 阶段把可信 `speedScale` 传给宿主，仅乘到水平速度。干地、缺省服务、无有效胶囊或无效采样均恢复现有水平速度，暂停时不采样、不移动。现有单参数运动函数继续兼容。相机、跳跃、日志字节和种子不变。带水的在线和离线场景使用同样的可选端口并还原同一水场状态。
