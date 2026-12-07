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
import { classifyPlannerPromptIntent } from './src/command/planner/prompt-profile.ts';
import { inspectStaticStructureLayer, validStoredStructureTransition } from './src/kernel/stored-structure-data.ts';
import { prepareStructureEdit } from './src/command/local/internal/structure-edit.ts';
import { storedStructures } from './src/world/internal/stored-structures.ts';
import { compileModelStructure } from './src/world/internal/model-structure-placement.ts';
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
  assert.equal(gameSource.includes('async function performGlobalClear('), true, 'game.mjs must wire global clear action');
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
    indoorContext: {
      roomTitle: '小屋室内',
      forwardMinMeters: -1.5,
      forwardMaxMeters: 3.5,
      rightMinMeters: -2.25,
      rightMaxMeters: 2.25,
      ceilingHeightMeters: 2.25,
    },
  });
  assert.equal(validCtx?.existingStructures.length, 1);
  assert.equal(validCtx?.indoorContext?.roomTitle, '小屋室内');
  assert.equal(validCtx?.indoorContext?.ceilingHeightMeters, 2.25);
  assert.equal(readModelSceneContext({ existingStructures: [{ title: '', forwardMeters: 0, rightMeters: 0, widthMeters: 1, heightMeters: 1, depthMeters: 1 }] }), undefined);
  assert.equal(readModelSceneContext({
    existingStructures: [],
    indoorContext: { roomTitle: '坏房间', forwardMinMeters: 3, forwardMaxMeters: 1, rightMinMeters: -2, rightMaxMeters: 2, ceilingHeightMeters: 2.25 },
  }), undefined);
  assert.equal(classifyPlannerPromptIntent('在我面前生成一个沙发'), 'simple-prop');
});

test('indoor room-aware placement keeps a sofa inside the enclosing room on 1F and 2F instead of pushing it outside', async () => {
  const sofaPlan: LggPlan = {
    planId: 'indoor-sofa',
    title: '沙发',
    mobility: 'pushable',
    massKg: 35,
    bounds: { min: [-3, 0, -2], max: [3, 4, 2] }, // 1.5m x 1.0m x 1.0m
    modules: [
      { moduleId: 'base', bounds: { min: [-3, 0, -2], max: [3, 2, 2] }, dependsOn: [] },
      { moduleId: 'back', bounds: { min: [-3, 2, -2], max: [3, 4, -1] }, dependsOn: ['base'] },
    ],
  };
  const sofaModules: LggModule[] = [
    { moduleId: 'base', revision: 1, description: { kind: 'grid-box-v1', materialId: 'fabric' } },
    { moduleId: 'back', revision: 1, description: { kind: 'grid-box-v1', materialId: 'fabric' } },
  ];
  const wallObstacles = [
    { min: [-2.5, 0, -2.75], max: [2.5, 4.5, -2.5] },
    { min: [-2.5, 0, -2.5], max: [-2.25, 4.5, 2.5] },
    { min: [2.25, 0, -2.5], max: [2.5, 4.5, 2.5] },
    { min: [-2.5, 0, 2.5], max: [-0.5, 4.5, 2.75] },
    { min: [0.75, 0, 2.5], max: [2.5, 4.5, 2.75] },
  ];

  // Case 1: Standing on 1F near south entrance facing north; even if primary anchor overshoots slightly near north wall,
  // indoor placement keeps the sofa strictly inside the room on 1F (y = 0).
  const indoor1F = { min: [-2.25, 0, -2.5] as [number, number, number], max: [2.25, 2.25, 2.5] as [number, number, number] };
  const placed1F = await compileModelStructure(
    1,
    { kind: 'structure', plan: sofaPlan, modules: sofaModules },
    { x: 0, y: 0, z: -2.25 },
    {
      compiler: { compile: compileGridLgg },
      allowedMaterials: allowedOpenCreationMaterials,
      yawQuarter: 0,
      lookForwardXZ: [0, -1],
      playerOriginMeters: [0, 0.49, 1.5],
      playerBoundsMeters: { min: [-0.23, 0, 1.27], max: [0.23, 0.98, 1.73] },
      obstaclesMeters: wallObstacles,
      indoorBoundsMeters: indoor1F,
      worldBoundsMeters: { min: [-61, -4, -61], max: [61, 48, 61] },
      sampleGroundHeight: (x, z) => (x >= -2.3 && x <= 2.3 && z >= -2.55 && z <= 2.55 ? 0 : 0),
    },
  );
  assert.equal(placed1F.ok, true);
  if (placed1F.ok && placed1F.preview) {
    const [ax, ay, az] = placed1F.preview.anchorMeters;
    assert.equal(ay, 0, '1F indoor sofa must rest on y=0');
    assert.ok(ax >= -1.5 && ax <= 1.5, `1F indoor sofa X (${ax}) must stay inside room`);
    assert.ok(az >= -2.0 && az <= 2.0, `1F indoor sofa Z (${az}) must stay inside room`);
  }

  // Case 2: Standing on 2F (floor y = 2.25); sofa must stay inside 2F room at y = 2.25.
  const indoor2F = { min: [-2.25, 2.25, -2.5] as [number, number, number], max: [2.25, 4.5, 2.5] as [number, number, number] };
  const placed2F = await compileModelStructure(
    1,
    { kind: 'structure', plan: sofaPlan, modules: sofaModules },
    { x: 0, y: 2.25, z: -0.25 },
    {
      compiler: { compile: compileGridLgg },
      allowedMaterials: allowedOpenCreationMaterials,
      yawQuarter: 0,
      lookForwardXZ: [0, -1],
      playerOriginMeters: [0, 2.74, 1.25],
      playerBoundsMeters: { min: [-0.23, 2.25, 1.02], max: [0.23, 3.23, 1.48] },
      obstaclesMeters: wallObstacles,
      indoorBoundsMeters: indoor2F,
      worldBoundsMeters: { min: [-61, -4, -61], max: [61, 48, 61] },
      sampleGroundHeight: (x, z) => (x >= -2.3 && x <= 2.3 && z >= -2.55 && z <= 2.55 ? 2.25 : 0),
    },
  );
  assert.equal(placed2F.ok, true);
  if (placed2F.ok && placed2F.preview) {
    const [ax, ay, az] = placed2F.preview.anchorMeters;
    assert.equal(ay, 2.25, '2F indoor sofa must rest on y=2.25');
    assert.ok(ax >= -1.5 && ax <= 1.5, `2F indoor sofa X (${ax}) must stay inside room`);
    assert.ok(az >= -2.0 && az <= 2.0, `2F indoor sofa Z (${az}) must stay inside room`);
  }
});

