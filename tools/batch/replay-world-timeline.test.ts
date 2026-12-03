import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import type { BrowserWorldState, StoredStructure } from '../../src/contracts/services/world.ts';
import { storedFireWeather } from '../../src/kernel/index.ts';
import { hasReplayStructureLayer, verifyReplaySingleLevel, type ReplayLevelBase } from './replay-level-base.ts';
import { checkInitialStructurePreparations, checkStructurePreparationGap, noteStructurePreparation,
  structureReplayTransitions } from './replay-structure-preparation.ts';
import { mergeReplaySurfaceMaps, structureReplayStates, verifyReplaySurfaceMap } from './replay-structure-surfaces.ts';
import { assertSupportedFieldReplay, createWorldRenderTimeline } from './replay-world-timeline.ts';

const state = (revision: number): BrowserWorldState => ({ schemaVersion: 1, revision, houses: [], lastHouseId: null, undo: [] });
const input: StoredWorldEpisode = {
  kind: 'world-edit-episode', schemaVersion: 1,
  metadata: { candidateId: 'synthetic', projection: 'authoritative-world', initialRevision: 2, firstTick: 19, endTick: 30, seed: 0, tickRateHz: 60 },
  initialState: { world: state(2), checkpoints: [] },
  playerInput: { schemaVersion: 1, discardedLookEvents: 0, discardedTicks: 0, samples: [] }, hashes: [],
  transactions: [
    { kind: 'commit', sequence: 0, admittedTick: 23, requestId: 'floor', baseRevision: 2, worldRevision: 3,
      payload: { state: state(3), origin: 'fixture', receipt: { revision: 3 } } },
    { kind: 'checkpoint', sequence: 1, admittedTick: 23, requestId: 'named', baseRevision: 3, worldRevision: 3,
      payload: { checkpoint: { name: 'floor', revision: 3 } } },
    { kind: 'commit', sequence: 2, admittedTick: 28, requestId: 'paint', baseRevision: 3, worldRevision: 4,
      payload: { state: state(4), origin: 'fixture', receipt: { revision: 4 } } },
  ],
};

test('offline media preflight rejects water in the rendered timeline and accepts unused wet checkpoints', () => {
  const wet = (revision: number): BrowserWorldState => ({ ...state(revision), waterState: {
    schemaVersion: 1, region: { regionId: 'fixture', seed: 0, originCellX: 0, originCellZ: 0,
      width: 2, height: 2, metersPerCell: 1, metersPerHeightUnit: 1 },
    terrain: [], sources: [{ id: 'spring', cellX: 0, cellZ: 0, targetDepthUnits: 2, maxUnitsPerTick: 1 }], edits: [],
  } });
  const checkpoint = { name: 'water', state: wet(2) };
  const dryEpisode = { ...input, initialState: { ...input.initialState, checkpoints: [checkpoint] } };
  assert.doesNotThrow(() => assertSupportedFieldReplay(input));
  assert.doesNotThrow(() => assertSupportedFieldReplay(dryEpisode));
  assert.throws(() => assertSupportedFieldReplay({ ...input, initialState: { ...input.initialState, world: wet(2) } }),
    /water in the initial world/);

  const introduced = {
    kind: 'commit', sequence: 0, admittedTick: 23, requestId: 'restore', baseRevision: 2, worldRevision: 3,
    payload: { state: wet(3), origin: 'fixture', receipt: { type: 'restore-checkpoint', revision: 3 } },
  } as const;
  const cleared = {
    kind: 'commit', sequence: 1, admittedTick: 23, requestId: 'undo', baseRevision: 3, worldRevision: 4,
    payload: { state: state(4), origin: 'fixture', receipt: { type: 'undo-checkpoint-restore', revision: 4 } },
  } as const;
  assert.throws(() => assertSupportedFieldReplay({ ...dryEpisode, transactions: [introduced, cleared] }),
    /water in world revision 3 at tick 23/);
});

