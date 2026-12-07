import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { LggModule, LggPlan } from './src/contracts/command.ts';
import type { StoredWorldEpisode } from './src/contracts/stored-world-episode.ts';
import type { BrowserWorldState } from './src/contracts/services/world.ts';
import { aircraftAltitudeMeters, aircraftOrbitRadiusMeters } from './src/contracts/services/stored-structures.ts';
import { createConstructionTimeline } from './src/presentation/internal/construction-timeline.ts';
import { compileGridLgg } from './src/content/internal/grid-lgg.ts';
import { allowedOpenCreationMaterials, openCreationMaterials, parseModelOutput, readModelSceneContext } from './src/command/planner/protocol.ts';
import { inspectStaticStructureLayer } from './src/kernel/stored-structure-data.ts';
import { createStructureStreamParser, resolveModulePreviewBoxes } from './src/command/planner/structure-stream.ts';
import { createPrairieConstructionEpisode } from './game-construction-episode.ts';
import {
  planConstructionPresentationTiming, verifyCompiledStructureClearance,
} from './game-construction-host.ts';
import {
  createConstructionTurnController, type ConstructionTurnUiUpdate,
} from './game-construction-turn.ts';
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

test('thin chain preserves pre-rebind [0,0,8]/w4 at tick 1 and transitions atomically to [4,0,8]/w12 + rewritten stair IDs at tick 2', async () => {
  const presenter = createMockPresenter();
  let simTick = 0;
  const candidateId = 'c'.repeat(40);
  const episode = createPrairieConstructionEpisode(candidateId, 1, 60);
  const uiUpdates: ConstructionTurnUiUpdate[] = [];
  const openedLeases: Array<{ planId: string; anchor: readonly number[]; boxes: Map<string, number>; closed: boolean }> = [];
  let activeLeaseCount = 0;

  const controller = createConstructionTurnController({
    presenter: () => presenter,
    openVisualLease(handle, anchorMeters) {
      // Enforce the exact production construction-preview.ts singleton active-lease invariant!
      if (activeLeaseCount > 0) {
        throw new Error('Construction preview renderer already has an active plan or is disposed');
      }
      activeLeaseCount++;
      const validIds = new Set(handle.modules.map(m => m.moduleId));
      const rec = { planId: handle.planId, anchor: [...anchorMeters], boxes: new Map<string, number>(), closed: false };
      openedLeases.push(rec);
      return {
        setModuleBoxes(moduleId, boxes) {
          // Enforce the exact production construction-preview.ts invariant!
          if (!validIds.has(moduleId)) throw new RangeError('Unknown construction preview module: ' + moduleId);
          rec.boxes.set(moduleId, boxes.length);
        },
        sync() { return true; },
        close() {
          if (!rec.closed) {
            rec.closed = true;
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

  // 1. Tick 1: Early coarse preview opens with anchor [0,0,8], width 4, old module ID 'stair-step-1'
  const earlyPlan: LggPlan = {
    planId: 'inn-early-coarse',
    bounds: { min: [0, 0, 0], max: [4, 4, 4] },
    modules: [{ moduleId: 'stair-step-1', bounds: { min: [0, 0, 0], max: [4, 4, 4] }, dependsOn: [] }],
  };
  const turn = controller.openTurn('req-rebind-1', earlyPlan, { x: 0, y: 0, z: 8 }, 'early-coarse');
  simTick = 1;
  presenter.advanceAll(simTick);
  episode.record(simTick);
  controller.markCoarseDrawn(turn, simTick);

  // Player presses Esc before rebind -> skipped must remain monotonic across segment boundary!
  assert.equal(controller.requestSkip('req-rebind-1'), true);

  // 2. Before tick 2: Authoritative placement shifts anchor to [4,0,8], width 12, and rewrites module IDs/count/order
  const authMod1 = { min: [0, 0, 0], max: [6, 8, 8] } as const;
  const authMod2 = { min: [6, 0, 0], max: [12, 8, 8] } as const;
  const authPlan: LggPlan = {
    planId: 'inn-repaired-auth',
    bounds: { min: [0, 0, 0], max: [12, 8, 8] },
    modules: [
      { moduleId: 'stair-tread-2', bounds: authMod2, dependsOn: [] },
      { moduleId: 'stair-tread-1', bounds: authMod1, dependsOn: ['stair-tread-2'] },
    ],
  };
  const authPreviewModules = [
    { moduleId: 'stair-tread-2', occupiedLocalCells: [authMod2] },
    { moduleId: 'stair-tread-1', occupiedLocalCells: [authMod1] },
  ];
  const bound = await controller.bindAuthoritativePreview('req-rebind-1', {
    anchorMeters: [4, 0, 8],
    plan: authPlan,
    modules: authPreviewModules,
  });
  assert.equal(bound.ok, true);
  assert.equal(bound.rebound, true);
  assert.equal(bound.mismatchReason, 'ANCHOR_MISMATCH');
  assert.equal(openedLeases[0]!.closed, true);
  assert.equal(openedLeases[1]!.closed, false);

  // Feeding repaired module boxes to the rebound lease MUST NOT throw 'Unknown construction preview module'!
  for (const { moduleId, occupiedLocalCells } of authPreviewModules) {
    bound.turn.lease.setModuleBoxes(moduleId, occupiedLocalCells);
  }
  episode.setGeometry({ availableTick: 2, modules: authPreviewModules });

  // Advance ticks 2..5 until completed (with preserved skip accelerating completion after previewTicks)
  simTick = 2;
  presenter.advanceAll(simTick);
  episode.record(simTick);
  controller.markCoarseDrawn(bound.turn, simTick);

  for (const mod of authPreviewModules) bound.turn.handle.markReady(mod.moduleId);
  while (bound.turn.handle.phase !== 'completed') {
    simTick++;
    presenter.advanceAll(simTick);
    episode.record(simTick);
  }
  const admittedTick = simTick + 1;
  const term1 = controller.terminate(bound.turn, { kind: 'committed', admittedTick, worldRevision: 1 });
  assert.equal(term1.closed, true);
  assert.equal(term1.needsRedraw, false);
  assert.equal(presenter.activeCount, 0);

  // 3. Second turn: cancelled BEFORE rebind -> early coarse ticks recorded, UI reset, needsRedraw=true, 0 writes
  simTick = 20;
  const cancelPlan: LggPlan = {
    planId: 'cancel-early-coarse',
    bounds: { min: [0, 0, 0], max: [4, 4, 4] },
    modules: [{ moduleId: 'mass-1', bounds: { min: [0, 0, 0], max: [4, 4, 4] }, dependsOn: [] }],
  };
  const turn2 = controller.openTurn('req-cancel-2', cancelPlan, { x: 0, y: 0, z: 8 }, 'early-coarse');
  for (let t = 21; t <= 25; t++) {
    simTick = t;
    presenter.advanceAll(simTick);
    episode.record(simTick);
  }
  controller.requestCancel('player-cancelled-early', 'req-cancel-2');
  const term2 = controller.terminate(turn2);
  assert.equal(term2.closed, true);
  assert.equal(term2.needsRedraw, true);
  assert.equal(uiUpdates.at(-1)?.controlsVisible, false);
  assert.equal(uiUpdates.at(-1)?.statusText, '');
  assert.equal(uiUpdates.at(-1)?.composerStage, 'cancelled');

  // Late callbacks for terminally settled turn must be rejected!
  assert.equal(controller.acceptStreamedModule('req-cancel-2', {
    moduleId: 'mass-1', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' },
  }), false);
  const lateRebind = await controller.bindAuthoritativePreview('req-cancel-2', {
    anchorMeters: [4, 0, 8], plan: authPlan, modules: authPreviewModules,
  });
  assert.equal(lateRebind.ok, false);

  // 4. Export trace and verify with OFFICIAL decoder + OFFICIAL offline replay!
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
          { type: 'fillBox', materialId: 'stone', aabb: { min: [16, 0, 32], max: [22, 8, 40] } },
          { type: 'fillBox', materialId: 'wood', aabb: { min: [22, 0, 32], max: [28, 8, 40] } },
        ],
      }],
    },
  };
  const world: StoredWorldEpisode = {
    kind: 'world-edit-episode',
    schemaVersion: 1,
    metadata: { candidateId, firstTick: 1, endTick: 60, tickRateHz: 60, seed: 0, projection: 'authoritative-world', initialRevision: 0 },
    transactions: [{
      kind: 'commit', requestId: 'req-rebind-1', sequence: 0, baseRevision: 0, worldRevision: 1, admittedTick,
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
  const traceBytes = new Uint8Array(await traceBlob.arrayBuffer());

  const decoded = decodeConstructionPresentationTrace(traceBytes, { world, worldSha256: sha256(worldBytes) });
  assert.equal(decoded.schemaVersion, 2);
  assert.equal(decoded.presentations.length, 2);

  // Replay and assert exact tick-1 vs tick-2 anchor & width (the exact QA counterexample!)
  const observedByTick = new Map<number, { anchor: readonly number[]; width: number; modules: string[] }>();
  const replay = createConstructionPresentationReplay(decoded, {
    open(view, anchorMeters) {
      return {
        setModuleBoxes() {},
        sync() {
          observedByTick.set(view.tick, {
            anchor: [...anchorMeters],
            width: view.bounds.max[0] - view.bounds.min[0],
            modules: view.modules.map(m => m.moduleId),
          });
          return true;
        },
        close() {},
      };
    },
  });
  for (let t = 0; t <= 60; t++) replay.renderAt(t);
  replay.close();

  assert.deepEqual(observedByTick.get(1), { anchor: [0, 0, 8], width: 4, modules: ['stair-step-1'] });
  assert.deepEqual(observedByTick.get(2), { anchor: [4, 0, 8], width: 12, modules: ['stair-tread-2', 'stair-tread-1'] });
  assert.deepEqual(observedByTick.get(21), { anchor: [0, 0, 8], width: 4, modules: ['mass-1'] });
  assert.deepEqual(observedByTick.get(25), { anchor: [0, 0, 8], width: 4, modules: ['mass-1'] });
  assert.equal(observedByTick.has(26), false);
});

test('single-authority admission safety guard rejects player overlap without shifting anchor', () => {
  const mods = [{ moduleId: 'wall', occupiedLocalCells: [{ min: [0, 0, 0], max: [4, 8, 4] }] }];
  // Anchor [4, 0, 8] -> solid spans x:[4,5], y:[0,2], z:[8,9]
  assert.deepEqual(verifyCompiledStructureClearance([4, 0, 8], mods, { min: [0, 0, 0], max: [1, 1.5, 1] }), { ok: true });
  const blocked = verifyCompiledStructureClearance([4, 0, 8], mods, { min: [4.2, 0, 8.2], max: [4.7, 1.5, 8.7] });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.reason, 'UNSAFE_PLAYER_POSITION');
});

test('unified stream parser and final parser agree on blue-stone, wood, multi-cutouts, and reject invalid materials fail-closed', () => {
  const payload = {
    action: 'structure',
    color: null,
    message: null,
    structure: {
      plan: {
        planId: 'blue-arch-two-windows',
        bounds: { min: [0, 0, 0], max: [8, 8, 2] },
        modules: [
          { moduleId: 'front-wall', bounds: { min: [0, 0, 0], max: [8, 8, 2] }, dependsOn: [] },
        ],
      },
      modules: [
        {
          moduleId: 'front-wall',
          revision: 1,
          description: {
            kind: 'grid-box-v1',
            materialId: 'blue-stone',
            cutouts: [
              { min: [1, 0, 0], max: [3, 5, 2] },
              { min: [5, 2, 0], max: [7, 5, 2] },
            ],
          },
        },
      ],
    },
  };
  const raw = JSON.stringify(payload);
  let streamedPlan: LggPlan | undefined;
  const streamedModules: LggModule[] = [];
  const parser = createStructureStreamParser({
    onCoarsePlan(plan) { streamedPlan = plan; },
    onModuleReady(mod) { streamedModules.push(mod); },
  });
  // Push in tiny odd-sized chunks to test incremental cursor state machine
  for (let i = 0; i < raw.length; i += 7) parser.push(raw.slice(i, i + 7));
  assert.equal(parser.aborted, false);
  assert.equal(streamedPlan?.planId, 'blue-arch-two-windows');
  assert.equal(streamedModules.length, 1);

  const previewBoxes = resolveModulePreviewBoxes(streamedPlan!.modules[0]!.bounds, streamedModules[0]!);
  assert.ok(previewBoxes.length > 1);

  const finalParsed = parseModelOutput(raw, true);
  assert.equal(finalParsed?.kind, 'structure');
  const compiled = compileGridLgg(streamedPlan, streamedModules, {
    worldRevision: 0,
    allowedMaterials: allowedOpenCreationMaterials,
  });
  assert.equal(compiled.ok, true);
  if (compiled.ok) {
    assert.equal(compiled.patch.ops.length, previewBoxes.length);
    assert.ok(compiled.patch.ops.every(op => op.type === 'fillBox' && op.materialId === 'blue-stone'));
  }

  // Fail-closed negative: invalid material "blue" rejected in BOTH stream and final parser (never becomes "stone")
  const invalidRaw = raw.replace('"blue-stone"', '"blue"');
  const badStream = createStructureStreamParser({});
  badStream.push(invalidRaw);
  assert.equal(badStream.aborted, true);
  assert.equal(badStream.emittedModules, 0);
  assert.equal(parseModelOutput(invalidRaw, true), undefined);
});

test('bounded staged construction timing caps total build latency at <= 3.0s @ 60 Hz', () => {
  const plan: LggPlan = {
    planId: 'deep-chain',
    bounds: { min: [0, 0, 0], max: [20, 10, 4] },
    modules: Array.from({ length: 10 }, (_, idx) => ({
      moduleId: `mod-${idx}`,
      bounds: { min: [idx * 2, 0, 0], max: [idx * 2 + 2, 4, 4] },
      dependsOn: idx === 0 ? [] : [`mod-${idx - 1}`],
    })),
  };
  const timing = planConstructionPresentationTiming(plan, 100);
  assert.equal(timing.criticalPathStages, 10);
  assert.ok(timing.estimatedBuildTicks <= 180);
});

test('thin-chain governance invariants: zero dead coordinator, single placeModelStructure, always-on episode recording', () => {
  const hostSource = readFileSync(new URL('./game-construction-host.ts', import.meta.url), 'utf8');
  const gameSource = readFileSync(new URL('./game.mjs', import.meta.url), 'utf8');
  assert.equal(hostSource.includes('createConstructionTaskCoordinator'), false);
  assert.equal(gameSource.includes('createConstructionTurnController'), true);
  assert.equal(gameSource.includes('verifyAdmissionClearance'), true);
  assert.equal(gameSource.includes('recordEpisode: !activeInputEpisode?.construction'), false);
  const placeCalls = gameSource.match(/storedStructures\.placeModelStructure\(/g) ?? [];
  assert.equal(placeCalls.length, 1, 'submit() must call placeModelStructure exactly once to avoid livePlacement anchor drift');
  const sceneSource = readFileSync(new URL('./scene.mjs', import.meta.url), 'utf8');
  for (const mat of openCreationMaterials) {
    assert.ok(gameSource.includes(`'${mat}'`), `ALL_STRUCTURE_MATERIALS in game.mjs must include ${mat}`);
    assert.ok(
      sceneSource.includes(`'${mat}':`) || sceneSource.includes(`${mat}:`),
      `scene.mjs resolveMaterial specs must include ${mat}`,
    );
  }
  assert.ok(
    aircraftAltitudeMeters >= 3.2 && aircraftAltitudeMeters <= 4.5,
    `aircraftAltitudeMeters (${aircraftAltitudeMeters}) must stay in default follow-camera visible low-sky band above trees`,
  );
  assert.ok(
    aircraftOrbitRadiusMeters >= 2.0 && aircraftOrbitRadiusMeters <= 4.0,
    `aircraftOrbitRadiusMeters (${aircraftOrbitRadiusMeters}) must stay in visible orbit radius`,
  );
  assert.equal(gameSource.includes('function syncGameplayVisualActors()'), true, 'prairie must gate mechanics debug boxes behind #mechanics-panel');
  assert.equal(gameSource.includes("const viewAircraft = $('view-aircraft')"), true, 'view-aircraft button must be wired in game.mjs');
  assert.equal(sceneSource.includes('setAircraftView(id)'), true, 'scene.mjs must expose setAircraftView(id)');
  assert.equal(gameSource.includes('function createTurnMessage('), true, 'game.mjs must render default-collapsed expandable process trace');
  assert.equal(gameSource.includes('function resolveEstimatedAnchor('), true, 'game.mjs must resolve model-estimated placement');
  assert.equal(sceneSource.includes('function applyStructureWaterVolumes('), true, 'scene.mjs must render structure water volumes as translucent animated water');
});

test('water ops are excluded from solid static chunk colliders while basin walls stay solid', () => {
  const poolState: BrowserWorldState = {
    schemaVersion: 1,
    revision: 1,
    houses: [],
    lastHouseId: null,
    undo: [],
    structureState: {
      schemaVersion: 1,
      structures: [{
        id: 'structure-1',
        name: '游泳池',
        houseUndoDepth: 0,
        ops: [
          { type: 'fillBox', aabb: { min: [-8, 0, -8], max: [8, 1, 8] }, materialId: 'blue-stone' },
          { type: 'fillBox', aabb: { min: [-7, 1, -7], max: [7, 5, 7] }, materialId: 'water' },
        ],
      }],
    },
  };
  const staticLayer = inspectStaticStructureLayer(poolState);
  assert.equal(staticLayer.ops.length, 1);
  assert.equal(staticLayer.ops[0]?.materialId, 'blue-stone');
});

test('model-estimated placement and sanitized sceneContext parse & fail-closed on out-of-range values', () => {
  const payload = {
    action: 'structure',
    color: null,
    message: null,
    structure: {
      plan: {
        planId: 'pool-right',
        title: '泳池',
        placement: { forwardMeters: 8.5, rightMeters: 4.25 },
        bounds: { min: [-4, 0, -4], max: [4, 4, 4] },
        modules: [{ moduleId: 'basin', bounds: { min: [-4, 0, -4], max: [4, 4, 4] }, dependsOn: [] }],
      },
      modules: [{ moduleId: 'basin', revision: 1, description: { kind: 'grid-box-v1', materialId: 'blue-stone' } }],
    },
  };
  const parsed = parseModelOutput(JSON.stringify(payload), true);
  assert.equal(parsed?.kind, 'structure');
  if (parsed?.kind === 'structure') {
    assert.deepEqual(parsed.plan.placement, { forwardMeters: 8.5, rightMeters: 4.25 });
  }
  const bad = structuredClone(payload);
  bad.structure.plan.placement.forwardMeters = 99;
  assert.equal(parseModelOutput(JSON.stringify(bad), true), undefined);

  const validCtx = readModelSceneContext({
    existingStructures: [{ title: '泳池', forwardMeters: 8, rightMeters: 0, widthMeters: 6, heightMeters: 1.5, depthMeters: 4 }],
  });
  assert.equal(validCtx?.existingStructures.length, 1);
  assert.equal(readModelSceneContext({ existingStructures: [{ title: '', forwardMeters: 0, rightMeters: 0, widthMeters: 1, heightMeters: 1, depthMeters: 1 }] }), undefined);
});
