# DELIVERY — EW-1206-CP05-REC-R1

- **Task**: EW-1206-CP05-REC-R1 · 在线粗框必须随世界记录重现
- **Workdir**: `/Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-cp05-rec-r1`
- **Baseline SHA (`BASELINE.sha`)**: `5207a7f6e909382fc2cf905832e293e927f46b9f` (verified)
- **Real Model Calls**: `0`
- **Codec / Schema Compatibility**: Preserved `schemaVersion: 1` (`src/contracts/construction-presentation.ts`, `tools/batch/construction-presentation-trace.ts`, `tools/batch/construction-presentation-replay.ts` untouched). Early coarse preview + authoritative stair/plan rebind are expressed within a single `ConstructionPresentationRun` under the same `requestId`, remaining 100% backward-compatible with existing v1 archives and decoders.
- **Isolation & Scope Compliance**: Only modified `game-construction-episode.ts`, `game.mjs`, `game-construction-episode.test.ts`, and `game-construction-resumable.test.ts` (plus `STARTED.md` and `DELIVERY.md`). R3 unit tests in `game-construction-resumable.test.ts` were kept verbatim. `game-construction-host.ts` SHA-256 remains unchanged (`2b5193655b14fe9148e91ee3da208729995ddc99f3ba0f7caa430ce81429f21a`). Zero changes to stair geometry, player model, SDK, original repo, other directories, credentials/saves/holdouts, playtest, or Git refs; no push.

## 1. Root Cause (Anchored to `QA-RETURN.md` & `qa-reference/recording-actual/`)

1. **Early coarse preview suppressed recording (`game.mjs` `onCoarsePlan`)**:
   - `onCoarsePlan` called `openConstruction(coarsePlan, preSubmitAnchor, requestId, { recordEpisode: !activeInputEpisode?.construction })`.
   - Whenever ordinary world recording was active (`activeInputEpisode?.construction` truthy), `recordEpisode` evaluated to `false`, leaving `earlyConstruction.recording === undefined`.
   - Consequently:
     - **Turn 1 (committed)**: online coarse ticks `62–68` were never recorded; recording only started after `placeModelStructure` at tick `179`, causing offline replay to return no preview across ticks `62–68`.
     - **Turn 2 (cancelled during coarse preview)**: online coarse ticks `399–427` were never recorded; cancelling called `closeConstruction(earlyConstruction, ...)` with `recording === undefined`, omitting Turn 2 completely from `.construction.json`.
2. **Rebind could not stay inside a single `requestId` run (`game-construction-episode.ts` & `game.mjs`)**:
   - Previously, when `placeModelStructure` returned a repaired authoritative plan (`!canReuse`), `game.mjs` called `requestCancel()` -> `await paint` -> `closeConstruction(...)` -> `await scene.renderCommitted()` -> `openConstruction(...)`.
   - Calling `closeConstruction` and `openConstruction` with the same `requestId` would either split/duplicate `requestId` (rejected by v1 `decodeConstructionPresentationTrace`) or introduce fixed-step gaps across async awaits while `keepWorldRunning` was active.

## 2. Actual Code Changes

### `game-construction-episode.ts`
- Added `rebind(anchorMeters, handle)` to `createPrairieConstructionEpisode`:
  - Allows an open, pre-geometry preview run to switch its `anchorMeters` and `handle` (e.g., after compiler stair repair expands `stair-step-4` and adds `stair-step-5..9`) without closing or duplicating `requestId`, keeping `startTick` anchored at the very first visible coarse tick.
  - Strictly validates that `active` exists, `geometry` has not been set yet, `handle.modules.length` is in `1..64`, and all previously recorded ticks `startTick..lastTick` remained in `preview` phase (progress `0`).
- Added `wasSkipped` monotonic tracking on `OpenPresentation` so if the player requested skip before rebind, `skipped` stays monotonically `true` across the new handle's initial pre-`firstBuildTick` ticks (preserving v1 `checkRows` monotonicity).
- Guarded `open(...)` against empty module rosters (`< 1`) and duplicate `requestId` within the same episode.

### `game.mjs`
- **`onCoarsePlan`**: Removed `{ recordEpisode: !activeInputEpisode?.construction }` so `openConstruction(coarsePlan, preSubmitAnchor, requestId)` records immediately from the real first coarse tick for both committed and subsequently cancelled turns. (`onModuleReady` continues to defer streamed module readiness while `activeInputEpisode?.construction` is active so pre-geometry rows stay in `preview` with `progress === 0`.)
- **`openConstruction` & `releaseConstructionForRebind`**:
  - Added optional `{ existingRecording }` to `openConstruction` to call `recorder.rebind(anchorMeters, handle)` in place when rebinding an already-recording early preview; if rebind setup throws, closes `existingRecording` with `failed` so no active slot leaks.
  - Added `releaseConstructionForRebind(construction)` to release the old visual preview lease and presenter handle synchronously without closing the episode recorder.
