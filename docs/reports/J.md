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

## 验收状态

本轮提供 BE-04 和 BE-05 所需的规则时钟、资源边界及可复验请求顺序。J 单的 12 个 AC 仍待普通入口核验。原版参考的实体生命周期、故障后的用户反馈和动态录像尚待实际世界接线。J-01 已向 C 提出 `RuleService` 和 `RuleKinds`，正式接纳依赖 C `CommandBus`，模块清单由 H 装配。
