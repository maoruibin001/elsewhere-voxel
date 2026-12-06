# 契约变更请求 WO1-01 · `construction-presentation` v2 分段重绑快照

- **发起方**：薄链主控（WO-1，C/H/I 联合冻结）
- **目标文件**：`src/contracts/construction-presentation.ts`、`src/contracts/CHANGELOG.md`
- **对应能力**：`BL-01`、`BL-02`、`BL-04`、`BL-06`、`WB-08` 与 I 单确定性离线重渲
- **版本策略**：`ConstructionPresentationTrace.schemaVersion` 扩展为 `1 | 2`；**既有 `schemaVersion: 1` 存档与解码器调用零破坏兼容**。

## 变更原因（真实反例）

在 `CP05-REC-R1` 独立复验中，单一 `requestId` 回合在第 1 tick 显示初始粗框（锚点 `[0,0,8]`、宽 4 格），第 2 tick 经权威放置/楼梯修整重绑为新几何（锚点 `[4,0,8]`、宽 12 格，且模块数量/ID/顺序发生变化）。`schemaVersion: 1` 强制 `requestId` 唯一且每个 `run` 仅存单一 `anchorMeters/bounds/modules`，导致重绑必然覆写第 1 tick 视觉快照。

## 契约变更内容

1. 新增 `ConstructionPresentationSegmentKind = 'tentative' | 'early-coarse' | 'authoritative'` 与 `ConstructionPresentationSegment`。
2. `ConstructionPresentationRun` 新增可选只读字段 `segments?: readonly ConstructionPresentationSegment[]`（v2 必填、v1 禁止）；顶层 `planId/anchorMeters/bounds/modules` 在 v2 中必须与 `segments[last]` 精确相等，保证最终权威几何与提交校验不变。
3. `ConstructionPresentationRow` 新增可选只读字段 `segmentIndex?: number`（v2 必填、v1 禁止），按段匹配 `progress.length === segments[segmentIndex].modules.length`。
4. 解码器与离线播放器同时支持 v1 与 v2：跨段切换时关闭旧视觉 lease 并按新段精确 `anchorMeters/bounds/modules` 重开，重绑前分段严格限定为 `preview` 阶段与零进度，`skipped` 跨段单调递增。
