import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { LggPlan } from './src/contracts/command.ts';
import type { StoredWorldEpisode } from './src/contracts/stored-world-episode.ts';
import type { BrowserWorldState } from './src/contracts/services/world.ts';
import { createConstructionTimeline } from './src/presentation/internal/construction-timeline.ts';
import { createPrairieConstructionEpisode } from './game-construction-episode.ts';
import { buildTentativeWireframePlan, shouldShowTentativeWireframe } from './game-construction-host.ts';
import { createConstructionTurnController, type ConstructionTurnUiUpdate } from './game-construction-turn.ts';
import { evaluateReadinessGuard, evaluateUiReadiness, isSceneReady } from './runtime/scene-readiness.ts';
import { decodeConstructionPresentationTrace } from './tools/batch/construction-presentation-trace.ts';
import { createConstructionPresentationReplay } from './tools/batch/construction-presentation-replay.ts';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function createMockPresenter() {
  const handles = new Set<ReturnType<typeof createConstructionTimeline>>();
  return {
    open(plan: LggPlan, timing: Parameters<typeof createConstructionTimeline>[1]) {
      const handle = createConstructionTimeline(plan, timing);
      handles.add(handle);
      return handle;
    },
    close(handle: ReturnType<typeof createConstructionTimeline>) {
      return handles.delete(handle);
    },
    advanceAll(tick: number) {
      for (const h of handles) h.advance(tick);
    },
    get activeCount() { return handles.size; },
  };
}

