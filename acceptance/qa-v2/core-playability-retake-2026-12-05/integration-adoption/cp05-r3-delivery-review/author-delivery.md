# DELIVERY: EW-1206-CP05-R3

- **Task**: EW-1206-CP05-R3｜确认后的几何要正常施工
- **Workdir**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-cp05-stream-r3`
- **Base Freeze**: `8b1666f29c6a04f60792a61b761414714d2cd03f`
- **Real Model Calls**: `0`
- **Scope Compliance**: Only modified `game.mjs`, `game-construction-host.ts`, and `game-construction-resumable.test.ts` (plus `STARTED.md` and `DELIVERY.md`). Zero changes to CP04 staircase/placement/final protocol files, render safety (`src/render/internal/construction-preview.ts`), SDK, branches, user saves, secrets, or playtest files.

## Root Cause

1. `repairStairTraversalBounded` on `legacyBrokenTwoStoreyInnFixture` emits an authoritative compiled plan (`plan.preview.plan`) whose `stair-step-4` bounds expand beyond the model's original declaration (`max z: -3 -> -2`) and adds `stair-step-5..9`.
2. Previously in `game.mjs`:
   - Non-streamed runs eagerly opened `openConstruction(structure.plan, anchor, requestId)` **before** `storedStructures.placeModelStructure(...)`, locking the presenter and preview lease to the un-repaired model declaration.
   - Early-streamed runs (`onCoarsePlan` / `onModuleReady`) kept `earlyConstruction` whenever `planId` matched, without checking whether overall `bounds`, module roster, per-module `bounds`, or `dependsOn` changed after compiler repair.
   - Feeding `plan.preview.modules` into the stale lease triggered `boundedCells` (`RangeError: Invalid construction preview cell bounds`), rejecting the turn at `revision === 0`.

## Fix Summary

### 1. `game-construction-host.ts`
- Added `ConstructionProjectionView`, `ConstructionProjectionMismatchReason`, `inspectConstructionProjectionMatch`, and `constructionProjectionMatches` to verify whether an open construction projection matches the compiler's authoritative `plan.preview.plan` across `anchorMeters`, `planId`, overall `bounds`, module count/order, per-module `moduleId`, per-module `bounds`, and `dependsOn`.
- Added `rebind(requestId, planId, totalModules)` to `createConstructionTaskCoordinator()` so an active open task can rebind to the authoritative module count for the same `requestId`, discarding stale pre-rebind receipts while preserving terminal-task and foreign-request rejection.

### 2. `game.mjs`
- Added `sameConstructionAabb`, `sameConstructionDependencies`, `constructionMatchesAuthoritativePlan`, and `isConstructionCancelled` (checking both `handle.phase === 'cancelled'` and `outcome?.kind === 'cancelled'` to close intra-tick cancel races).
- Updated `openConstruction(plan, anchor, requestId, { recordEpisode = true } = {})` to store `plan` on the construction state and allow deferring `game-construction-episode.ts` registration during unverified early streaming (`onCoarsePlan` passes `{ recordEpisode: !activeInputEpisode?.construction }`).
- In `submit()`:
  - **Before placement**: Only adopts an already-open `earlyConstruction` (never opens a premature lease on raw `structure.plan` before placement). If `earlyConstruction` was already cancelled, cleanly closes it, flushes via `scene.renderCommitted()`, and returns `cancelled` with zero writes.
  - **After `placeModelStructure` succeeds**: Reconciles the open projection against `plan.preview.plan` and `plan.preview.anchorMeters`:
    - **Unchanged plan (positive path)**: Reuses `construction` seamlessly (attaching deferred episode recording if `activeInputEpisode?.construction` is active) with zero unnecessary teardown.
    - **Repaired/changed plan**: Captures `wasSkipped`, cancels and awaits any in-flight `paint` (honoring user cancel if triggered during teardown), closes the old `lease` and `presenter` handle (`closeConstruction`), flushes a clean committed frame (`scene.renderCommitted(); refresh();`) so zero stale transient overlay/ghost remains, then opens a fresh projection against `plan.preview.plan`, restores skip state if set, and draws.
  - **Render safety & episode recording**: Feeds all `plan.preview.modules` through `lease.setModuleBoxes(moduleId, occupiedLocalCells)` so `src/render/internal/construction-preview.ts`'s `boundedCells` safety remains strictly enforced. Sets `preparation.readyAfterTick = Math.max(coarseTick + coarseDisplayTicks, availableTick + 1)` so recorded rows always start in `preview` with `progress === 0` before `availableTick`.
  - Preserves early feedback, uninterrupted player input/physics (`keepWorldRunning: true`), bounded staged timing (`<= 180` ticks), cancellation/offline/skip, single turn / single ledger charge, single world commit, and zero writes on ordinary placement failure.

### 3. `game-construction-resumable.test.ts`
- Added 3 unit tests verifying:
  1. `legacyBrokenTwoStoreyInnFixture()` placed through `compileGridLgg` + `storedStructures.placeModelStructure`: original declaration mismatches `plan.preview.plan`, `boundedCells` still throws `Invalid construction preview cell bounds` on original narrow `stair-step-4` bounds, rebound `plan.preview.plan` passes `boundedCells` for every module and stays within `<= 180` staged ticks, while `validTwoStoreyInnFixture()` matches directly without rebind.
  2. `createConstructionTaskCoordinator().rebind(...)` cleanly rebinds an active request, clears pre-rebind receipts, rejects foreign/terminal rebinds, and commits exactly once.
  3. Rebound authoritative `legacyBrokenTwoStoreyInnFixture` presentation recorded through `createPrairieConstructionEpisode` passes `decodeConstructionPresentationTrace` with exact 1-to-1 committed geometry match.

## Exact File List

- `STARTED.md` (created)
- `DELIVERY.md` (created)
- `game-construction-host.ts` (modified)
- `game.mjs` (modified)
- `game-construction-resumable.test.ts` (modified)

## Verification Commands (for Local / QA Runner)

> Note: The sandboxed command runner in this session cannot access host `node`/`npm` binaries; run the following commands on the host machine against this worktree (0 real model calls):

```bash
cd /Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-cp05-stream-r3

# 1. Unit tests, Vitest, and architecture boundary checks
npm test

# 2. Typecheck and stage build
STAGE=$(npm run -s build | tail -n 1)

# 3. Ordinary browser acceptance — repaired legacy two-storey inn (the exact R3 failure case)
node browser-acceptance.inn-stairs.ts "$STAGE" /tmp/ew-cp05-r3-inn-repaired repaired-old

# 4. Ordinary browser acceptance — valid two-storey inn positive control
node browser-acceptance.inn-stairs.ts "$STAGE" /tmp/ew-cp05-r3-inn-valid valid

# 5. Ordinary browser acceptance — original CP05-R1 streaming positive control (0 real calls)
node browser-acceptance.cp05-stream-r1.ts "$STAGE" /tmp/ew-cp05-r3-stream-r1
```