test('offline preflight rejects authored rain initially or in an applied commit but accepts an unused rainy checkpoint', () => {
  const edit = storedFireWeather.planEdit(state(2), { expectedRevision: 2, weather: { rainRate: .5 } });
  assert.ok(edit.ok);
  const rainy = edit.nextState;
  const untouched = { ...input, initialState: { world: state(2), checkpoints: [{ name: 'rainy', state: rainy }] } };
  assert.doesNotThrow(() => assertSupportedFieldReplay(untouched));
  assert.throws(() => assertSupportedFieldReplay({ ...input, initialState: { world: rainy, checkpoints: [] } }),
    /fire and weather in the initial world without the F field replay companion/);
  const introduced = { ...input.transactions[0]!, payload: { state: rainy, origin: 'fixture', receipt: edit.receipt } };
  const cleared = { ...input.transactions[2]!, admittedTick: 23, sequence: 1 };
  assert.throws(() => assertSupportedFieldReplay({ ...untouched, transactions: [introduced, cleared] }),
    /fire and weather in world revision 3 at tick 23 without the F field replay companion/);
});

test('offline world schedules publications before their input tick and holds checkpoint state across further edits', async () => {
  const trace: string[] = [];
  let sceneRevision = 2;
  let nextTick = 19;
  const timeline = createWorldRenderTimeline(input, {
    stepTo(tick) { while (nextTick <= tick) trace.push(`input ${nextTick++}/${sceneRevision}`); },
    async apply(before, after) {
      await Promise.resolve();
      assert.equal(before.revision, sceneRevision);
      trace.push(`scene ${nextTick}/${after.revision}`);
      sceneRevision = after.revision;
    },
  });
  assert.equal(await timeline.stepTo(20), 2);
  assert.equal(await timeline.stepTo(24), 3);
  assert.equal(await timeline.stepTo(30), 4);
  assert.deepEqual(trace, ['input 19/2', 'input 20/2', 'input 21/2', 'input 22/2', 'scene 23/3', 'input 23/3',
    'input 24/3', 'input 25/3', 'input 26/3', 'input 27/3', 'scene 28/4', 'input 28/4', 'input 29/4', 'input 30/4']);
  assert.deepEqual(timeline.current, { world: state(4), checkpoints: [{ name: 'floor', state: state(3) }] });
  await assert.rejects(timeline.stepTo(31), /Cannot advance/);
});

test('offline world stops at the first failed scene publication and cannot resume past it', async () => {
  const stepped: number[] = [];
  const timeline = createWorldRenderTimeline(input, { stepTo(tick) { stepped.push(tick); }, async apply() { throw new Error('GPU busy'); } });
  await assert.rejects(timeline.stepTo(24), /Scene apply failed for floor at admitted tick 23/);
  assert.deepEqual(stepped, [22]);
  assert.equal(timeline.current.world.revision, 2);
  await assert.rejects(timeline.stepTo(23), /Cannot advance/);
});

const withStructure = (revision: number, minX: number): BrowserWorldState => {
  const structure: StoredStructure = { id: `structure-${revision}`, houseUndoDepth: 0,
    ops: [{ type: 'fillBox', materialId: 'stone', aabb: { min: [minX, 0, 0], max: [minX + 2, 1, 2] } }] };
  return { ...state(revision), structureState: { schemaVersion: 1, structures: [structure] } };
};