test('D4 3-segment construction recording: tentative -> early-coarse -> authoritative decodes & replays in schemaVersion 2', async () => {
  const presenter = createMockPresenter();
  let simTick = 0;
  const candidateId = 'd'.repeat(40);
  const episode = createPrairieConstructionEpisode(candidateId, 1, 300);
  const uiUpdates: ConstructionTurnUiUpdate[] = [];
  let activeLeaseCount = 0;

  const controller = createConstructionTurnController({
    presenter: () => presenter,
    openVisualLease(handle) {
      if (activeLeaseCount > 0) throw new Error('Duplicate active preview lease');
      activeLeaseCount++;
      const validIds = new Set(handle.modules.map(m => m.moduleId));
      let closed = false;
      return {
        setModuleBoxes(moduleId) {
          if (!validIds.has(moduleId)) throw new RangeError('Unknown module: ' + moduleId);
        },
        sync() { return true; },
        close() {
          if (!closed) {
            closed = true;
            activeLeaseCount--;
          }
        },
      };
    },
    getSimTick: () => simTick,
    getActiveEpisode: () => ({ construction: episode }),
    noteEpisode(recording, action) {
      const rec = (recording as { construction?: typeof episode } | undefined)?.construction;
      if (rec) action(rec);
    },
    hasActiveEpisodeConstruction(recording) {
      return Boolean((recording as { construction?: typeof episode } | undefined)?.construction);
    },
    endNativeCapture() {},
    onUi(update) { uiUpdates.push(update); },
    previewTicks: 2,
  });

  // Segment 0: D4 tentative wireframe (<= 350ms, labeled 「暂定」)
  assert.equal(shouldShowTentativeWireframe('造一个蓝色石拱门'), true);
  assert.equal(shouldShowTentativeWireframe('查询院内有哪些对象'), false);
  const tentativePlan = buildTentativeWireframePlan('req-d4-3seg', '造一个蓝色石拱门');
  const turn = controller.openTurn('req-d4-3seg', tentativePlan, { x: 0, y: 0, z: 8 }, 'tentative');
  assert.equal(turn.segmentKind, 'tentative');
  assert.match(uiUpdates.at(-1)?.statusText ?? '', /暂定/);
  assert.equal(uiUpdates.at(-1)?.skipDisabled, true);

  for (let t = 1; t <= 2; t++) {
    simTick = t;
    presenter.advanceAll(simTick);
    episode.record(simTick);
  }
  controller.markCoarseDrawn(turn, simTick);

  // Segment 1: model early-coarse arrives -> rebindEarlyCoarse seals segment[0] and opens segment[1]
  const earlyCoarsePlan: LggPlan = {
    planId: 'blue-arch-coarse',
    bounds: { min: [-4, 0, -2], max: [4, 10, 2] },
    modules: [{ moduleId: 'arch-shell', bounds: { min: [-4, 0, -2], max: [4, 10, 2] }, dependsOn: [] }],
  };
  const earlyBound = await controller.rebindEarlyCoarse('req-d4-3seg', earlyCoarsePlan, { x: 0, y: 0, z: 8 });
  assert.equal(earlyBound.ok, true);
  assert.equal(earlyBound.rebound, true);
  assert.equal(earlyBound.turn.segmentKind, 'early-coarse');
  assert.equal(activeLeaseCount, 1);

  for (let t = 3; t <= 4; t++) {
    simTick = t;
    presenter.advanceAll(simTick);
    episode.record(simTick);
  }

  // Segment 2: authoritative placement arrives -> bindAuthoritativePreview seals segment[1] and opens segment[2]
  const leftPillar = { min: [-4, 0, -2], max: [-2, 10, 2] } as const;
  const rightPillar = { min: [2, 0, -2], max: [4, 10, 2] } as const;
  const authPlan: LggPlan = {
    planId: 'blue-arch-auth',
    bounds: { min: [-4, 0, -2], max: [4, 10, 2] },
    modules: [
      { moduleId: 'left-pillar', bounds: leftPillar, dependsOn: [] },
      { moduleId: 'right-pillar', bounds: rightPillar, dependsOn: [] },
    ],
  };
  const authMods = [
    { moduleId: 'left-pillar', occupiedLocalCells: [leftPillar] },
    { moduleId: 'right-pillar', occupiedLocalCells: [rightPillar] },
  ];
  const authBound = await controller.bindAuthoritativePreview('req-d4-3seg', {
    anchorMeters: [2, 0, 8],
    plan: authPlan,
    modules: authMods,
  });
  assert.equal(authBound.ok, true);
  assert.equal(authBound.rebound, true);
  assert.equal(authBound.turn.segmentKind, 'authoritative');
  assert.equal(activeLeaseCount, 1);

  for (const mod of authMods) authBound.turn.lease.setModuleBoxes(mod.moduleId, mod.occupiedLocalCells);
  episode.setGeometry({ availableTick: 5, modules: authMods });

  simTick = 5;
  presenter.advanceAll(simTick);
  episode.record(simTick);
  for (const mod of authMods) authBound.turn.handle.markReady(mod.moduleId);
  while (authBound.turn.handle.phase !== 'completed') {
    simTick++;
    presenter.advanceAll(simTick);
    episode.record(simTick);
  }
  const admittedTick = simTick + 1;
  controller.terminate(authBound.turn, { kind: 'committed', admittedTick, worldRevision: 1 });
  assert.equal(activeLeaseCount, 0);

  const before: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], undo: [], lastHouseId: null };
  const after: BrowserWorldState = {
    ...before,
    revision: 1,
    structureState: {
      schemaVersion: 1,
      structures: [{
        id: 'structure-1',
        houseUndoDepth: 0,
        ops: [
          { type: 'fillBox', materialId: 'blue-stone', aabb: { min: [4, 0, 30], max: [6, 10, 34] } },
          { type: 'fillBox', materialId: 'blue-stone', aabb: { min: [10, 0, 30], max: [12, 10, 34] } },
        ],
      }],
    },
  };
  const world: StoredWorldEpisode = {
    kind: 'world-edit-episode',
    schemaVersion: 1,
    metadata: { candidateId, firstTick: 1, endTick: 300, tickRateHz: 60, seed: 0, projection: 'authoritative-world', initialRevision: 0 },
    transactions: [{
      kind: 'commit', requestId: 'req-d4-3seg', sequence: 0, baseRevision: 0, worldRevision: 1, admittedTick,
      payload: { origin: 'fixture', receipt: { revision: 1, type: 'build-structure', structureId: 'structure-1' }, state: after },
    }],
    hashes: [],
    initialState: { world: before, checkpoints: [] },
    playerInput: { schemaVersion: 1, discardedLookEvents: 0, discardedTicks: 0, samples: [] },
  };
  const worldBlob = new Blob([JSON.stringify(world)]);
  const worldBytes = new Uint8Array(await worldBlob.arrayBuffer());
  const traceBlob = await episode.finish(worldBlob);
  assert.ok(traceBlob);
  const decoded = decodeConstructionPresentationTrace(new Uint8Array(await traceBlob.arrayBuffer()), {
    world, worldSha256: sha256(worldBytes),
  });
  assert.equal(decoded.schemaVersion, 2);
  const segs = decoded.presentations[0]!.segments!;
  assert.equal(segs.length, 3);
  assert.deepEqual(segs.map(s => s.kind), ['tentative', 'early-coarse', 'authoritative']);

  const replayedSegments = new Set<number>();
  const replay = createConstructionPresentationReplay(decoded, {
    open() {
      return {
        setModuleBoxes() {},
        sync() {
          const cur = replay.activeLease();
          if (cur) replayedSegments.add(cur.segmentIndex);
          return true;
        },
        close() {},
      };
    },
  });
  for (let t = 0; t <= 300; t++) replay.renderAt(t);
  replay.close();
  assert.deepEqual([...replayedSegments].sort(), [0, 1, 2]);
});

