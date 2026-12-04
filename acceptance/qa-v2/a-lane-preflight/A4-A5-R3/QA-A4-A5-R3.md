# K0 A4 和 A5 R3 独立终验

**A4 PASS。A5 未通过原样交件门禁。** A5 正向玩家路径、三段追踪及因果窗口通过。配对的预期真实拒绝已发生，但原样负向验收命令把 NDJSON 外层 200 当作回合成功并退出 1。精确 R3 重跑已用完本轮返修，未修改验收工具或产品。

## 候选和构建

固定基线 `d85256827169d3d94e91296aeed10276f79b841f`，按精确冻结的 A2 R3 → A3 R1 → A6 R2 → A4 R3 → A5 R3 构建隔离提交 `57d17d558f7d772bb3f77f31e032ca11d7a26594`。两份 R3 分别是 `48e80c9e2b6ee8126713d78b942aaea24e61af645588484d733dc53af8ef4814` 及 `c011961491813cff0a3d2502af6ac627df46470f2d46c8dba1b2b4bd7ff31f99`。全部 `git apply --check`、暂存和 `git diff --check` 退出 0。TypeScript 退出 0，`npm run build` 退出 0，指定定向套件 37/37。

官方阶段 `sdk-stage-Ci7IEw` 的构建清单记录隔离提交和 `trackedClean:true`。Game、浏览器 planner、sidecar 和 server 的文件 SHA 与构建清单逐项匹配，且 A4 实际 HTTP 游戏入口字节与阶段原件相同。固定 SDK 为 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。这是 A6 R2 条件下的 A4/A5 验收，未签收 A6 自身。Chrome 使用独立 headless context，所有模型响应或回放来自本地显式夹具，真实模型次数 0。

[补丁与提交](stack.log) · [构建原始输出](build.log) · [定向 TAP](directed.tap) · [实际 stage SHA](official-stage-sha256.txt)

## A4 回放

- 正式 stage 的正常 JSON 请求通过并返回 200。用同一冻好合成录制，按原速度连续走两次正常 NDJSON 请求，均由精确本地回放程序处理，按序出现 `turn-started → reasoning → drafting → final 200`。时间从各自 `turn-started` 对齐，独立下游读回最大差 **0.771 ms**，一帧门槛为 16.67 ms。另测纯排程重复最大差 **1.84 ms**，两个样本口径分别记录。
- 有真实版本探针和 app-server 夹具启动记录。旧坏包的错方法、无方法、无配对请求、缺 final/terminal 的 thread 或 turn、异轮、失败终态、重复终态、错序、缺 final、截断、坏注入参数均有对应失败结果。定向保留 2×/0.5× 变速及 67 ms 整段延迟和 61 ms 迟到注入。没有真实生产模型时延或游戏渲染时间测量。

[A4 独立原始读回](a4-independent.json) · [A4 测试命令](a4-independent.command)

## A5 普通 Chrome 和同一 HTTP 时钟

使用作者原命令与源码，真实系统 Chrome 158.0.8127.108 无头 Metal，两个样本均实际浏览器 API `navigator.gpu` 可用。两个样本都从普通 `#command` 和发送入口提交。同一个 trace ID 在请求体、终态回执、真实页面 performance marks、sidecar JSONL、wire 的首尾与所有项，以及 `turn/start.clientUserMessageId` 一致。

| 样本 | 外层 HTTP / NDJSON final | 玩家与世界 | 合并结果 | 同事务偏移窗口 | 不确定度 |
| --- | --- | --- | --- | --- | --- |
| 正向 | 200 / 200 | 普通 UI 本地建小屋后，使用合成 Codex 内容改蓝。图上可见蓝门框，`house-1` 保存版本 2 | 三段完整且成功，原命令退出 0 | [-1.96, +1.52] ms | 2.96 ms |
| 旧 schema 负向 | 200 / 502 `MODEL_PLAN_INVALID_OUTPUT` | 拒绝，无对象，世界版本 0 | 三段完整且记录失败；原命令误判预期拒绝，退出 1 | [-2.06, +1.67] ms | 3.06 ms |

各有 9 个真实浏览器 marks 和 26 个合成 Chrome Trace 事件。从未经修改的浏览器与 sidecar 时间读回重算 `[Bsend−Srecv, Breceive−Ssettled]`，数值与产品一致，量化计入后得到报告的不确定度。sidecar settle 在响应发出之前，因此对应边界是保守估计。Codex wire 时间仍是 sidecar 的录制时钟。该 Chrome Trace 是从三段真实采样事件重建的产物。浏览器日志各含一条未明确资源路径的 404，未阻断玩家入口或场景；未把它当作无警告的浏览器验收。

**负例根因**位于 `tools/metrics/capture-browser-turn-trace.mjs:285–286`。浏览器为流式规划，`server/mimi-sidecar/handler.ts:116` 预先送出 200 NDJSON 头，真实业务状态由 `kind:final` 的状态传递。验收应保留外层状态并单独检查绑定本回合 ID 的唯一终态、其 502 错误类别、失败标记及版本未变。原样工具检查外层 `httpStatus !== 200`，因而把正确的业务拒绝记成工具失败。本轮未绕开这一条修复候选。

[同一回合对照与时钟复算](qa-browser-trace-readback.json) · [正向截图](browser-positive/qa-diagnostic-page.png) · [正向原始 HTTP](browser-positive/ordinary-http.json) · [负向原始 HTTP](browser-negative/ordinary-http.json) · [负向工具输出](browser-negative.stdout)
