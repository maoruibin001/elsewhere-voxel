import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import { describeStableSurfaceBindings } from '../../src/capture/raw-episode.ts';
import { createNativeConstructionCapture, type NativeConstructionRenderer } from './construction-native-capture.ts';
import { createConstructionPresentationReplay } from './construction-presentation-replay.ts';
import { decodeConstructionPresentationTrace, type ConstructionPresentationRun, type ConstructionPresentationTrace } from './construction-presentation-trace.ts';
import { compareConstructionRenderEvidence, type ConstructionRenderEvidence } from './construction-render-evidence.ts';
import { createWorldRenderTimeline } from './replay-world-timeline.ts';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const worldSha256 = sha('synthetic world');
const candidateId = 'a'.repeat(40);
const sdkSha256 = 'b'.repeat(64);
const original: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], undo: [], lastHouseId: null };
const after: BrowserWorldState = { ...original, revision: 1, structureState: { schemaVersion: 1, structures: [{
  id: 'structure-1', houseUndoDepth: 0, ops: [{ type: 'fillBox', materialId: 'stone', aabb: { min: [4, 0, 0], max: [6, 4, 2] } }],
}] } };
const commit = { kind: 'commit', requestId: 'placed', sequence: 0, baseRevision: 0, worldRevision: 1, admittedTick: 16,
  payload: { origin: 'fixture', receipt: { revision: 1, type: 'build-structure', structureId: 'structure-1' }, state: after } } as const;
const world: StoredWorldEpisode = { kind: 'world-edit-episode', schemaVersion: 1,
  metadata: { candidateId, firstTick: 9, endTick: 22, tickRateHz: 60, seed: 0, projection: 'authoritative-world', initialRevision: 0 },
  transactions: [commit], hashes: [], initialState: { world: original, checkpoints: [] },
  playerInput: { schemaVersion: 1, discardedLookEvents: 0, discardedTicks: 0, samples: [] },
};
const bounds = { min: [0, 0, 0], max: [2, 4, 2] } as const;
const placed: ConstructionPresentationRun = {
  requestId: 'placed', planId: 'plan-one', bounds, anchorMeters: [1, 0, 0], modules: [{ moduleId: 'wall', bounds }],
  startTick: 10, endTick: 16, geometry: { availableTick: 11, modules: [{ moduleId: 'wall', occupiedLocalCells: [bounds] }] },
  rows: ['preview', 'preview', 'building', 'building', 'completed', 'completed'].map((phase, offset) => ({
    simTick: 10 + offset, phase: phase as 'preview' | 'building' | 'completed', skipped: false, progress: [[0, 0, 0, .5, 1, 1][offset]],
  })),
  outcome: { kind: 'committed', worldRevision: 1, admittedTick: 16 },
};
const cancelled: ConstructionPresentationRun = { ...placed, requestId: 'cancelled', planId: 'plan-two', startTick: 17, endTick: 21,
  geometry: { availableTick: 19, modules: [{ moduleId: 'wall', occupiedLocalCells: [bounds] }] },
  rows: placed.rows.slice(0, 4).map((row, offset) => ({ ...row, simTick: 17 + offset })), outcome: { kind: 'cancelled', reason: 'player' },
};
const trace: ConstructionPresentationTrace = { schemaVersion: 1, kind: 'construction-presentation-trace', candidateId, sourceWorldSha256: worldSha256,
  initialTick: 8, endTick: 22, tickRateHz: 60, presentations: [placed, cancelled] };
const decode = (value: unknown = trace, source = world) => decodeConstructionPresentationTrace(Buffer.from(JSON.stringify(value)), { world: source, worldSha256 });

