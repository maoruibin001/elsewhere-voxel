# A4/A5 R2 独立验收

固定 V16 d85256827169d3d94e91296aeed10276f79b841f，精确上叠 A2 R3、A3 R1、A6 R2、A4 R2、A5 R2。切片另核可应用在 A6 R1，实际复验用 R2。原始补丁 SHA 与开发一致。精确隔离的后置 Git 提交 cd65390b76f07d89a5b5138f31f47e87e27aeb8d。阶段产物来源由独立 manifest 与入口/sidecar 摘要记录。整个复验真实模型 0。

| 范围 | 结果 |
| --- | --- |
| A4 运行 | 旧反例转红。缺 final/terminal thread 或 turn、孤立响应、错方法、空 reorder、非法速度、重复或迟到等均出现预期诊断。切换到 R2 叠包后正式 stage 的两个普通 HTTP 入口都完成 200，实有版本探针和回放子进程。重复排程差 0.77 ms，阈值一帧。 [原样独立效果](independent/a4-independent.json) |
| A4 构建 | 精确栈定向 37/37、退出 0。标准类型门禁退出 2，A4 的测试源码 90 到 106 行有 12 条 unknown 类型错误，正式构建因此不放行。单跑官方 stage 命令可生成诊断产物，未把它作为标准构建通过。 [定向 TAP](directed.tap) · [类型输出](typecheck.log) |
| A5 关联 | 内层串轮、摘要 ID 缺失、缺终态、只有 start mark、偏置 30 秒均不再误报完整。真实 HTTP 回执错误与缺失可区分。同链 Node 200、客户端正常回执和落盘故障仍可验证。 [独立合并读回](independent/a5-independent.json) |
| A5 交件命令 | 官方 stage 与 #command 定位正确。交付的未改动自动化命令使用 Playwright 默认 Chromium，在等待输入可用时 30 秒超时。明确采用系统 Chrome 158 与 Apple Metal 后，正常游戏可输入，默认合成回包仍是 502，工具退出 0。 [原样失败](browser-r2.log) · [失败三段追踪](browser-r2-apple-chrome/) |
| A5 正向诊断 | 用普通 UI 本地建屋 rev1，切回真实模型入口的合成 fixture。按已协商的结构、查询、水字段返回明确 null，再普通提交改蓝。终态 HTTP 200，页面「小屋 1的门框已改为蓝色。」，保存 rev2。9 个真实浏览器 marks 与 sidecar、wire 正确关联，26 个 Chrome Trace 格式事件。最初本地建屋的非限定文本匹配命中两处，当次保留失败；重跑限定真实对话日志。Browser 无外部模型。此成功使用诊断工具变化及合成回复，不能算 Gemini 原交件命令已通过。 [HTTP](browser-r2-negotiated-schema/ordinary-http.json) · [画面](browser-r2-negotiated-schema/qa-diagnostic-page.png) · [合并产物](browser-r2-negotiated-schema/browser-turn-trace.chrome.json) |
| A5 时钟 | 正向真实普通 HTTP 的浏览器/Node 因果窗口 [-2.07,+1.43] ms。另三次 502 也可重算对应区间。R2 宣称 1ms 不确定度仅从毫秒量化及因果负序计算，不能用当前读回支持。Codex wire 的 elapsed 由 sidecar 记录，同一录制时钟，未测 Codex 进程独立时钟。 [独立窗口](independent-clock-window.json) |

结论为 A4 类型 FAIL、A5 交件命令与计时 FAIL。分别保留机制通过、真实 Chrome 合成正向与失败回合，以及需要原样 R3 闭合的缺口。 [向 Gemini 退回的最终条件](../QA-A4-A5-R3-REQUEST.md)