test('structure replay settles an initial snapshot, immediate replacement and clear in recorded order before input', async () => {
  const initial = withStructure(2, 1);
  const replacement = withStructure(3, 40);
  const cleared = state(4);
  const structured: StoredWorldEpisode = { ...input, initialState: { world: initial, checkpoints: [] }, transactions: [
    { kind: 'commit', sequence: 0, admittedTick: 23, requestId: 'replace', baseRevision: 2, worldRevision: 3,
      payload: { state: replacement, origin: 'fixture', receipt: { revision: 3 } } },
    { kind: 'checkpoint', sequence: 1, admittedTick: 23, requestId: 'between', baseRevision: 3, worldRevision: 3,
      payload: { checkpoint: { name: 'replacement', revision: 3 } } },
    { kind: 'commit', sequence: 2, admittedTick: 23, requestId: 'clear', baseRevision: 3, worldRevision: 4,
      payload: { state: cleared, origin: 'fixture', receipt: { revision: 4 } } },
  ] };
  assert.deepEqual(structureReplayStates(input), []);
  assert.deepEqual(structureReplayStates(structured), [initial, replacement]);
  assert.deepEqual([...structureReplayTransitions(structured).values()], [
    { requestId: 'replace', admittedTick: 23, transitionRevision: 3 },
    { requestId: 'clear', admittedTick: 23, transitionRevision: 4 },
  ]);
  const observed: string[] = [];
  let scene = initial;
  const timeline = createWorldRenderTimeline(structured, {
    stepTo(tick) { observed.push(`input ${tick}/${scene.revision}`); },
    async apply(before, after, commit) {
      assert.equal(before, scene);
      await Promise.resolve();
      observed.push(`${commit.requestId} ${commit.admittedTick}/${after.structureState?.structures[0].id ?? 'empty'}`);
      scene = after;
    },
  });
  assert.equal(await timeline.stepTo(22), 2);
  assert.equal(await timeline.stepTo(24), 4);
  assert.deepEqual(observed, ['input 22/2', 'replace 23/structure-3', 'clear 23/empty', 'input 23/4', 'input 24/4']);
  assert.deepEqual(timeline.current, { world: cleared, checkpoints: [{ name: 'replacement', state: replacement }] });
});

test('episode surface union keeps removed and replacement chunks mapped but rejects unknown identities and collisions', () => {
  const empty = { instance: {}, part: {}, semantic: {} };
  const first = { instance: { 1: 'prairie/structure-chunk/0,0,0' }, part: { 2: 'first/surface' }, semantic: { 3: 'structure/voxel' } };
  const second = { instance: { 4: 'prairie/structure-chunk/1,0,0' }, part: { 5: 'second/surface' }, semantic: { 3: 'structure/voxel' } };
  const union = mergeReplaySurfaceMaps([empty, first, second]);
  assert.deepEqual(union.instance, { ...first.instance, ...second.instance });
  assert.deepEqual(union.part, { ...first.part, ...second.part });
  verifyReplaySurfaceMap(union, empty, true);
  verifyReplaySurfaceMap(union, first, true);
  verifyReplaySurfaceMap(union, second, true);
  verifyReplaySurfaceMap(first, first, false);
  assert.throws(() => verifyReplaySurfaceMap(first, empty, false), /instance ID map/);
  assert.throws(() => verifyReplaySurfaceMap(first, second, true), /instance ID map/);
  assert.throws(() => mergeReplaySurfaceMaps([first, { ...second, instance: { 1: 'other' } }]), /Conflicting replay instance/);
  assert.throws(() => mergeReplaySurfaceMaps([first, { ...second, instance: { 9: first.instance[1] } }]), /Conflicting replay instance/);
  assert.throws(() => mergeReplaySurfaceMaps([{ ...first, instance: { 0: 'background' } }]), /Invalid replay instance/);
});

