import assert from 'node:assert/strict';
import test from 'node:test';
import type { HouseAppearance } from './src/contracts/services/content.ts';
import { initialWorldState, planWorldCommand, validateWorldState } from './world-state.mjs';

test('a recipe appearance is validated before any change to the world', () => {
  const initial = initialWorldState();
  const build = planWorldCommand(initial, { type: 'build' }, { anchor: { x: 8, z: 0 } });
  assert(build.ok);
  const before = build.nextState;
  const saved = structuredClone(before);
  const invalidAppearances = [null, [], {}, { floors: 0, doorColor: '#123456' }, { floors: 3, doorColor: '#123456' },
    { floors: '2', doorColor: '#123456' }, { floors: 2, doorColor: 123456 },
    { floors: 2, doorColor: '#123456\n' }, { floors: 2, doorColor: '#12x456' }];
  for (const invalid of invalidAppearances) {
    const result = planWorldCommand(before, { type: 'build', appearance: invalid as unknown as HouseAppearance },
      { anchor: { x: -8, z: 0 } });
    assert(!result.ok);
    assert.equal(result.reason, 'INVALID_APPEARANCE');
  }
  const command = { type: 'build', appearance: { floors: 2, doorColor: '#42Aa50' } } as const;
  const tooTall = planWorldCommand(before, command, { anchor: { x: -8, z: 0 }, houseGeometry: { maxFloors: 1 } });
  assert(!tooTall.ok);
  assert.equal(tooTall.reason, 'FLOOR_LIMIT');
  const occupied = planWorldCommand(before, command, { anchor: { x: 8, z: 0 } });
  assert(!occupied.ok);
  assert.equal(occupied.reason, 'OCCUPIED');
  const unsafe = planWorldCommand(before, command, { anchor: { x: -8, z: 0 }, player: { x: -8, z: 0 } });
  assert(!unsafe.ok);
  assert.equal(unsafe.reason, 'UNSAFE_PLAYER_POSITION');
  assert.deepEqual(before, saved);
});

test('placing a recipe creates one independent house and one undo entry', () => {
  const before = planWorldCommand(initialWorldState(), { type: 'build' }, { anchor: { x: 8, z: 0 } });
  assert(before.ok);
  assert.deepEqual(before.nextState.houses[0], { id: 'house-1', x: 8, z: 0, floors: 1, doorColor: '#995d39' });

  const appearance = { floors: 2 as const, doorColor: '#42Aa50', id: 'house-1', x: 8, z: 0 };
  const placed = planWorldCommand(before.nextState, { type: 'build', appearance }, { anchor: { x: -8, z: 0 } });
  assert(placed.ok);
  assert.equal(placed.nextState.revision, before.nextState.revision + 1);
  assert.equal(placed.nextState.undo.length, before.nextState.undo.length + 1);
  assert.equal(placed.receipt.houseId, 'house-2');
  assert.deepEqual(placed.nextState.houses, [
    before.nextState.houses[0], { id: 'house-2', x: -8, z: 0, floors: 2, doorColor: '#42aa50' },
  ]);
  assert(validateWorldState(placed.nextState).ok);

  const undo = planWorldCommand(placed.nextState, { type: 'undo' }, { player: { x: 0, z: 0 } });
  assert(undo.ok);
  assert.deepEqual(undo.nextState.houses, before.nextState.houses);
  assert.deepEqual(undo.nextState.undo, before.nextState.undo);
  assert.equal(undo.nextState.lastHouseId, before.nextState.lastHouseId);
  const replaced = planWorldCommand(undo.nextState, { type: 'build', appearance }, { anchor: { x: -8, z: 0 } });
  assert(replaced.ok);
  assert.notEqual(replaced.receipt.houseId, placed.receipt.houseId);
});