test('construction trace binds source bytes and absolute slots, and checks the compiled result against its only durable commit', () => {
  assert.deepEqual(decode().presentations.map(run => run.outcome.kind), ['committed', 'cancelled']);
  assert.throws(() => decode({ ...trace, sourceWorldSha256: sha('other file') }), /same world log/);
  assert.throws(() => decode({ ...trace, initialTick: 9 }), /absolute clock/);
  assert.throws(() => decode({ ...trace, presentations: [{ ...placed, anchorMeters: [2, 0, 0] }] }), /match the committed structure/);
  assert.throws(() => decode({ ...trace, presentations: [{ ...placed, rows: placed.rows.slice(1) }] }), /every active/);
  assert.throws(() => decode({ ...trace, presentations: [{ ...cancelled, startTick: 16 }] }), /every active/);
  assert.throws(() => decode({ ...trace, presentations: [{ ...placed, geometry: { ...placed.geometry, availableTick: 14 } }] }), /progress/);
  assert.throws(() => decode({ ...trace, presentations: [placed, { ...cancelled, requestId: 'placed' }] }), /repeated construction/);
  assert.throws(() => decode(trace, { ...world, transactions: [...world.transactions, { ...commit, requestId: 'cancelled', admittedTick: 21 }] }),
    /cancelled or failed construction/i);
  const failed = { ...cancelled, outcome: { kind: 'failed', reason: 'offline' } };
  assert.equal(decode({ ...trace, presentations: [placed, failed] }).presentations[1].outcome.kind, 'failed');
  const skipped = { ...placed, rows: placed.rows.map((row, index) => index < 2 ? row :
    { ...row, phase: 'completed', skipped: true, progress: [1] }) };
  assert.equal(decode({ ...trace, presentations: [skipped] }).presentations[0].rows[2].skipped, true);
});

test('offline construction reuses the lease, applies boxes once and removes temporary visuals after commit or cancellation', () => {
  const observed: string[] = [];
  const replay = createConstructionPresentationReplay(decode(), { open(view) {
    observed.push(`open:${view.planId}`);
    return {
      setModuleBoxes(id, boxes) { observed.push(`${id}:${boxes.length}`); },
      sync() { observed.push(`${view.tick}/${view.phase}/${view.modules[0].progress}`); return true; },
      close() { observed.push(`close:${view.planId}`); },
    };
  } });
  for (const tick of [8, 10, 12, 14, 16, 18, 20, 22]) replay.renderAt(tick);
  replay.close();
  assert.deepEqual(observed, ['open:plan-one', '10/preview/0', 'wall:1', '12/building/0', '14/completed/1', 'close:plan-one',
    'open:plan-two', '18/preview/0', 'wall:1', '20/building/0.5', 'close:plan-two']);
  assert.throws(() => replay.renderAt(22), /Invalid construction replay advance/);
});

test('construction replay unwinds the visual lease on an error and refuses to continue the clip', () => {
  let closed = 0;
  const replay = createConstructionPresentationReplay(decode(), { open() { return {
    setModuleBoxes() { throw new Error('GPU box upload failed'); }, sync() { return true; }, close() { closed++; },
  }; } });
  assert.equal(replay.renderAt(10)?.phase, 'preview');
  assert.throws(() => replay.renderAt(12), /GPU box upload failed/);
  assert.equal(closed, 1);
  assert.throws(() => replay.renderAt(14), /Invalid construction replay advance/);
  replay.close();
  assert.equal(closed, 1);
});

test('native construction keeps stable original box identities and disappears before authoritative apply', async () => {
  let nextEntity = 101;
  let visible = 0;
  let disposed = false;
  let reportedBox = 0;
  const renderer: NativeConstructionRenderer = {
    open(view) {
      let boxesReady = false;
      let closed = false;
      const visualEntity = nextEntity++;
      return {
        setModuleBoxes() { boxesReady = true; },
        sync() { visible = boxesReady && view.modules[0].progress > 0 ? 1 : 0; return true; },
        bindings() { return !closed && visible ? [{ visualEntity, moduleId: 'wall', boxIndex: reportedBox }] : []; },
        close() { closed = true; visible = 0; },
      };
    },
    dispose() { disposed = true; },
  };
  const native = await createNativeConstructionCapture(decode(), renderer, describeStableSurfaceBindings);
  const again = await createNativeConstructionCapture(decode(), renderer, describeStableSurfaceBindings);
  assert.deepEqual(native.idMap, again.idMap);
  const [placedPart, cancelledPart] = ['placed', 'cancelled'].map(request =>
    `prairie/construction/request-${sha(JSON.stringify(request))}/module-${sha(JSON.stringify('wall'))}/box-0`);
  assert.deepEqual(Object.values(native.idMap.part).sort(), [placedPart, cancelledPart].sort());

  await native.warmHidden(async () => {
    assert.equal(visible, 0);
    assert.deepEqual(native.readBindings(), []);
  });
  native.renderAt(12);
  assert.deepEqual(native.readBindings(), []);
  native.renderAt(14);
  const [active] = native.readBindings();
  assert.equal(active.entityKey, 102);
  assert.equal(native.idMap.part[active.ids.part], placedPart);
  assert.throws(() => native.readBindings([active]), /duplicate active surface/);
  reportedBox = 1;
  assert.throws(() => native.readBindings(), /unknown or duplicate/);
  reportedBox = 0;

  const timeline = createWorldRenderTimeline(world, { stepTo() {}, async apply(_before, committed, event) {
    native.beforeWorldAdmission(event.admittedTick);
    assert.equal(visible, 0);
    assert.deepEqual(native.readBindings(), []);
    assert.equal(committed.revision, 1);
  } });
  assert.equal(await timeline.stepTo(16), 1);
  assert.equal(native.renderAt(16), undefined);
  native.renderAt(20);
  const [later] = native.readBindings();
  assert.equal(native.idMap.part[later.ids.part], cancelledPart);
  native.renderAt(22);
  assert.deepEqual(native.readBindings(), []);
  native.close();
  again.close();
  assert.equal(disposed, true);
});

