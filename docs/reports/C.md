# C 单 · 确定性基础设施

日期 2026-12-02，分支 `wo/C`。

## 已交付

- [契约 v0](../../src/contracts/index.ts)，草案提交 `63ab2bd`。包含 `AppContext`、固定步回调、命令封包、事务差分、回执、世界读模型、体素记录、稳定实体和部件身份、材质语义、候选身份及八个帧通道。版本记录见 [CHANGELOG](../../src/contracts/CHANGELOG.md)。
- [固定步及重放 API](../../src/kernel/index.ts)。`createFixedLoop` 从 tick 0 开始，显式推进到目标 tick，逐步调用同步更新。`createSeededRandom` 使用无符号 32 位种子。`replayInputLog` 拷贝初始快照和输入，按日志顺序执行同 tick 事件，输出 tick 0 至结束 tick 的 SHA-256 序列。
- [重放测试](../../src/kernel/replay.test.ts)。同一日志各从初态独立重放，601 个哈希逐项相等。改变种子在 tick 0 产生哈希差异，交换 tick 10 的两条输入顺序在 tick 10 首次产生差异。另覆盖固定步分批推进、递归推进失败、RNG 的固定测试向量，以及无效输入和非法哈希数据。

## 独立验证

- 严格 TypeScript 通过，额外开启 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`。
- Node 24.14.1 运行 `node --test world-state.test.mjs src/engine/replay.test.ts`，7 项 C 新测试、3 项已有世界状态回归全部通过。日志中的模块类型告警来自 B 工具链合流前的 checkout。
- 实机 Chrome / WebGPU、实际世界逐 tick 重放、玩家操作时延、区块编辑与崩溃恢复均待集成验证，C 实机样本数为 0。

## 离线诊断样本

Node 24.14.1、macOS arm64，同进程预热 1 次后运行 20 次 64 格夹具。每个数值为一次完整 600 tick 重放（含初始和每 tick 共 601 次 SHA-256）的耗时，单位 ms。采样时本机也在运行 Node 回归。p50 35.272 ms、p95 49.938 ms，按最近秩取值。末 tick 哈希为 `e8d76be1d8ebda90e3f04eb03358e1b273c50368f451341c6249dcb8a7ce91c0`。

```json
[44.364, 49.938, 45.033, 51.226, 39.799, 37.023, 35.272, 33.801, 39.576, 46.25, 33.529, 34.832, 30.893, 34.792, 32.108, 30.171, 35.009, 45.805, 36.011, 32.271]
```

## 接线与剩余核验

- v0 的 `AppContext.onFixedUpdate` 曾给 B/H 提供同步固定步回调，首个实际更新为 tick 1。v1 的装配改为 `ModuleDef` 与 `ctx.schedule`。
- I 可用 `replayInputLog` 复验日志。日志的初始状态与输入须支持 `structuredClone`，投影须包含完整权威状态并使用有限数和普通 JSON 值。在线核验可用 `hashWorldState(projectState(), random.state)`，并按同一 tick 关联。采集与渲染、像素对齐、多通道导出仍需集成候选。
- C 原任务中的单写世界事务、Worker 网格化、持久化 v2、检查点、前版存档迁移，以及 `AC-TX-01` 至 `AC-TX-04`、`AC-QS-01`、`AC-FX-01` 对照均待处理。当前交付为通用契约与独立离线重放，证据目录未创建。

## v0.5 通用内核迁移

- `bootstrap` 验证模块 ID、缺失依赖、重复服务和循环依赖，以服务拓扑和模块 ID 排序。模块经版本化 token 读取服务、按 key 注册扩展；安装失败时倒序释放先前模块。
- 固定步按阶段、order 和系统 ID 排序。事件在当前阶段结束投递，监听过程中新增的事件等到下一阶段边界。模拟与渲染共用驱动，墙钟追赶每帧上限 5 步，其余记入 `dropped_steps`；`stepTo` 可独立重放。每个模块及命名流得到独立 RNG。
- 遥测保存固定步、系统运行和渲染帧的近 480 次样本及超额计数。帧统计可接收渲染侧传来的 draw call、三角形与活跃区块数。WorkerPool 有硬并发上限、可转移消息、错误和释放路径，实际负载接线仍待相关模块。
- 候选把重放实现和其测试迁到 `src/kernel/`，`TickHash` 由 contracts 提供；迁移前公告见 [C-01](../contract-requests/C-01-kernel-v1.md)。参考原有存档与 episode 的 schema 未改。
- 严格 TypeScript 通过，Node 16/16（新内核 6、旧重放 7、旧世界 3）。不同模块装配顺序及不相干随机流消耗下，同一组输入逐 tick 哈希一致。
- [C 性能场景](../../perf/scenarios/C-phased-step.ts) 在浏览器内排 11 个阶段、44 个系统，每 tick 5,632 次确定性缓冲更新，预热 120 tick 后保存 300 个单步样本，门禁为单步最大 6 ms。页面同时验证一份 Worker transfer。实际 Chrome 样本和新边界检查由联合候选执行，C 单暂未签收。正式 B、C、H、I 的样本口径见 [预算](../../perf/budgets.json)。
- 新内核未接入旧根页游戏。WorldHost、存档 v2、区块 Worker 管线、真实世界的重放与正式 AC 仍待实现或取证。