- **Rebind branch (`!canReuse` in `submit()`)**:
  - Awaits any in-flight `construction.paint` **without** cancelling `construction.handle` first (preventing fixed-step holes while `keepWorldRunning` is true), then checks `isConstructionCancelled(construction)`.
  - Synchronously executes `releaseConstructionForRebind(construction)` followed immediately by `openConstruction(authoritativePlan, authoritativeAnchor, requestId, { existingRecording })` and `drawConstruction()`, preserving skip state and zero tick gaps.
- **Early cancel outcome preservation (`if (useModel)` `finally`)**:
  - Passes `earlyConstruction.outcome ?? { kind: 'cancelled', reason: ... }` to `closeConstruction` so explicit user cancel reasons are preserved, pre-cancel coarse ticks are retained, and `scene.renderCommitted()` clears the online canvas with 0 world writes.

### `game-construction-episode.test.ts`
- Kept existing tests intact.
- Added `'rebinds an open early coarse preview to repaired geometry under one requestId and keeps skipped monotonic'` verifying single-`requestId` rebind, `startTick` preservation, monotonic `skipped`, post-geometry rebind rejection, and duplicate-`requestId` rejection.

### `game-construction-resumable.test.ts`
- Kept all existing R3 tests verbatim.
- Added 2 normal-entry regression tests:
  1. `'normal-entry 36000-tick recording preserves early coarse preview across stair rebind and cancelled second turn with deterministic dual offline replay'` — reproduces the exact 2-turn `QA-RETURN.md` scenario (Turn 1 early coarse at ticks `62–68`, stair-repair rebind at tick `179`, single commit at `worldRevision: 1`, cleared after commit; Turn 2 early coarse at ticks `399–427`, cancel at tick `447`, cleared at `447–468` with 0 writes), decodes with unmodified v1 `decodeConstructionPresentationTrace`, and runs two independent `createConstructionPresentationReplay` passes over all 36,000 ticks verifying tick-for-tick determinism and `boundedCells` safety.
  2. `'game.mjs normal onCoarsePlan and rebind wiring records from first coarse tick without splitting requestId'` — guards the normal `game.mjs` wiring against reintroducing `recordEpisode: !activeInputEpisode?.construction` or split-request rebind.

## 3. Commands Executed, Exit Codes & Evidence

| Command | Exit Code | Result / Evidence |
| --- | ---: | --- |
| `git status && git rev-parse HEAD` | `128` | `fatal: not a git repository` (frozen snapshot directory; `BASELINE.sha` verified directly as `5207a7f6e909382fc2cf905832e293e927f46b9f`). |
| `node -v && npm -v` | `127` | `/bin/sh: node: command not found` (sandboxed shell blocks access to host Node/npm binaries). |
| `echo "$PATH"; ls -d /opt/homebrew/bin/node /usr/local/bin/node 2>/dev/null \|\| true` | `0` | Confirmed host Node paths (e.g. `~/.nvm/versions/node/v24.14.1/bin`, `/opt/homebrew/bin`) are not exposed inside the sandbox. |
| `shasum -a 256 game.mjs game-construction-episode.ts game-construction-episode.test.ts game-construction-resumable.test.ts game-construction-host.ts` | `0` | See SHA-256 table below. |

### Delivered File SHA-256 Checksums

- `game.mjs`: `9bdf22f53febddfffe06d6a6180108837ca4e2a2a1ddb4ed716b2500358b9632`
- `game-construction-episode.ts`: `51e5f1ffb6755fa74c0a548d0c52b9735d3f4c2e35e70e8906cf577948a6df44`
- `game-construction-episode.test.ts`: `57e0f86ec4f57f41190bd853081ef5edb415d0e6887754be14cd0d5ca81cf676`
- `game-construction-resumable.test.ts`: `03ff2c520ab3c7851742b1ac60d9bdf1be601595e082032a3c7d5fdfa542d6c3`
- `game-construction-host.ts` (untouched, matches `qa-reference/source.sha256`): `2b5193655b14fe9148e91ee3da208729995ddc99f3ba0f7caa430ce81429f21a`

## 4. Untested Items & Host Verification Commands (0 Real Model Calls)

Because the sandboxed command runner cannot execute host `node`, `npm`, `tsc`, or Chrome (`exit_code: 127`), the following runtime checks were **not executed** in this session and must be run on the host / QA runner:

1. `npm test` (runs `node tools/build/test.ts`, Vitest, and `npm run check:boundaries`, including the new `game-construction-episode.test.ts` and `game-construction-resumable.test.ts` regressions).
2. `npm run build` (runs `verify-sdk.ts`, `tsc --noEmit`, and `stage.ts`).
3. Host Chrome 10-minute (36,000-tick) normal-player-entry world recording + dual offline replay alignment check (`verify.ts` / `tools/batch/verify-construction-replay.ts`), confirming:
   - `committedOnlineFrameRepresented: true` across the first early coarse window,
   - `cancelledOnlineFrameRepresented: true` across the second pre-cancel coarse window,
   - post-commit and post-cancel windows clear cleanly with `worldRevision === 1` (single commit on Turn 1, 0 writes on Turn 2),
   - two offline world replays of the same downloaded archive match tick-for-tick.

```bash
cd /Users/maoruibin/extensions/github/elsewhere-voxel-wt/core-20261206-cp05-rec-r1
npm test
npm run build
```
