# J 单 · 固定步周期规则

规则调度首段基于 `integration@996131f`，代码候选为 `534223e355c5781d285f9e20cb736eefed1031e6`。

## 实现与核对

- 复用 `BehaviorSpec`，严格校验规则标识、整数时钟、周期、冷却和容量。配置在创建时快照。调度位于内核 `rules` 阶段，同 tick 按规则 ID 排序，后续 `admit` 夹具从固定容量队列取出请求。配置上限为 256 条规则和 1,024 条待接纳请求。
- 最小堆按下一次到期时间定位规则。正常 tick 复用预分配的堆与队列。满队列保留既有请求，记录丢弃数，并按规则原有周期推进。最后一个可表示的固定 tick 不会回绕。
- 两个真实内核实例分别按正序和倒序接收模块与规则，核对 tick 0 至 240 的 **241 个 SHA-256** 和 **208 次请求**，结果一致。6 项定向测试覆盖冷却、同 tick 顺序、容量、调用方变更、坏参数和时钟边界。严格 TypeScript 与模块边界检查通过。

[实现](../../src/rules/internal/periodic.ts) · [定向测试](../../src/rules/periodic.test.ts) · [J-01 公共契约请求](../contract-requests/J-01-periodic-rule-service.md)

## CPU 性能

Apple M2 Pro，Node `v24.14.1`，冻结候选，180 个预热 tick 后测量 300 个 tick。256 条规则每步都到期，计时覆盖 `rules` 派发和 `admit` 夹具取出。全轮读出 122,880 次请求，溢出为 0。

| 样本数 | p50 | p95 | p99 | 最大值 |
|---:|---:|---:|---:|---:|
| 300 | 0.01475 ms | 0.02479 ms | 0.04300 ms | 0.10471 ms |

`J-rule-schedule` 的预算为至少 240 个样本、p95 ≤ 1 ms，Node 同负载样本低于该预算。正式 Chrome 门禁待 H 在合流候选运行。浏览器、GPU 和模型调用均为 0。

[性能场景](../../perf/scenarios/J-rule-schedule.ts) · [预算](../../perf/budgets.json) · [Node 原始样本](../../test-results/J/534223e/node-rule-schedule.json)

## 公共规则服务

代码候选 `171626d9f624ceeadb97ae0e79ea0029e23a1b71` 保留 `integration@1d4ec6c` 和 C 公共规则契约原提交 `ba215d9`。真实 `rules` 模块注册 `RuleService` 和 `periodic-trigger`，配置通过 `RuleKinds` 解析，扩展夹具用同一入口加入一种 timing compiler。首个 `rules` 固定步前完成配置，未知种类、非法冷配置保留原快照，第一个 `rules` 固定步后拒绝重配置。非零逻辑基准按初始 tick 加宿主从 0 推进的固定步映射，夹具从 40 开始，记录逻辑 tick 41、43 两次触发。

两次内核复验使用同一个公共服务与 `ctx.use`，241 个逐 tick 哈希和 208 次请求保持一致。真实 `admit` 阶段夹具核对同 tick 队列和 FIFO 复制。`CommandBus` 探针收到 0 次调用。9 项定向测试、严格 TypeScript 和模块边界检查通过。

公共服务的 CPU 复测沿用上述机器、负载和门槛。300 个样本为 p50 **0.01483 ms**、p95 **0.01804 ms**、p99 **0.02800 ms**，最大 **0.06975 ms**。全轮 122,880 次读出，溢出为 0。[公共模块](../../src/rules/index.ts) · [真实内核测试](../../src/rules/periodic.test.ts) · [公共服务性能原始样本](../../test-results/J/171626d/node-rule-schedule.json)

## 验收状态

本轮提供 BE-04 和 BE-05 所需的规则时钟、资源边界及可复验请求顺序。J 单的 12 个 AC 仍待普通入口核验。原版参考的实体生命周期、故障后的用户反馈和动态录像尚待实际世界接线。正式接纳依赖 C `CommandBus`，模块清单由 H 装配。

## RL-01 玩家即时传送

J 在现有 `rules` 模块注册 C v1.64 的 `player-teleport@1`。宿主提供这一轮具有明确授权的玩家原话、可信原件引用、场景身份和原生物理端口。请求先入队，下一个固定 `admit` 步才重看目标、胶囊净空和脚下支承。按实际落脚点和厘米级误差回执。被挡、缺支承、过期场景和授权缺失有独立结果。原生落点偏离时，宿主端口恢复原位置和速度。原地深度检查与缺支承时的扫描顺序取自原版 RL-01。只有明确授权的落空允许保持空中高度。[C 公共端口](../../src/contracts/services/player-teleport.ts) · [J 固定步实现](../../src/rules/internal/player-teleport.ts) · [测试源码](../../src/rules/player-teleport.test.ts)

固定代码 `d93aac3` 上，实际 Rapier 原创庭院定向测试核对了柱体阻挡与稳定 ID、仅有感应体导致的无支承、成功移动并清除角色动量、故意设置 2 cm 偏差后回滚、空中点吸附及明确落空。同一序列在两个原生求解器夹具中逐固定步的落脚读回一致。重复请求复用原结果，变更同编号请求、目标消失、会话关闭均不会额外移动。定向 14 项通过。固定 SDK 构建、严格 TypeScript、边界检查通过。默认全量为 419 项 Node 通过、1 项显式可选的测量测试跳过，另有 1 项 Vitest 通过。显式测量单独通过。[冻结候选](../../acceptance/parity/AC-RL-01/voxel/j-native-teleport/candidate.json) · [全量日志](../../test-results/J-player-teleport/full-ci.log)

CPU 同一路径预热 40 次，之后以实际 Rapier 的直接落点和空中吸附交替测量 300 次。从请求入队到固定步的实际脚底结果，p50 **0.041 ms**，p95 **0.364 ms**。原始样本带采样 tick 与脚底三坐标。既有 J 性能场景仍为周期规则满编，RL-01 的本地数值另存。普通 Chrome 场景、足点图片与录像、真实 Codex 链路、原版配对由 H 与 O 补齐。本轮模型调用为 0。[真实 Rapier 性能及落脚轨迹](../../acceptance/parity/AC-RL-01/voxel/j-native-teleport/readback.json)
