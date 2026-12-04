# A4/A5 R3 · 最终复修

固定 V16 d85256827169d3d94e91296aeed10276f79b841f。只在 H/.runtime-cache/expert-v2-gemini-a4-a5-r3/ 落盘，先写 STARTED.md。保持 0 真模型、固定 SDK、独立测试产物、主工作树和用户试玩 29354。禁止读凭证、留出题、用户档，原版只读。不改他单独立补丁，不做 git push，不认领合入。以同级 A4-A5-R2/QA.md 和原始日志复验。

## A4

- R2 的实际产品侧 replay JSON、NDJSON 均 HTTP 200，绝大多数独立负例已闭合。原复测排程漂移 <1 ms，继续保留。精确叠包的 37 个定向用例通过，但 `tsc --noEmit` 退出 2，12 条新错误全部在 `server/mimi-sidecar/replay-provider.test.ts:90–106`（unknown 类型及 readonly 对象数组）。修 fixture 类型守卫，保持所有断言，不做类型断言偷渡或剔除测试。
- A6 R3 若有候选，单独验证应用与正常联调。A6 外部账本失败要单独标，不能用它替代本工单证据。

## A5

- R2 在正式 stage 和正常 composer 已抓到 9 个真实浏览器 marks、sidecar、wire、26 个可读 Chrome Trace 事件，独立串轮/缺字段/时钟矛盾反例转红。发布的原命令启动默认 Playwright chromium 未能让草原进入可操作状态，30 秒停在 #command/#send 就绪等待。在本机系统 Chrome headless Metal/WebGPU 调整后可操作。给可选的 Chrome channel/路径、明确报告实际版本和 WebGPU 诊断，不自动换到显示浏览器。
- 默认合成输出旧 schema，正常世界输入实际带 `structure-v1` + `query=allow` + water 上下文，须按协商协议保留结构/查询/水等非目标字段为 null。准备小屋须用正常 UI 建造，随后从普通输入发送改色。报告实际 HTTP/终态、画面已渲染、对象同 ID/版本和同一 trace。当前默认样本即使 502、无落档工具仍退出0，仅证明失败路径的三段追踪。分别明确正例要应用成功和负例要真实拒绝，不能让 502 在成功档通过。
- 时钟：浏览器请求前/响应后实际事件对同一 HTTP ，用 Bsend−Sreceive 和 Breceive−Ssend 的区间约束偏移，计入事件阶段和量化。R2 的 1 ms 只是 ISO 加负序检查，同一 HTTP 独立窗口实际 [-2.18,+1.05]ms 和 [-1.79,+1.26]ms，不能声称有效 1 ms 测得精度。没有可比较队列/夹逼就保留未知和顺序，旁路 Codex 的 STDIO 是 sidecar 的记录时钟。产物类标明从真实事件合成 Chrome Trace，不称独立 CDP 录像。 
- 必须保留旧正例及所有反例：异轮、缺 wire summary 和终态、仅浏览器 start、缺锚、真实端 502、错误/缺响应头、失败落盘。

最后独立正例已由 QA 适配证明。默认 fixture 补齐 `structure: null, query: null, water: null`、真实普通建屋后重走，出现 HTTP 200、rev2、门框确实改蓝。原交件命令仍失败。成功回合原始 HTTP、画面、脚本和 trace 在 A4-A5-R2/browser-r2-negotiated-schema/，其同事务时钟窗口 [-2.07,+1.43]ms。请固化到交件工具并保留成功/失败的不同退出标准。