function evidence(): ConstructionRenderEvidence[] {
  return (['online', 'offline-first', 'offline-second'] as const).map((role, sequence) => ({
    schemaVersion: 1, kind: 'construction-render-evidence', role, channelProfile: 'clean-world-and-construction-composite',
    platformClass: 'synthetic fixture', candidateId, episodeId: 'fixed-synthetic', sdkSha256, worldSha256,
    constructionTraceSha256: sha('trace'), width: 1280, height: 720, fps: 30, firstSampleTick: 8,
    frames: Array.from({ length: 8 }, (_, frameId) => {
      const simTick = 8 + frameId * 2;
      const worldRevision = Number(simTick >= 16);
      const run = trace.presentations.find(value => simTick >= value.startTick && simTick < value.endTick);
      const phase = run?.rows[simTick - run.startTick]?.phase;
      const renderer = { frameId: 1 + frameId + sequence * 20, deviceGeneration: 0, graphGeneration: 2 };
      const channelSha256 = { rgb: sha('world RGB ' + worldRevision), depth: sha('depth'), normal: sha('normal'), instanceId: sha('instance'),
        partId: sha('part'), semanticId: sha('semantic'), motionVector: sha('motion'), camera: sha('camera pose') };
      const readback = (readbackIdentity: number) => ({ ...renderer, readbackIdentity });
      return { candidateId, episodeId: 'fixed-synthetic', frameId, simTick, worldRevision, width: 1280, height: 720, renderer,
        channelSha256, cameraReceipt: renderer, constructionRgbSha256: phase ? sha('overlay ' + phase) : channelSha256.rgb,
        presentation: run && phase ? { requestId: run.requestId, phase } : null,
        readbacks: { cleanRgb: readback(1), constructionRgb: readback(2), depth: readback(3), temporal: readback(4), visible: readback(5) } };
    }),
  }));
}

test('online plus two replay records compare clean eight channels and separate construction RGB on same receipts', () => {
  const expected = { trace: decode(), world, traceSha256: sha('trace'), sdkSha256 };
  const original = evidence();
  const result = compareConstructionRenderEvidence(original, expected);
  assert.equal(result.comparedFrameChannels, 128);
  assert.equal(result.comparedConstructionComposites, 16);
  assert.deepEqual(result.sampledPhases, { preview: 2, building: 2, completed: 1, clear: 3 });
  assert.deepEqual(result.rollback, [{ requestId: 'cancelled', beforeTick: 16, afterTick: 22, status: 'matched' }]);
  const mutate = (modify: (frame: ConstructionRenderEvidence['frames'][number]) => ConstructionRenderEvidence['frames'][number]) =>
    original.map((run, index) => index === 2 ? { ...run, frames: run.frames.map((frame, at) => at === 1 ? modify(frame) : frame) } : run);
  assert.throws(() => compareConstructionRenderEvidence(mutate(frame => ({ ...frame, constructionRgbSha256: sha('different') })), expected),
    /composite digest mismatch/);
  assert.throws(() => compareConstructionRenderEvidence(mutate(frame => ({ ...frame, channelSha256: { ...frame.channelSha256, normal: sha('different') } })), expected),
    /normal digest mismatch/);
  assert.throws(() => compareConstructionRenderEvidence(mutate(frame => ({ ...frame, readbacks: { ...frame.readbacks, cleanRgb: frame.readbacks.constructionRgb } })), expected),
    /readback differs/);
  assert.throws(() => compareConstructionRenderEvidence(mutate(frame => ({ ...frame, simTick: frame.simTick + 1 })), expected), /Invalid construction render frame/);
  assert.throws(() => compareConstructionRenderEvidence(original.map(run => ({ ...run, frames: run.frames.map((frame, index) => index === 7 ? {
    ...frame, channelSha256: { ...frame.channelSha256, rgb: sha('bad rollback') }, constructionRgbSha256: sha('bad rollback'),
  } : frame) })), expected), /rollback changed the reference RGB/);
});