test('existing structure motion edit toggles static pony <-> walk/trot <-> static with valid transitions and undo, and sceneContext validates recentDialogue', () => {
  // 1. Wire parsing of operation: 'motion'
  const editCtx = { objects: [{ ref: 'object-1', label: '小马' }], anchors: [{ ref: 'front-ground', label: '前方地面' }] };
  const motionPayload = JSON.stringify({
    action: 'edit',
    color: null,
    message: null,
    structure: null,
    edit: { operation: 'motion', objectRef: 'object-1', motion: 'walk' },
  });
  const parsedEdit = parseModelOutput(motionPayload, { editContext: editCtx });
  assert.deepEqual(parsedEdit, { kind: 'edit', edit: { operation: 'motion', objectRef: 'object-1', motion: 'walk' } });
  assert.equal(classifyPlannerPromptIntent('让小马动起来', true), 'edit-existing');

  // 2. recentDialogue validation on ModelSceneContext
  const withDialogue = readModelSceneContext({
    existingStructures: [],
    recentDialogue: [
      { role: 'player', text: '让小马动起来' },
      { role: 'assistant', text: '要新建一匹会走的小马吗？' },
    ],
  });
  assert.equal(withDialogue?.recentDialogue?.length, 2);
  assert.equal(readModelSceneContext({ existingStructures: [], recentDialogue: [{ role: 'system', text: 'bad' }] }), undefined);

  // 3. End-to-end static -> walk -> static -> undo transition
  const baseState: BrowserWorldState = {
    schemaVersion: 1,
    revision: 1,
    houses: [],
    lastHouseId: null,
    undo: [],
    structureState: {
      schemaVersion: 1,
      structures: [{
        id: 'structure-1',
        name: '小马',
        houseUndoDepth: 0,
        pose: { pivotCells: [0, 0, -20], yawQuarter: 0 },
        ops: [{ type: 'fillBox', aabb: { min: [-1, 0, -22], max: [2, 6, -18] }, materialId: 'wood' }],
      }],
    },
  };
  assert.equal(inspectStaticStructureLayer(baseState).ops.length, 1);

  const candWalk = prepareStructureEdit(baseState, {
    expectedRevision: 1,
    selection: { kind: 'exact', id: 'structure-1' },
    kind: 'motion',
    motion: 'walk',
  }, () => [0, 0, -20]);
  assert.equal(candWalk.ok, true);
  if (!candWalk.ok) return;
  const planWalk = storedStructures.planEdit!(baseState, candWalk);
  assert.equal(planWalk.ok, true);
  if (!planWalk.ok) return;
  assert.equal(planWalk.receipt.type, 'edit-structure-motion');
  assert.equal(validStoredStructureTransition(baseState, planWalk.nextState, planWalk.receipt), true);
  assert.equal(planWalk.nextState.structureState?.structures[0]?.motionIntent?.kind, 'ground-gait');
  assert.equal(inspectStaticStructureLayer(planWalk.nextState).ops.length, 0, 'moving pony must leave static chunk layer');

  const candStop = prepareStructureEdit(planWalk.nextState, {
    expectedRevision: 2,
    selection: { kind: 'exact', id: 'structure-1' },
    kind: 'motion',
    motion: 'static',
  }, () => [0, 0, -20]);
  assert.equal(candStop.ok, true);
  if (!candStop.ok) return;
  const planStop = storedStructures.planEdit!(planWalk.nextState, candStop);
  assert.equal(planStop.ok, true);
  if (!planStop.ok) return;
  assert.equal(validStoredStructureTransition(planWalk.nextState, planStop.nextState, planStop.receipt), true);
  assert.equal(planStop.nextState.structureState?.structures[0]?.motionIntent, undefined);
  assert.equal(inspectStaticStructureLayer(planStop.nextState).ops.length, 1, 'stopped pony must return to static chunk layer');

  const undone = storedStructures.planUndo(planStop.nextState);
  assert.ok(undone?.ok);
  if (undone?.ok) {
    assert.equal(undone.nextState.structureState?.structures[0]?.motionIntent?.kind, 'ground-gait');
  }
});

