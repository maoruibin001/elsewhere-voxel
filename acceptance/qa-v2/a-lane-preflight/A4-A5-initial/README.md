# K0-A4 与 A5 · 独立预验收

2026-12-05。固定 V16 d85256827169d3d94e91296aeed10276f79b841f。对归档源码按交付声明的 A2 → A3 → A6 → A4 → A5 顺序应用未经修改的五份补丁，逐份 apply --check 通过。补丁 SHA 与交付清单吻合。以 Node 24.14.1 在独立目录直接运行，产品工作树及 Gemini 交付目录零写，真实账号和真实模型调用均为 0，无 GPU 或浏览器。源线路由独立可执行夹具生成，HTTP 监听只绑定本机，测试后已关闭。

## A4 重放

**门禁失败。** 交付的四项定向测试本机三过一败。失败用例 A4 的 runCodexPlan 使用按文档配置的回放可执行文件，实际在版本校验阶段返回 503 MODEL_PLAN_CLI_VERSION_MISMATCH。version-guard.ts:62–73 与 codex.ts:165–170 的子进程环境白名单没有 EW_MIMI_REPLAY_FILE/OPTIONS，而 replay-codex-bin.ts:9–20 在处理 --version 前强制要求输入。独立子进程验证缺变量时退出 2，加仅含合成线路的变量时返回确切版号、退出 0。即使单独解决版号，实际子进程也须得到显式隔离的回放配置。

| 断言 | 结果 |
| --- | --- |
| 同录制的纯排程器重复播放，阈值 16.67 ms | 通过。逐包两次最大差 1.49 ms，相对预期排程的最大误差 1.17 ms |
| 正常直接 STDIO 模式，从发出 turn/start 开始按精确 RPC ID 与 turnId 对齐 | 两次最大差 1.02 ms，相比合成源最大差 5.53 ms。仅在 QA 直接给回放进程所需的合成配置时可测，正式 sidecar 路径当前未通 |
| 原始区间和变速 | 纯运行器保留第一份服务器出包后的间隔，2×/0.5× 时间缩放通过。合成源 initialize 发包与应答间隔 119.25 ms，排程第一份服务器包是 0 ms，首次原始延迟不在排程内。直接 STDIO 短样本的 2×/0.5× 相对缩放目标最大偏差 2.83/4.49 ms |
| 截断、乱序、指定位置延迟、终态后迟包 | 纯排程器按数量截断为 3，终态截断报告缺失，末包置前报告逆序；指定点后整段推迟 67 ms。额外迟包目标 61 ms，直接 STDIO 实测 62.16 ms。正式调用路径的截断/迟到 UI、浏览器阶段未执行 |
| 心跳/异轮/终态语义 | 失败。直接 STDIO 在 initialize 后发送 thread/start 时，给其分配的 ID 202 回出原录制 account/read 的 account 结果。replay-codex-bin.ts:36–47,63–75 仅按抵达顺序重写响应 ID。detectReplayAnomalies 在只有 commentary、由另一 turn 产生的最终消息、或 failed 终态三类样本都返回空列表。实际消费方 codex.ts:411–415,435–454 已检查 thread、turn、phase 和 status，回放诊断需使用相同身份及终态语义 |

直接 STDIO 原始 JSON 保存所有发收行。初版汇总曾用两位小数墙钟对事件过滤，时间相同会误把上一个 RPC 应答归入 turn。计时以 derive-a4-timing.mjs 从原始事件重算的 a4-corrected-aligned-timing.json 为准，按准确 ID 对齐。此处的时间是两个本机合成试次，实际游戏帧、持久回放和 D2 真录制仍无样本。

## A5 回合追踪

**门禁未通过。** 诊断通过的链路是实际产品 Node 客户端 → 真 loopback sidecar handler → 合成 Codex STDIO。请求、HTTP 响应、六条 performance 标记、sidecar 日志、wire 头/尾/逐条记录、Codex turn/start.clientUserMessageId 都使用 qa-a45-real-handler；响应与 sidecar/wire 的 turnId 都为 qa-local-turn。错请求头与 requestId 返回 400。index.html:339、tools/build/stage.ts:29–46,60–67 表明带有 A5 标记的 game.mjs、client.ts 与 handler.ts 属打包路径。game.mjs:443–444,1644–1651,1754–1757,3311–3321 分别可定位到正式回执、实际粗框接管、提交、以及读取 marks 的接口。浏览器的实际提交、工作画布、首可见、取消与终态轨迹未观察。

| 反例 | 实际证据 | 修复签收点 |
| --- | --- | --- |
| HTTP 回应的 trace ID 换为 qa-incorrect-response-trace，保留正确 body ID | 客户端仍返回 ok:true。client.ts:199–213 与 :275–299 仅发送头和检查 body | 明确约定响应头检查并对冲突失败，随后用普通入口重跑 |
| 仅 wire header 为当前 ID，summary 与全部 RPC 行另一个 ID | mergeTurnTrace 仍 complete:true，输出 unrelated-turn。turn-trace.ts:88–103 的 OR 接受任一头尾匹配，未核对 RPC 行及 thread/turn | 头、尾、RPC、sidecar、浏览器依据一致性与完整性逐项检查，坏记录保留诊断且不宣称完整 |
| 三段共享时间轴 | Chrome JSON 兼容结构有三类事件。浏览器原点 0、sidecar 被硬编码 0、首个 Codex wire 事件 292.28 ms，相对其自身记录起点；代码无跨时钟映射，不能用叠图测跨段耗时。同期从 Node 客户端发起到听见 turn-started 为 515.70 ms，作观察参考 | 给同一时间根和跨层不确定度，或明确无对时证据，禁止从输出的重叠关系计算跨段性能 |
| 本地追踪落盘失败 | 源码诊断，handler.ts:252–257 全吞异常。没有执行写盘失败夹具 | 追踪不可用必须可诊断，终验不能生成 complete 证据 |

严格 A5 仍需固定新候选，在普通体素入口提交一个自然造物请求，从同一 UI 回合抓到 Chrome trace 上的提交、实际 Render 标记和终态，再核对线侧。同一标识的合成回合不能充当实际浏览器证据。

## 附件与复验入口

- input-sha256.txt、stack-identity.txt 和 patches/ 固定了候选。
- producer-tests.tap 保留 3 PASS / 1 FAIL 原始输出。typescript.txt 保留全栈两项 TS2322，由 codex.ts:273、482 触发。
- qa-a4-a5.mjs 是独立探针，qa-readback.json、wire/、sidecar-trace.jsonl 是完整合成数据，a5-chrome-trace-node-proxy.json 只反映 Node 标记、loopback sidecar 与合成 provider。
- 用记录的候选归档，依清单顺序应用固定补丁。将探针的输出参数设置为空隔离目录，运行 node qa-a4-a5.mjs <候选归档绝对路径> <证据绝对路径>。可在现有数据直接运行 node derive-a4-timing.mjs qa-readback.json 复算定位后的时序，无须重复调用。