test('structure preparation only accounts for observed receipt gaps in the matching transactions', () => {
  const receipt = (frameId: number) => ({ frameId, graphGeneration: 2, deviceGeneration: 0 });
  const initial = { requestId: null, admittedTick: 18, transitionRevision: 2 };
  const replace = { requestId: 'replace', admittedTick: 23, transitionRevision: 3 };
  const clear = { requestId: 'clear', admittedTick: 23, transitionRevision: 4 };
  const transitions = new Map([[3, replace], [4, clear]]);
  const bootProof = noteStructurePreparation({ ...receipt(3), transitionRevision: 2 }, initial);
  checkInitialStructurePreparations([bootProof], receipt(7), 18, 2);
  assert.throws(() => checkInitialStructurePreparations([bootProof], receipt(3), 18, 2), /Invalid initial/);
  assert.throws(() => noteStructurePreparation({ ...receipt(3), transitionRevision: 4 }, replace), /matching active/);

  const first = noteStructurePreparation({ ...receipt(9), transitionRevision: 3 }, replace);
  const second = noteStructurePreparation({ ...receipt(10), transitionRevision: 4 }, clear);
  checkStructurePreparationGap(receipt(8), 22, receipt(11), 24, [first, second], transitions);
  assert.throws(() => checkStructurePreparationGap(receipt(8), 22, receipt(12), 24, [first, second], transitions), /intervening renderer/);
  assert.throws(() => checkStructurePreparationGap(receipt(8), 22, receipt(11), 24, [first, second]), /Unmatched/);
  assert.throws(() => checkStructurePreparationGap(receipt(8), 23, receipt(11), 24, [first, second], transitions), /Unmatched/);
  assert.throws(() => checkStructurePreparationGap(receipt(8), 22, receipt(11), 24,
    [{ ...second, frameId: 9 }, { ...first, frameId: 10 }], transitions), /out-of-order/);
  assert.throws(() => checkStructurePreparationGap(receipt(8), 22, receipt(11), 24,
    [{ ...first, deviceGeneration: 1 }, second], transitions), /Unmatched/);
});

test('a revision-zero level seeds stable surfaces and preparation, while later snapshots keep the same base', () => {
  const levelBase: ReplayLevelBase = { schemaVersion: 1, id: 'test-course', revision: 2,
    spawn: { origin: [1, .25, 6], yawQuarter: 1 },
    ops: [{ type: 'fillBox', materialId: 'stone', aabb: { min: [0, -1, 0], max: [3, 0, 3] } }],
  };
  const first = { ...state(0), levelBase };
  const next = { ...state(1), levelBase: { ...levelBase, spawn: { yawQuarter: 1 as const, origin: [1, .25, 6] as const } } };
  const leveled: StoredWorldEpisode = { ...input, metadata: { ...input.metadata, initialRevision: 0 },
    initialState: { world: first, checkpoints: [{ name: 'course', state: first }] }, transactions: [
      { kind: 'commit', sequence: 0, requestId: 'fixture-house', admittedTick: 23, baseRevision: 0, worldRevision: 1,
        payload: { state: next, origin: 'fixture', receipt: { revision: 1 } } },
    ],
  };
  assert.equal(verifyReplaySingleLevel(input), undefined);
  assert.equal(verifyReplaySingleLevel(leveled), levelBase);
  assert.equal(hasReplayStructureLayer(first), true);
  assert.deepEqual(structureReplayStates(leveled), [first]);
  assert.equal(structureReplayTransitions(leveled).size, 0);
  const revisionZero = noteStructurePreparation({ frameId: 1, deviceGeneration: 0, graphGeneration: 1, transitionRevision: 0 },
    { requestId: null, admittedTick: 18, transitionRevision: 0 });
  checkInitialStructurePreparations([revisionZero], { frameId: 4, deviceGeneration: 0, graphGeneration: 2 }, 18, 0);

  const movedLevel = { ...levelBase, spawn: { origin: [1, .25, 7] as const, yawQuarter: 1 as const } };
  const changed = { ...next, levelBase: movedLevel };
  const { transactions: [transaction] } = leveled;
  assert.throws(() => verifyReplaySingleLevel({ ...leveled, transactions: [{ ...transaction,
    payload: { state: changed, origin: 'fixture', receipt: { revision: 1 } },
  }] }), /one immutable level base/);
  assert.throws(() => verifyReplaySingleLevel({ ...leveled, initialState: { ...leveled.initialState,
    checkpoints: [{ name: 'other slot', state: state(0) }],
  } }), /one immutable level base/);
});