test('construction trace v2 preserves pre-rebind anchor/width/roster and transitions atomically under one requestId', () => {
  const earlyBounds = { min: [0, 0, 0], max: [4, 4, 4] } as const;
  const authBounds = { min: [0, 0, 0], max: [12, 8, 8] } as const;
  const authModA = { min: [0, 0, 0], max: [6, 8, 8] } as const;
  const authModB = { min: [6, 0, 0], max: [12, 8, 8] } as const;
  const worldV2After: BrowserWorldState = {
    ...original,
    revision: 1,
    structureState: {
      schemaVersion: 1,
      structures: [{
        id: 'structure-2',
        houseUndoDepth: 0,
        ops: [
          { type: 'fillBox', materialId: 'stone', aabb: { min: [16, 0, 32], max: [22, 8, 40] } },
          { type: 'fillBox', materialId: 'wood', aabb: { min: [22, 0, 32], max: [28, 8, 40] } },
        ],
      }],
    },
  };
  const worldV2: StoredWorldEpisode = {
    ...world,
    metadata: { ...world.metadata, firstTick: 1, endTick: 10 },
    transactions: [{
      kind: 'commit', requestId: 'rebind-turn', sequence: 0, baseRevision: 0, worldRevision: 1, admittedTick: 6,
      payload: { origin: 'fixture', receipt: { revision: 1, type: 'build-structure', structureId: 'structure-2' }, state: worldV2After },
    }],
  };
  const reboundRun: ConstructionPresentationRun = {
    requestId: 'rebind-turn',
    planId: 'inn-repaired',
    anchorMeters: [4, 0, 8],
    bounds: authBounds,
    modules: [
      { moduleId: 'stair-tread-2', bounds: authModB },
      { moduleId: 'stair-tread-1', bounds: authModA },
    ],
    startTick: 1,
    endTick: 6,
    segments: [
      {
        segmentIndex: 0,
        kind: 'early-coarse',
        planId: 'inn-coarse',
        anchorMeters: [0, 0, 8],
        bounds: earlyBounds,
        modules: [{ moduleId: 'stair-step-1', bounds: earlyBounds }],
        startTick: 1,
        endTick: 2,
      },
      {
        segmentIndex: 1,
        kind: 'authoritative',
        planId: 'inn-repaired',
        anchorMeters: [4, 0, 8],
        bounds: authBounds,
        modules: [
          { moduleId: 'stair-tread-2', bounds: authModB },
          { moduleId: 'stair-tread-1', bounds: authModA },
        ],
        startTick: 2,
        endTick: 6,
      },
    ],
    geometry: {
      availableTick: 3,
      modules: [
        { moduleId: 'stair-tread-2', occupiedLocalCells: [authModB] },
        { moduleId: 'stair-tread-1', occupiedLocalCells: [authModA] },
      ],
    },
    rows: [
      { simTick: 1, segmentIndex: 0, phase: 'preview', skipped: true, progress: [0] },
      { simTick: 2, segmentIndex: 1, phase: 'preview', skipped: true, progress: [0, 0] },
      { simTick: 3, segmentIndex: 1, phase: 'building', skipped: true, progress: [0.5, 0] },
      { simTick: 4, segmentIndex: 1, phase: 'building', skipped: true, progress: [1, 0.5] },
      { simTick: 5, segmentIndex: 1, phase: 'completed', skipped: true, progress: [1, 1] },
    ],
    outcome: { kind: 'committed', worldRevision: 1, admittedTick: 6 },
  };
  const preRebindCancelled: ConstructionPresentationRun = {
    requestId: 'cancelled-pre-rebind',
    planId: 'early-cancel',
    anchorMeters: [0, 0, 8],
    bounds: earlyBounds,
    modules: [{ moduleId: 'rough-mass', bounds: earlyBounds }],
    startTick: 7,
    endTick: 9,
    segments: [{
      segmentIndex: 0,
      kind: 'early-coarse',
      planId: 'early-cancel',
      anchorMeters: [0, 0, 8],
      bounds: earlyBounds,
      modules: [{ moduleId: 'rough-mass', bounds: earlyBounds }],
      startTick: 7,
      endTick: 9,
    }],
    rows: [
      { simTick: 7, segmentIndex: 0, phase: 'preview', skipped: false, progress: [0] },
      { simTick: 8, segmentIndex: 0, phase: 'preview', skipped: false, progress: [0] },
    ],
    outcome: { kind: 'cancelled', reason: 'player-cancelled-before-rebind' },
  };
  const traceV2: ConstructionPresentationTrace = {
    schemaVersion: 2,
    kind: 'construction-presentation-trace',
    candidateId,
    sourceWorldSha256: worldSha256,
    initialTick: 0,
    endTick: 10,
    tickRateHz: 60,
    presentations: [reboundRun, preRebindCancelled],
  };

  const decoded = decode(traceV2, worldV2);
  assert.equal(decoded.schemaVersion, 2);
  assert.equal(decoded.presentations.length, 2);

  // Offline replay MUST present tick 1 with [0,0,8] width 4, and tick 2+ with [4,0,8] width 12 + new module roster.
  const snapshots: Array<{ tick: number; anchor: readonly number[]; width: number; modules: string[] }> = [];
  const events: string[] = [];
  const replay = createConstructionPresentationReplay(decoded, {
    open(view, anchorMeters) {
      events.push(`open:${view.planId}@${anchorMeters.join(',')}:w${view.bounds.max[0] - view.bounds.min[0]}`);
      return {
        setModuleBoxes(id, boxes) { events.push(`boxes:${id}:${boxes.length}`); },
        sync() {
          snapshots.push({
            tick: view.tick,
            anchor: [...anchorMeters],
            width: view.bounds.max[0] - view.bounds.min[0],
            modules: view.modules.map(m => m.moduleId),
          });
          return true;
        },
        close() { events.push(`close:${view.planId}`); },
      };
    },
  });

  for (let t = 0; t <= 10; t++) replay.renderAt(t);
  replay.close();

  assert.deepEqual(snapshots[0], { tick: 1, anchor: [0, 0, 8], width: 4, modules: ['stair-step-1'] });
  assert.deepEqual(snapshots[1], { tick: 2, anchor: [4, 0, 8], width: 12, modules: ['stair-tread-2', 'stair-tread-1'] });
  assert.deepEqual(snapshots[5], { tick: 7, anchor: [0, 0, 8], width: 4, modules: ['rough-mass'] });
  assert.deepEqual(snapshots[6], { tick: 8, anchor: [0, 0, 8], width: 4, modules: ['rough-mass'] });
  assert.deepEqual(events, [
    'open:inn-coarse@0,0,8:w4',
    'close:inn-coarse',
    'open:inn-repaired@4,0,8:w12',
    'boxes:stair-tread-2:1',
    'boxes:stair-tread-1:1',
    'close:inn-repaired',
    'open:early-cancel@0,0,8:w4',
    'close:early-cancel',
  ]);

  // Negative validations on malformed v2 traces
  assert.throws(() => decode({ ...trace, presentations: [{ ...placed, segments: reboundRun.segments }] }, world), /v1 must not include/);
  assert.throws(() => decode({
    ...traceV2,
    presentations: [{
      ...reboundRun,
      segments: [
        { ...reboundRun.segments![0]!, endTick: 3 },
        { ...reboundRun.segments![1]!, startTick: 2 },
      ],
    }],
  }, worldV2), /non-contiguous/);
  assert.throws(() => decode({
    ...traceV2,
    presentations: [{
      ...reboundRun,
      geometry: { ...reboundRun.geometry!, availableTick: 1 },
    }],
  }, worldV2), /geometry availability/);
  assert.throws(() => decode({
    ...traceV2,
    presentations: [{
      ...reboundRun,
      rows: [
        { simTick: 1, segmentIndex: 0, phase: 'preview', skipped: true, progress: [0] },
        { simTick: 2, segmentIndex: 1, phase: 'preview', skipped: false, progress: [0, 0] },
        ...reboundRun.rows.slice(2),
      ],
    }],
  }, worldV2), /Invalid construction presentation tick, phase or module roster/);
});
