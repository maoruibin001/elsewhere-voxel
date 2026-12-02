# D3-01 · 同回执表面读回的性能场景

请 C 为 `perf/scenarios/D3-observation.ts` 评审 `D3-observation.captureMs` 的参考机预算，建议 `minSamples: 8`、`p95Max: 20`。就绪预热后从 arm 到真实 RGB 与 visible-surface 的回读完成；单位毫秒，480×270。诊断冷/热路径和首帧按 [D3 实测](../reports/D3.md) 记录。这个阈值只对应同回执读回，720p30 导出、整局帧时和 AC-QS-06 性能报告另行验收。

该场景要求 Standard Deferred 可见面能力，参考浏览器设备需有 `primitive-index`、至少 7 MRT 和 52 B/sample。若不支持，probe 会保留结构化失败原由，不返回伪造样本。正式加入 `perf/budgets.json` 前需要 C 与 H 确认参考设备范围。当前不需要共享采集服务签名变更。
