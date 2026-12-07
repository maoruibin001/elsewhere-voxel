# WO5-04 · 既有结构自主运动编辑与多轮对话上下文

- **版本**: `v1.85` (2026-12-07)
- **背景**: 真实试玩发现两类高频自然交互缺口：
  1. 玩家在场景已有静态小马时说「让小马动起来」，因 `edit` 操作仅含 `delete` / `pose` 而拒绝开启行走；
  2. 模型追问「要新建一匹会走的小马吗？」后玩家回复「新建一个」，因每轮临时线程未携带近期对话历史导致模型反问「你想新建什么？」。
- **增量变更（100% 向后兼容）**:
  - `src/contracts/services/planner.ts`:
    - `ModelStructureEdit` 新增 `{ operation: 'motion'; objectRef: string; motion: 'static' | 'walk' | 'trot' | 'orbit' | 'figure8' }`。
    - `ModelSceneContext` 新增可选 `recentDialogue?: readonly ModelDialogueTurn[]`。
  - `src/contracts/services/stored-structures.ts` & `src/contracts/services/world.ts`:
    - `StructureEditRequest`、`StoredStructureEditCandidate`、`StoredStructureMutation` 新增 `'motion'` 分支，沿原结构身份写入受约束 `motionIntent` 并可完整 `undo`。