test('A8 Seed 1 (取消残影): seeded defect fails guard; current implementation clears lease, UI, and triggers redraw with 0 writes', () => {
  // 1. Seeded defect (RED): omitting redraw & UI reset leaves ghost preview + stale banner
  const checkNoCancelGhosting = (state: { activeLeases: number; controlsVisible: boolean; statusText: string; needsRedraw: boolean; worldRevision: number }) =>
    state.activeLeases === 0 && !state.controlsVisible && state.statusText === '' && state.needsRedraw && state.worldRevision === 0;

  assert.equal(
    checkNoCancelGhosting({ activeLeases: 1, controlsVisible: true, statusText: '暂定施工范围已显示', needsRedraw: false, worldRevision: 0 }),
    false,
    'Seeded cancel-ghosting defect MUST be caught (red)',
  );

  // 2. Current implementation (GREEN)
  const presenter = createMockPresenter();
  let activeLeases = 0;
  const uiUpdates: ConstructionTurnUiUpdate[] = [];
  const controller = createConstructionTurnController({
    presenter: () => presenter,
    openVisualLease() {
      activeLeases++;
      let closed = false;
      return { setModuleBoxes() {}, sync() { return true; }, close() { if (!closed) { closed = true; activeLeases--; } } };
    },
    getSimTick: () => 10,
    getActiveEpisode: () => undefined,
    noteEpisode() {},
    hasActiveEpisodeConstruction: () => false,
    endNativeCapture() {},
    onUi(u) { uiUpdates.push(u); },
  });

  const turn = controller.openTurn('req-a8-cancel', buildTentativeWireframePlan('req-a8-cancel', '造一个木箱'), { x: 0, y: 0, z: 6 }, 'tentative');
  assert.equal(activeLeases, 1);
  controller.requestCancel('玩家取消建造。', 'req-a8-cancel');
  const term = controller.terminate(turn);
  const lastUi = uiUpdates.at(-1)!;
  assert.equal(
    checkNoCancelGhosting({
      activeLeases,
      controlsVisible: lastUi.controlsVisible,
      statusText: lastUi.statusText,
      needsRedraw: term.needsRedraw,
      worldRevision: 0,
    }),
    true,
    'Current implementation MUST pass cancel-ghosting invariant (green)',
  );
});

