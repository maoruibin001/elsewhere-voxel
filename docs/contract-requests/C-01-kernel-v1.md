# C-01 内核契约 v1 迁移通告

新装配从 `src/kernel/index.ts` 调用 `bootstrap(modules, options)`。模块公开一个 `ModuleDef`，依赖写入 `requires/provides`。固定步与渲染帧分别通过 `ctx.schedule`、`ctx.onFrame` 登记。事件在当前阶段结束投递。模块内部用 `ctx.rng(streamName)` 获取独立播种流。

B 接管旧空场景启动器的 `onFixedUpdate` 接线。I 从 `src/contracts/index.ts` 获取 `TickHash`，通过 `src/contracts/services/capture.ts` 中的 token 扩展和读取采集通道。旧 `src/engine/index.ts` 的重放导入将在同批消费者迁移时回收，公开新路径为 `src/kernel/index.ts`。本公告先于删除提交，旧重放算法与已有日志 schema 保留。

`ChunkDiff` 从逐格对象数组改为区块局部脏盒与紧凑缓冲。输入侧小编辑中的 `setCells` 仍可使用，大编辑转为盒、游程或紧凑区块。旧游戏尚未消费此类型，没有保存数据需要转换。
