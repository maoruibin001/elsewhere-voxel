import assert from 'node:assert/strict';
import test from 'node:test';
import { initialWorldState, planWorldCommand, validateWorldState } from './world-state.mjs';

function build(state, x, z) {
  const planned = planWorldCommand(state, { type: 'build' }, { anchor: { x, z } });
  assert.equal(planned.ok, true);
  return planned;
}

test('the same house keeps its identity and door color when adding and undoing a floor', () => {
  const first = build(initialWorldState(), 8, 0);
  const painted = planWorldCommand(first.nextState, { type: 'paint-door', color: '#75BAFE' });
  const taller = planWorldCommand(painted.nextState, { type: 'add-floor' });
  assert.deepEqual(first.nextState.houses[0], {
    ...taller.nextState.houses[0], floors: 1, doorColor: first.nextState.houses[0].doorColor,
  });
  assert.equal(taller.nextState.houses[0].doorColor, '#75bafe');
  assert.equal(taller.receipt.houseId, first.receipt.houseId);
  assert.equal(planWorldCommand(taller.nextState, { type: 'add-floor' }).reason, 'FLOOR_LIMIT');

  const unsupported = planWorldCommand(taller.nextState, { type: 'undo' }, { player: { x: 8, y: 3, z: 0 } });
  assert.equal(unsupported.reason, 'UNSAFE_PLAYER_POSITION');
  const undone = planWorldCommand(taller.nextState, { type: 'undo' }, { player: { x: 0, y: 0, z: 0 } });
  assert.deepEqual(undone.nextState.houses, painted.nextState.houses);
  assert.equal(undone.nextState.revision, 4);
  assert.equal(validateWorldState(undone.nextState).ok, true);
});

test('undo restores the previous target and never reuses a removed identity', () => {
  const first = build(initialWorldState(), 8, 0);
  const second = build(first.nextState, -8, 0);
  const painted = planWorldCommand(second.nextState,
    { type: 'paint-door', color: '#c0663b', houseId: first.receipt.houseId });
  const undoPaint = planWorldCommand(painted.nextState, { type: 'undo' });
  assert.equal(undoPaint.nextState.lastHouseId, second.receipt.houseId);
  const removeSecond = planWorldCommand(undoPaint.nextState, { type: 'undo' });
  assert.deepEqual(removeSecond.nextState.houses, first.nextState.houses);
  assert.equal(removeSecond.nextState.lastHouseId, first.receipt.houseId);
  const third = build(removeSecond.nextState, -8, 0);
  assert.notEqual(third.receipt.houseId, second.receipt.houseId);
  assert.equal(validateWorldState(third.nextState).ok, true);
});

test('invalid target, occupied footprint and damaged history fail without a new revision', () => {
  const { nextState } = build(initialWorldState(), 8, 0);
  assert.equal(planWorldCommand(nextState, { type: 'build' }, { anchor: { x: 9, z: 0 } }).reason, 'OCCUPIED');
  assert.equal(planWorldCommand(nextState, { type: 'add-floor', houseId: 'house-17' }).reason, 'HOUSE_NOT_FOUND');
  assert.equal(planWorldCommand(nextState, { type: 'paint-door', color: 'turquoise' }).reason, 'INVALID_COLOR');
  assert.equal(validateWorldState({ ...nextState, schemaVersion: 2 }).reason, 'UNSUPPORTED_SAVE_SCHEMA');
  assert.equal(validateWorldState({ ...nextState, undo: [{ ...nextState.undo[0], houseId: 'house-3' }] }).reason, 'CORRUPT_SAVE');
  const incomplete = new Array(1);
  assert.equal(validateWorldState({ ...nextState, houses: incomplete }).reason, 'CORRUPT_SAVE');
  assert.equal(nextState.revision, 1);
});
