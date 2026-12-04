# Elsewhere v2 · A4/A5 R2 独立验收返工

固定 V16 `d85256827169d3d94e91296aeed10276f79b841f`，SDK、其他工单、正式产品和可试玩服务不变。只在 `H/.runtime-cache/expert-v2-gemini-a4-a5-r2/` 落盘（先 STARTED.md）。允许新的合成 fixture，真实模型调用保持 0。独立提供 A4、A5 补丁，记录各自输入 Git blob/补丁 SHA、可应用的精确顺序、验证命令退出码及哪些仅由独立 QA 可运行。严禁读凭证、留出题和用户档，不做 git push，不认领合入。

## A4 · 真实重放入口与缺失标识反例

R1 SHA `c66c686038ab7fbaebe12dccf5f0f410b21070eef13b1ec32bec5967cb0fdc72`。精确叠包普通 POST 两种模式实得 502，且需先由 A6 R2 处理初始化前使用 model 的独立 TDZ；不替 A6 修改或以该 502 宣称 A4 反例通过。纯 A4 版本校验、重复排程 1.24 ms（阈值 16.67 ms）、速率、截断、明确的异轮以及有来源的 RPC 方法错误已经可测，保留这些正反对照。

- 当已知 threadId/turnId 任一项，final 与 thread 终态缺失任意一项应明确识别为未获同一回合证明，不能进入成功。覆盖字段独立缺失和异轮、失败终态。
- 有对应 client request 时，runner 能拒绝 account/read 配 thread/start。但遇没有 method 来源的响应或对应 client 请求缺失，当前错误地把 account 响应用于 thread/start。拒绝无来源、错误来源、方法及关联不匹配；未知方法也不能下发有效事件。
- 配置 `reorder: {}` 等无效值要显式拒绝，保留预登记的变速/截断/乱序/迟到策略及时间门槛。
- 尽量先给不依赖 A6 的直接合成 runner 机制检验，再以真实 stage + 修复后的 A6 入口检验上层集成，分别报告。

## A5 · 普通 UI 真实 Chrome trace、类型与关联

R1 SHA `ba5c6cbfa4817d50545decfedcded516ad1238de827d1bf1b8c5bfc39934b118`。首轮 A5 与客户端测试 15/20（两个联调用例被 A6 阻塞，三条既有客户端 fixture 被缺 header 提前拦截）。A5 引入曾实测 TS2554 / TS2769（client.test.ts 102/155），另有 A6 原有 12 条。先修 A5 自己引入的类型回退和客户端语义，既有 fixture 回归保持原意，不能通过删除断言隐藏。

- `capture-browser-turn-trace.mjs` 应用固定版本产品 `serve.mjs` 或同等生产启动方法。R1 自建裸服务器没有替换 `@@IMPORTS@@` 且无 `/sdk/` 挂载，根页面无法正常启动；同时去掉查找任意文本框的回退，使用普通 composer `#command` 或可访问「世界指令」并等待发送可用。R1 现有选择器会误匹配地表染色输入。
- 严格拒绝异轮、错误 id 和终态别名混入，保留取消和错误的合法回执。关联存在的各段都要使用可比锚，锚缺失时标未知或不同步。只在同一回合三段可追、Chrome trace 包含真正浏览器 mark、缺锚不能计算跨段时间时才可签收。
- 如果 Gemini 沙箱无法运行 Node 或 Chrome，落盘完整工具和原始退出码或实际没跑的边界，独立 QA 会在本地通过普通入口复跑。

独立探针和生产者精确叠包证据见同级 `A4-A5-R1/QA-A4-A5-R1.md`。A5 新确认的失败是内层实际 thread/turn 异轮、summary 缺 ID、缺 wire 终态、仅有浏览器开始 mark 均被标 `complete:true`。将时钟锚故意偏置 30 秒仍被标同步（2 ms），须做锚一致性校核、显式拒绝无结束事件。保留已实证的错误/缺失生产 HTTP 回执关联、旧外层混合 trace 拒绝、落盘失败诊断。