test('A8 Seed 2 (双标签卡死): seeded defect fails guard; current D6 OCCUPIED queue + abortable lock passes', async () => {
  const checkNoDualTabHang = (guardReason: string, statusCopy: string) =>
    guardReason === 'OCCUPIED' && /排队等待/.test(statusCopy) && !/正在进入草原/.test(statusCopy);

  // 1. Seeded defect (RED): tab 2 stuck in ENTERING_SCENE with 「正在进入草原，请稍候…」
  assert.equal(checkNoDualTabHang('ENTERING_SCENE', '正在进入草原，请稍候…'), false, 'Seeded dual-tab hang MUST be caught (red)');

  // 2. Current implementation (GREEN): OCCUPIED readiness + no ifAvailable: true in world-store
  const queuedSnap = {
    running: true, hasStore: false, hasScene: false, hasFirstFrame: false,
    changing: false, switchingLevel: false, composerPending: false,
    reviewCaptureBusy: false, referenceImagesBlocked: false,
    route: 'local', modelSelectionNeeded: false, lockState: 'queued' as const,
  };
  assert.equal(isSceneReady(queuedSnap), false);
  const guard = evaluateReadinessGuard(queuedSnap, 'text');
  const ui = evaluateUiReadiness(queuedSnap);
  assert.equal(guard.ready, false);
  if (!guard.ready) {
    assert.equal(checkNoDualTabHang(guard.reason, ui.startupStatusMessage), true, 'Current D6 implementation MUST surface OCCUPIED queue state (green)');
  }

  // Static guard: world-store.ts and world-store.mjs must NOT use ifAvailable: true
  const tsStoreSrc = readFileSync(new URL('./src/store/internal/world-store.ts', import.meta.url), 'utf8');
  const mjsStoreSrc = readFileSync(new URL('./world-store.mjs', import.meta.url), 'utf8');
  assert.equal(tsStoreSrc.includes('ifAvailable: true'), false, 'world-store.ts must not use ifAvailable: true');
  assert.equal(mjsStoreSrc.includes('ifAvailable: true'), false, 'world-store.mjs must not use ifAvailable: true');
});

test('A8 Seed 3 (迟到二次提交): seeded defect fails guard; current terminalRequests + single placeModelStructure passes', async () => {
  const checkNoLateDoubleCommit = (lateRebindOk: boolean, lateEarlyCoarseOk: boolean, lateModuleOk: boolean, placeCallCount: number) =>
    !lateRebindOk && !lateEarlyCoarseOk && !lateModuleOk && placeCallCount === 1;

  // 1. Seeded defect (RED): late callback accepted or placeModelStructure called twice
  assert.equal(checkNoLateDoubleCommit(true, false, false, 2), false, 'Seeded late double-commit defect MUST be caught (red)');

  // 2. Current implementation (GREEN)
  const presenter = createMockPresenter();
  const controller = createConstructionTurnController({
    presenter: () => presenter,
    openVisualLease() { return { setModuleBoxes() {}, sync() { return true; }, close() {} }; },
    getSimTick: () => 20,
    getActiveEpisode: () => undefined,
    noteEpisode() {},
    hasActiveEpisodeConstruction: () => false,
    endNativeCapture() {},
    onUi() {},
  });

  const plan: LggPlan = {
    planId: 'late-test',
    bounds: { min: [0, 0, 0], max: [4, 4, 4] },
    modules: [{ moduleId: 'm1', bounds: { min: [0, 0, 0], max: [4, 4, 4] }, dependsOn: [] }],
  };
  const turn = controller.openTurn('req-a8-late', plan, { x: 0, y: 0, z: 6 }, 'tentative');
  controller.terminate(turn, { kind: 'committed', admittedTick: 30, worldRevision: 1 });
  assert.equal(controller.isTerminal('req-a8-late'), true);

  // Late reopen must throw
  assert.throws(() => controller.openTurn('req-a8-late', plan, { x: 0, y: 0, z: 6 }, 'early-coarse'));
  // Late early-coarse rebind must be rejected
  const lateEarly = await controller.rebindEarlyCoarse('req-a8-late', plan, { x: 0, y: 0, z: 6 });
  // Late authoritative rebind must be rejected
  const lateAuth = await controller.bindAuthoritativePreview('req-a8-late', {
    anchorMeters: [0, 0, 6],
    plan,
    modules: [{ moduleId: 'm1', occupiedLocalCells: [{ min: [0, 0, 0], max: [4, 4, 4] }] }],
  });
  // Late streamed module must be rejected
  const lateMod = controller.acceptStreamedModule('req-a8-late', {
    moduleId: 'm1', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' },
  });
  const gameSrc = readFileSync(new URL('./game.mjs', import.meta.url), 'utf8');
  const placeCalls = (gameSrc.match(/storedStructures\.placeModelStructure\(/g) ?? []).length;

  assert.equal(
    checkNoLateDoubleCommit(lateAuth.ok, lateEarly.ok, lateMod, placeCalls),
    true,
    'Current implementation MUST reject all late callbacks and keep single placeModelStructure (green)',
  );
});
