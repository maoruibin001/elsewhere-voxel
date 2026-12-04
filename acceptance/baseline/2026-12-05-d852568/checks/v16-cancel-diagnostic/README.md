# V16 取消与迟到数据诊断

2026-12-05，本机独立运行一次。结论为**V16 有效粗框已实证，取消后的晚数据防线、重绘和持久化本次未判定**。脚本在等待取消终态时超时，且发现旧夹具的终态路由与纯 V16 发出的选项不匹配。

## 固定环境

- 源码 `d85256827169d3d94e91296aeed10276f79b841f`，Git 跟踪文件干净，暂存 manifest 的 gameSha 一致、trackedClean 为 true。
- 暂存目录 `/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/.runtime-cache/sdk-stage-PmyYDA`。manifest SHA-256 `fbba8e431b138213beabb0696f127f6cb6a3587270ba9ee8c17b3bbc1c9438ac`。源码、manifest 与实际 HTTP 返回的 game.mjs 均为 `4a9cea4a1127b29f14abbcd75ab4ec1c3fb03e5507a626224bfdce3a732bae17`。
- 固定 SDK SHA-256 `070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b`。Node v24.14.1，独立无前台 Chrome 158.0.8127.108，Apple 非回退 WebGPU 适配器。
- 使用随机回环端口和新浏览器 profile，普通页面输入和按钮。仅规划口使用本机 NDJSON 夹具，运行时本地订阅配置已移除，不访问真实帐号、原版或现有玩家档。真实模型调用数 0。

## 已观测路径

1. 两张未发送的静置画布均为 894×503，字节和 RGB 像素一致。普通输入提交「生成一个小木箱」，收到一个夹具请求。
2. 使用固定候选协议解析同一个三模块小箱，发送 V16 的 `coarse-plan`。浏览器报告 t2=149.0 ms，同回合仍 pending，成品首帧为空，世界 rev0、无结构。原图可见青色轮廓。此帧 SHA 与旧 v3 首粗框诊断完全一致；逐像素比较 0 差异，只证明两个不同候选的取消前呈现一致。
3. 普通「取消建造」按钮点击结束，0.112 ms 后夹具试写相同计划、三个模块与终态。此时服务端响应未销毁，Node 成功 flush 2,863 B；浏览器消费状态未证实。脚本 8 s 未观测到主对话 `data-stage=cancelled`，退出码 1。脚本只在取消终态成立后拍照和刷新，因此无取消后像素、版本或存档读回。
4. V16 客户端实际请求 `gpt-6.2-sol / priority / medium`。原 v3 夹具终态的 route 只有模型、线程和回合，没有 `serviceTier` 和 `requestedReasoningEffort`，而 V16 `src/command/planner/client.ts:259–265` 对这种未中止路径明确返回 `MODEL_PLAN_ROUTE_UNVERIFIED`。因此本次不能把取消阶段超时直接归因于产品。下一次独立对照需回显匹配路由，并在任何终态或观察截止都采画布、对话、同回合读回、世界版本以及刷新后的状态。首轮原证据保留。

源码对照显示，固定 V16 `game.mjs:1652–1658` 的建造取消仅请求取消施工、更新施工界面，不直接调用 `cancelModelPlanning`，后者在 `:1472–1478` 中负责 abort 规划；施工时间线在下一固定步处理取消请求（`src/presentation/internal/construction-timeline.ts:163–177`）。旧 v3 隔离试验的 `cancelConstruction` 多了中止规划回调（旧试验候选 `game.mjs:1655–1666`）。两条真实代码路径需要分开观察。旧 v3 的取消后相同截图只证明那个候选的残影。这个对照不构成 A8 三项回种测试。

## 原始文件

| 文件 | SHA-256 |
| --- | --- |
| `cancel-browser.mjs` | `2a8e4c59a96eb81199d582a7935a9b9f740e30f93413ea0e8c1659daac66c5cf` |
| `readback.json` | `12f60f087c68a53ed8b489ef3e35fe37ff905bc5d5d7a9c5a732225a722985e7` |
| `run.log` | `00128a7c11f5a81f68c8fa590cc8547dfee48cabb2098f189a5766cf3ad52c3f` |
| `exit-code.txt` | `4355a46b19d348dc2f57c046f8ef63d4538ebb936000f3c9ee954a27460dd865` |
| `fresh.png`、`00-fresh-idle-control.png` | `e40c03d2e04637522fc8d2e663782887a66b4aa2c1e5a2922b881bb122404537` |
| `01-coarse-plan-visible.png` | `ad6e2e1101c83cd172e919556718f99c8c81d0449a8ce4975ea9d215a27dc1fe` |
