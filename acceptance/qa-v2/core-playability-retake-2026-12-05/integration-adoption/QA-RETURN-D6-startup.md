# D6 / P0 启动返修

D6-READY-AHEAD 已在 ce9ad652df1594096d6997588af660a77fe749ff 签收并合入。D6-WAIT-LOCK 仍待 Gemini 派发，修复应以该新合流提交为基线，保留已验证的首帧保护和独占写入。

| Case | 冻结复现 | 通过条件 |
| --- | --- | --- |
| D6-WAIT-LOCK | integration `be35c2a0e5979a978d39b47aa1d994a75569ffa4`，普通草原页 A 已可移动，同一浏览器新页 B 请求同一档。约 564ms 后对话提示已有其他页，画布仍是「正在进入草原」，A 正常移动约 0.204m。关闭 A 后 B 等 8.53s 无自动恢复，手动刷新后才出首帧。隔离候选 `5207a7f` 同样复现。 | 1s 内在画布进入状态中看见占用说明。原标签继续可操作，第二个标签未获独占锁时禁用所有写操作。释放后自动进入，不依赖玩家刷新，且需要取消等待、关闭窗口和初始化失败的可恢复反馈。两页之间不丢档、不跨档写。 |
| D6-READY-AHEAD | integration 上把固定 `doorway.meshbin` 响应暂时挂起，等资源真实请求，正常打开「模型设置」并点「刷新模型」，首帧前发送按钮就可点。切「本地快道」发送自然指令「创造一个小屋」会在公用对话冒出 `Cannot read properties of undefined (reading 'buildAnchor')`。解除资源延迟，页面按正常路径成为可玩，新档 revision 保持 0。 | 场景、世界写者和首个可用绘制帧齐备前，普通点击／Enter 都不能派出规划或写入，也不暴露原始 JS 异常。给明确可见的加载反馈。就绪后同个入口能真实移动并允许发送；失败及占用能安全恢复。 |

用 `git show d852568:runtime/scene-readiness.ts` 与同提交的 `game.mjs controls()` 查看旧的首帧防护。当前 integration 没有该模块。不能整文件覆盖目前已合入的对话、真实本机 Codex、世界与场景装配。占用从 `src/store/internal/world-store.ts` Web Locks 进入，当前 `ifAvailable` 故障处理无法排队；画布捕获分支只更新存档文字与对话，漏了开场画布终态。源码边界限启动状态、DOM 提示、锁排队/释放与测试，已有独占安全要求保持。CP05 工单另管 construction 的 UI 与录制，CP04 工单另管驿站。

[双标签合流版](integration-dual-tab/readback.json) · [双标签组合版](snapshot-dual-tab/readback.json) · [慢资源合流版](integration-slow-asset-start/readback.json) · [双标签复现脚本](dual-tab-startup-probe.ts) · [慢资源复现脚本](slow-asset-start-probe.ts)

冷启是另一个观察层。当前采样在繁忙主机上按三组顺序跑，合流 6 次有 2 次超过 5 秒，冻结待验版 6 次全在 5 秒内，历史 V16 在当前主机稍后 4 次全在 2.04 秒内。这不是因果对照或正式 30 次和有头门禁。先修操作行为和阶段可观测点，修复后同一候选做正式冷启采样。

复验补充：`5207a7f` 在同一受控资源等待中也允许提前发送，得到同一 `buildAnchor` 异常。V16 阳性对照中等待期间设置入口还未发布，发送始终禁用，放行资源后正常第 2 帧进入。V16 仅作为 D6-READY-AHEAD 的阳性对照，双标签自动进入并未在该版本通过。历史 Gemini 交付在 H 的 `.runtime-cache/gemini-p0-ready-v13/READY.patch`（SHA-256 `e9a5ed092b367198ed2694d96e5de54d610e5d11eb2e6aa374dfcc86d257c954`）与 `READY-v2-slot-scope.patch`（`ea84815b5886d3e2b8cce323c447ed0468f7ff342f79e685fb4a90e9d03d8f15`）。两补丁的 `git apply --check` 均无法直接应用当前宿主，需要 Gemini 对齐入口及 Slot 作用域，保护现有三条已合入功能。

[组合候选慢资源](snapshot-slow-asset-start/readback.json) · [V16 正向对照](v16-slow-asset-start-retest/readback.json)