test('flying aircraft climbs to clear airspace above tall landmarks instead of failing when low sky is occupied', async () => {
  const aircraftPlan: LggPlan = {
    planId: 'aircraft-climb-test',
    title: '飞机',
    mobility: 'flying',
    bounds: { min: [-6, 0, -5], max: [6, 3, 5] },
    modules: [{ moduleId: 'fuselage', bounds: { min: [-6, 0, -5], max: [6, 3, 5] }, dependsOn: [] }],
  };
  const aircraftModules: LggModule[] = [
    { moduleId: 'fuselage', revision: 1, description: { kind: 'grid-box-v1', materialId: 'steel' } },
  ];
  // Huge 10m-tall landmark (like 天安门) occupying the entire foreground low sky
  const giantLandmark = { min: [-24, 0, -32] as [number, number, number], max: [24, 10, -2] as [number, number, number] };
  const placed = await compileModelStructure(
    1,
    { kind: 'structure', plan: aircraftPlan, modules: aircraftModules },
    { x: 0, z: -6.5 },
    {
      compiler: { compile: compileGridLgg },
      allowedMaterials: allowedOpenCreationMaterials,
      yawQuarter: 0,
      lookForwardXZ: [0, -1],
      playerOriginMeters: [0, 0.49, 6.5],
      playerBoundsMeters: { min: [-0.23, 0, 6.27], max: [0.23, 0.98, 6.73] },
      obstaclesMeters: [giantLandmark],
      worldBoundsMeters: { min: [-61, -4, -61], max: [61, 48, 61] },
      sampleGroundHeight: () => 0,
    },
  );
  assert.equal(placed.ok, true, 'aircraft must climb above tall landmarks instead of rejecting');
  if (placed.ok && placed.preview) {
    assert.ok(placed.preview.anchorMeters[1] > 10, `aircraft Y (${placed.preview.anchorMeters[1]}) must clear 10m landmark roof`);
  }
});
