# 契约变更申请 · WO4-01 · 世界存档 Web Locks 可中止排队选项

- **工单**：`WO-4`（常驻 Codex + D4 ≤ 350 ms 暂定粗框 + D6 双标签锁队列 + A2/A3/A4/A8 + 29 场景 perf）
- **基线**：`M_PLAYABLE` (`4b9b5837083cda11663617c7652024e1953247d2`)
- **日期**：2026-12-06
- **目标版本**：`src/contracts/CHANGELOG.md` `v1.81`

## 变更文件

1. 增量扩展 `src/contracts/services/world.ts`：
   - 为 `OpenWorldOptions` 增加可选 Web Locks 排队控制字段：
     - `signal?: AbortSignal`：允许调用方中止排队等待排他锁；
     - `onLockWaiting?: (info: { readonly slot: string; readonly elapsedMs: number }) => void`：当槽位被其他标签页占用、当前页面进入排队等待时回调；
     - `lockWaitNoticeMs?: number`：触发 `onLockWaiting` 提示的等待阈值（默认 `150` ms）；
     - `lockWaitTimeoutMs?: number`：可选排队等待硬超时（毫秒），未指定时持续排队直至获取锁或 `signal` 中止。

## 兼容性与薄链核查

- 所有新增字段均为可选，既有 `openWorld` 调用方与旧存档格式完全向后兼容。
- `src/contracts/construction-presentation.ts` 保持原样不变（已原生支持 `'tentative' | 'early-coarse' | 'authoritative'` 与 `schemaVersion: 1 | 2`）。
- 严格遵守薄链架构铁律：不改变单写者 `writerEpoch` 语义与事务原子性。
