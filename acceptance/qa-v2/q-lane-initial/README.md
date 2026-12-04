# K0-Q 初次独立验收

**A7 无头校准 3/3 通过。A8 经独立修正后，三种回种均令行为门禁转红。纯 V16 存在三个实际阻塞。Gemini 原套件不可原样签收。**

固定 Chrome 158.0.8127.108 无头，候选源码 d85256827169d3d94e91296aeed10276f79b841f，重建 stage 为 `/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/.runtime-cache/sdk-stage-PmyYDA`。实读 stage manifest SHA-256 为 `fbba8e431b138213beabb0696f127f6cb6a3587270ba9ee8c17b3bbc1c9438ac`，游戏入口磁盘与 HTTP SHA-256 为 `4a9cea4a1127b29f14abbcd75ab4ec1c3fb03e5507a626224bfdce3a732bae17`。固定 SDK SHA-256 为 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。所有浏览器轮次顺序运行，在临时 Chromium 上下文和独立 loopback 端口。真实模型请求 0，未触碰 29354 和用户存档。

## A7 · 外部画面校准

从普通 MIMI 输入框键入木箱命令，真实键盘 Enter。模型响应由同源离线夹具提供。用浏览器外部 CDP 的原 PNG 合成帧与内部 `t2CoarseMs` 对照。第一对归档图已目视核对确有青色线框。后两组保留原始计时和检测结果，脚本只归档第一对图片。

| 样本 | Enter 到外部可见 | 内部粗框时间 | 外部减内部 | 60 Hz 帧差 |
| --- | ---: | ---: | ---: | ---: |
| 1 | 455.75 ms | 452.9 ms | 2.85 ms | 0.17 |
| 2 | 442.65 ms | 428.9 ms | 13.75 ms | 0.83 |
| 3 | 431.39 ms | 432.9 ms | −1.51 ms | 0.09 |

最大绝对差 0.83 帧，小于两帧。结果属于该固定产物、无头环境和离线受控规划的时钟校准。不能用于真实模型时延或正式有头性能签收。 [原始样本](run/a7-calibration-samples.jsonl) · [首个外部线框帧](run/a7-sample1-first-wireframe.png)

## A8 · 行为门禁

| 门禁 | 纯 V16 | 受控对照和实际回种 |
| --- | --- | --- |
| 1 双标签锁释放 | 第二标签实际提示 WORLD_IN_USE，画布还在「正在进入草原」，释放首标签后 8.650 s 未自动进场，发送禁用。 | 真实 Web Locks 的隔离排队对照在释放后 1.241 s 进场；强制同槽获取失败后，8.654 s 仍卡住。保持 V16 原 HTTP 游戏字节。 [排队绿对照](reviewed-run/gate-1-dual-tab-lock.corrected-control.json) · [回种红证据](reviewed-run/gate-1-dual-tab-lock.injected-reseed.json) |
| 2 取消后粗框残影 | 建造期按「取消建造」，线框有效像素 431→0，世界 rev0。规划期线框出现后按「取消」，431→431，世界 rev0，无操作时残留。 | 原候选中只省略宿主重绘、以及另一只跳过宿主关闭租约的变体，实际都清除了粗框。进一步在隔离代理中只保留真实渲染器 `editorAssistance` 贡献者，命中唯一 `frame.release(owner)` 并记录浏览器下载的变体 chunk 字节。真实 GPU 图上观察 431→431 且 rev0，独立可见行为断言转红。 [纯 V16 双分支](reviewed-run/gate-2-cancel-ghost.pure.json) · [回种红读回](reseed-renderer/gate-2-cancel-ghost.injected-reseed.json) · [取消后画面](reseed-renderer/gate-2-injected-ghost-reseed-after-cancel.png) |
| 3 终态及迟到二次写入 | 同源正常提交：取消后迟到只走到 rev0（观察 123 tick）；先发拒绝 final 422 再发迟到 final 200，实际从 rev0 落一箱到 rev1（观察 123 tick）；普通单成功终态仅写 rev1（观察 122 tick）。 | 单个浏览器 POST 在隔离代理变体中触发同一结构第二次编译、放置和真实世界提交。记录 rev0→1→2，最终两个实际结构，观察 124 tick。只读真实输入日志和公开世界状态用于判定。 [纯 V16 分支](reviewed-run/gate-3-late-second-commit.pure.json) · [双提交红证据](reviewed-run/gate-3-late-second-commit.injected-reseed.json) |

三类红线分别来自输入权未恢复、已经取消的实际画布残影、已经终态之后的真实世界写入。回种变体由浏览器测试页的隔离 Web Locks 包装或同源 HTTP 代理提供，未变更源码、共享 stage、SDK 和用户实例。回种只验证门禁的缺陷敏感性，绿对照亦为隔离条件下的对照。

## Gemini 原套件的问题及证据边界

1. 原始汇总将缺失 JSON 默认填写为 RED，并可进而报告全部回种红。本轮未用该汇总作证，逐项保留实际子进程退出码和读回。
2. 原锁回种在 V16 只是再次设置本就为 true 的 `ifAvailable`。通过单槽排队绿对照与 failfast 红对照才证明门禁能分辨差异。
3. 原全屏青色检测把变化的天空计入残影。它给纯建造取消和最初回种都报出 2256 个残留像素，但两张真实画面没有框。独立使用固定机位的画布范围和施工预览自身的青色像素掩膜，得到实际 431→0。第二次更精准回种隔离了呈现层真实贡献者。
4. 原迟到测试用静置时可能停止更新的 `elsewhereObservation.inputTick` 证明等待固定步，实际把正确的取消路径也记红。独立版以公开输入日志证实 ≥120 tick，另要求恰好一次计划 POST，并区分证据无效与行为失败。
5. A7 容限以 60 Hz 换算。无头模式的 CDP 合成采样可变，第一条输入锚点在宿主向浏览器派发 Enter 前取得。正式签收需保留有头环境和完整外部帧索引，真实模型速度另测。

## 重放入口与产物

- `producer/` 为落盘时的逐字节原件，SHA-256 在 [producer-sha256.json](producer-sha256.json)。`run/` 为原样脚本结果及 [退出码](run/exit-codes.tsv)。
- `reviewed/` 为本轮独立校验和故障注入脚本，`reviewed-run/` 为逐项执行结果。[退出码](reviewed-run/exit-codes.tsv)。
- `reseed-renderer/` 保留真实渲染贡献者回种的独立原始结果。[退出码](reseed-renderer/exit-codes.tsv)。
- 按 `run-producer-diagnostics.sh` 与 `run-reviewed-diagnostics.sh` 顺序执行。单条渲染回种可执行 `node --experimental-transform-types reviewed/a8-gate-2-retain-real-overlay.ts /Users/maoruibin/.codex/worktrees/expert-v2-v16/H/.runtime-cache/sdk-stage-PmyYDA reseed-renderer --mode=injected-reseed`。
