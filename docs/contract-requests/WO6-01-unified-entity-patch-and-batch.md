# WO6-01 · Unified Entity Patch & Composable World Batch (v1.86)

## Motivation

Prior to v1.86, world objects were split across isolated edit paths (`pose`, `scale`, `motion`, `delete`) with hard-coded mobility guards (e.g. refusing edits on `mobility === 'flying'` aircraft) and a closed single-action model protocol. Natural player commands such as landing a circling aircraft (`让飞机停在地面上`), scaling + recoloring + animating a creature in one turn, or spawning a cliff and injecting a live shallow-water source at its crest could not be expressed without adding bespoke special-case actions.

## Contract Changes (`v1.86`)

1. **`src/contracts/services/world.ts`**
   - Extended `StoredStructureMutation` union with `{ readonly kind: 'patch' }`.
   - Added optional `planUndoWorldBatch?` to `BrowserWorldStore` for atomic undo of `'world-batch'` transactions.
2. **`src/contracts/services/stored-structures.ts`**
   - Added `StoredStructurePatchRequest`, `StoredStructurePatchDestination`, `StoredStructurePatchRecolor`, and optional `planPatch?` on `StoredStructureService`.
3. **`src/contracts/services/planner.ts`**
   - Extended `ModelSceneObjectSummary` with optional `ref`, `mobility`, `motion`, and `altitudeMeters`.
   - Added `ModelWorldBatchOp` (`spawn`, `patch`, `delete`, `water`, `environment`) and `ModelWorldBatchResult` to `ModelResult`.

## Compatibility

All additions are strictly additive. Existing single-action model outputs, saved worlds, checkpoints, and episode logs remain 100% compatible.
