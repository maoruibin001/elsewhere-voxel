# D2 录像输入实录接口

请 C 在 `src/contracts/services/player-input.ts` 的 `PlayerInputService` 追加以下方法，适用 PL-01 与 §7。

```ts
startEpisodeRecording(): { readonly firstTick: number; readonly endTick: number; readonly tickRateHz: 60 };
finishEpisodeRecording(): PlayerInputLog;
cancelEpisodeRecording(): void;
```

开始返回从下一 tick 起、包含两端的 36,000 tick 区间。调用方在内核推进函数之外开始、结束或取消，最后一次内核推进必须成功返回。一个玩家服务同一时刻只能实录一个区间，实录与回放互斥。历史仍由 `readInputLog()` 返回最近 4096 tick。

未录满时结束会报错并允许继续录制。区间内丢弃鼠标事件、丢弃固定步、实际频率偏离 60 Hz 或 tick 编号不连续，结束时拒绝返回日志并释放当前实录。含末 tick 的帧如有追帧丢弃也拒绝发布。取消释放实录，保留已有历史。区间满后不再存入后续 tick。

成功完成后调用方将原 v1 日志及开始返回的区间、候选身份、候选种子一起传给 C 的 `encodePlayerInputEpisode`。视频通道和世界事件仍由各自采集入口负责。
