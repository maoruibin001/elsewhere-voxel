# E2-03 · 本地规划调用取消

能力 AI-06、BL-02。应用需要在玩家取消待处理指令、关闭页面或连接丢失时，停止消费未发完的模型结果。`planner@1` 保留入口和返回形状。

```ts
export interface ModelPlanOptions {
  readonly accepts?: 'structure-v1';
  readonly signal?: AbortSignal;
}
```

`signal` 只约束这次 `plan()` 读取，不序列化到 HTTP 请求。`accepts` 可省略，已有无选项与显式结构协商的调用保持原义。应用层发出取消后，客户端解析为现有失败结果，`code: 'MODEL_PLAN_CANCELLED'`，带原 `requestId`，无规划、身份或原文。正常超时和网络不可用沿用原有失败。

侧车仍使用同源 HTTP POST。一个请求编号的多个同输入和同协商读者共享同一次规划。某个读者断开时其余读者可完成。最后一名读者在完成前断开时，停止该次独立传输和进程，在当前服务进程内缓存取消终态。使用原 `requestId` 和原输入重复查询会得到同一终态，异内容仍冲突。已完成结果继续由既有去重缓存返回，取消服务只覆盖规划。应由应用按 C 的持久事务回执处理已进入接纳阶段的世界操作。
