# D1-02 · 结构计划编译服务（BL-03）

现有 `LggPlan`、`LggModule`、`WorldPatch` 和 `fillBox` 已能表达本轮的基础编译输入和输出。请求 C 在 `src/contracts/services/content.ts` 发布架构 §3 所列的 `LggCompiler` token，供 D1 注册、E2 调用。

建议服务签名 `compile(plan: LggPlan, modules: readonly LggModule[], context: LggCompileContext): Promise<LggCompileResult>`。上下文包含采样时的 `worldRevision: number` 和主机当前材质目录提取的 `allowedMaterials: ReadonlySet<MaterialId>`。模型只提供前两项，宿主提供上下文。建议结果为 `{ ok: true, patch: WorldPatch }` 或 `{ ok: false, code: 'INVALID_INPUT' | 'RESOURCE_LIMIT', path: string, message: string }`。D1 可在 Worker 中解析、校验与编译，C 在 `CommandBus` 中检查世界版本与正式接纳约束。

建议版本字段 `description.kind: 'grid-box-v1'`。这个版本中 `plan.bounds`、`plan.modules[*].bounds` 和 `description.cutout?` 全部使用世界整数格坐标，XYZ 顺序，半开区间。每个细化模块需要一个当前目录中的 `materialId`，可附一个严格包含于模块或贴齐部分边界的 `cutout: Aabb`。切口内保留已有世界，输出仅包含待放置的实体体积。模型面对米制描述须由调用方显式转换到 0.25 m 格。C 请确认此约定，或为后续并存的格式提供单位标记。

D1 当前依照需求 §5.2 使用 32³ 区块，`touchedChunks` 是对填充体积取整并去重后的精确集合，按 `ChunkKey` 字符序排列。`dependencies.worldRevision` 锁定本次编译所用快照。D1 目前限制每计划 64 模块、256 填充盒、256 受影响区块、1,048,576 写入格，以及范围为 ±32,768 的格坐标。这些属于当前编译实现的容量界限。C 可以为具体世界采用更紧的提交预算。

本轮的调用入口保持 D1 私有。C 冻结公开接口后，D1 可注册服务并接入 Worker，H 在正常入口核验 E2 提交、体素与碰撞、持久性及玩家反馈。
