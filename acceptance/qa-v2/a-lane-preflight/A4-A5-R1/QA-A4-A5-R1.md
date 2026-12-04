# K0 A4 R1 / A5 R1 独立签收

**A4 FAIL。A5 FAIL。** 固定源码 V16 `d85256827169d3d94e91296aeed10276f79b841f`。独立回放和测试仅使用合成局部夹具。实际模型请求 0，不涉及浏览器、UE、用户试玩端口或存档。

补丁精确顺序 `A2 R1 → A3 R1 → A6 R1 → A2 R2-over-R1 → A4 R1 → A5 R1`。各步 Git 输入、普通阶段产物 SHA 与确切命令、测试退出码均保存。A4 R1 `c66c686038ab7fbaebe12dccf5f0f410b21070eef13b1ec32bec5967cb0fdc72`。A5 R1 `ba5c6cbfa4817d50545decfedcded516ad1238de827d1bf1b8c5bfc39934b118`。两份来源 SHA 与发布者清单一致。两份补丁冻结后，发布者说明已落盘。按说明重新应用 `A2 R2 → A3 R1 → A6 R1 → A4 R1 → A5 R1`，整棵源码树比对退出 0，和实测补丁栈逐文件一致。[发布顺序复核](producer-order-equivalence.log)A4 单独阶段使用原 V16 游戏资产和仅重打的普通 sidecar。A5 阶段另外复制补丁的 game 文件并重打 sidecar。A5 在 Node 使用改后的客户端 TS，未重建或启动正式浏览器客户端，阶段副本不作为完整 release 证据。

## A4 独立结果

- 完整类型检查退出 2，A6 R1 引入 12 个诊断。交付 A4 测试 0/4，全部在生成测试输入时于 `codex.ts:115` 读未初始化的 `model`。正式 stage 普通 JSON POST 返回 502。NDJSON 仅一个失败终态 502，两个请求均未启动回放 CLI。身份、错误码和命令可复核。
- 纯回放诊断的版本 guard 现在向隔离可执行程序传入固定录制，返回 0.173.0。旧的确定性 RPC 错方法反例现在返回 `replay-rpc-method-mismatch`，随后同一个会话可正常处理正确的 account/read。纯排程重复最大差 1.24 ms，2×、0.5×、截断、67 ms 整段推迟、61 ms 迟包和显式异轮、失败、重复、错序均有独立读数。该结果覆盖本地排程，游戏下游时钟门禁未通过。
- `tools/metrics/replay-codex-bin.ts:82–104` 缺请求 method 或录制缺应答对应的 client request 时仍会按顺序消费 account/read 应答。显式提供 `thread/start` 在后者拿到 account 结果。修复须在无法解析来源或方法时拒绝，不消费响应。
- `replay-provider.ts:226–267` 在已知 thread/turn 时，final 或 terminal 任一身份字段缺失均漏报。应按已知身份要求完整相等，再计 final/terminal。
- `config.ts:79–102` 接受 `reorder:{ }`，但排程读取 `swapIndices` 需要合法元组。配置期需校验嵌套注入参数及完整记录，继续保留误配置拒绝。独立速度反例 -1 已返回 503。

原始材料见 [stack-r1.log](stack-r1.log)、[typecheck-r1.log](typecheck-r1.log)、[producer-r1-tests.tap](producer-r1-tests.tap)、[a4-independent.json](a4-independent.json) 及其同名前缀脚本、退出码、stdout、stderr。

## A5 独立结果

- 交付方 turn-trace 和实际客户端模块测试 15/20。错误或缺失响应头已有明确 `MODEL_PLAN_TRACE_MISMATCH`，独立使用真实 Node 客户端和正常 stage HTTP transport 复验通过。旧的混外层 trace ID、summary、RPC rows 已拒绝。真实 stage 使用隔离不可写目标，JSON 看到 `X-Elsewhere-Trace-Status: write-failed`，NDJSON 看到 `MODEL_PLAN_TRACE_WRITE_FAILED`。两条链路模型 final 仍为 A6 引起的 502。
- `turn-trace.ts:243–301,391–403` 中，保留外壳 trace ID、只换 RPC 内 thread/turn，移除 summary 线程与回合 ID，移除 wire `turn/completed`，只留浏览器 `client-request-start` 四种都得到 `complete:true` 且没有相应诊断。修复应核对原始 RPC 的实际 thread/turn，校验成功链路所需关键阶段和终态。失败轨迹允许归档，但应单独表达是否具备完整成功链路和可比性。
- `turn-trace.ts:305–353` 对缺锚点已有告警并明确禁用跨段计时。把浏览器时间原点净移 30 秒，使客户端发起在 sidecar 已收到后，仍声称同步、误差 2 ms、允许计算跨段耗时。独立同源标记没有校准这些常量。应检查因果顺序，并记录可支持的实测不确定度。
- 作者浏览器工具 `capture-browser-turn-trace.mjs:141–156` 另开裸静态服务器。固定 stage 的 `index.html:338` 仍含 `@@IMPORTS@@`，需要原正式服务器替换且提供 SDK 挂载。其 `:174` 未识别正式 composer `#command`，无 type 属性的 composer 则不会入选。当前选择器首先会选中地表着色等非 MIMI 文本输入。应改用正式 stage server 与真实 composer，浏览器保持独立复验。
- 现有三个客户端 fixture 测试因为漏配回执头提前失败，失去原来的 query、材质和错误分支覆盖。`client.test.ts:102,155` 新增两处 TS 错误。连通 A6 后再跑三路 UI 同轮侧证。

见 [a5-r1-apply.log](a5-r1-apply.log)、[a5-typecheck.log](a5-typecheck.log)、[a5-producer-tests.tap](a5-producer-tests.tap)、[a5-independent.json](a5-independent.json) 及其同名前缀命令、脚本和退出码。普通 V16 试玩基线通过的造物交互与本次 A5 仪表签收属于不同执行。
