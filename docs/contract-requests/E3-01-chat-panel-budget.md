# E3-01 · 对话面板回显性能预算

请 C 为 `perf/scenarios/E3-chat-panel.ts` 增加 `E3-chat-panel.feedbackMs` 的隔离浏览器预算，建议 `minSamples: 24`、`p95Max: 100`。采样终点为折叠状态更新后的两次浏览器动画回调，涵盖 12 次展开和 12 次折叠。场景只测原生对话面板，真实玩家指令及模型请求另行验收。本单无需新增服务 token。
