import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlayerInputLog } from '../../src/contracts/services/player-input.ts';
import { assertReplayCameraBaseline, type ReplayCameraReader } from './replay-player-camera.ts';

const input: PlayerInputLog = { schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
  samples: [{ simTick: 19, buttons: 0, look: [], paused: false }] };
const player: ReplayCameraReader = { mode: () => 'player', readOverview: () => false };
const initialCamera = { mode: 'overview', positionMeters: [3, 27.5, 43], yawRadians: .17, horizontalFovDegrees: 88 } as const;
const overview: ReplayCameraReader = { mode: () => 'overview', readOverview(out) {
  Object.assign(out, { x: 3, y: 27.5, z: 43, yawRadians: .17, horizontalFovRadians: 88 * Math.PI / 180 });
  return true;
} };

test('legacy stages can omit the camera port, but logs with F6 need the real motion anchor', () => {
  assert.doesNotThrow(() => assertReplayCameraBaseline(input, undefined, false));
  assert.doesNotThrow(() => assertReplayCameraBaseline(input, player, false));
  const toggling = { ...input, samples: input.samples.map(row => ({ ...row, overviewToggle: true as const })) };
  assert.throws(() => assertReplayCameraBaseline(toggling, undefined, false), /cannot replay/);
  assert.throws(() => assertReplayCameraBaseline(toggling, player, false), /cannot replay/);
  assert.doesNotThrow(() => assertReplayCameraBaseline(toggling, player, true));
});

test('overview pre-roll requires the recorded D2 camera before consuming any input', () => {
  const log = { ...input, initialCamera };
  assert.throws(() => assertReplayCameraBaseline(log, undefined, false), /cannot replay/);
  assert.throws(() => assertReplayCameraBaseline(log, player, true), /mode before pre-roll/);
  const wrongFov = { ...log, initialCamera: { ...initialCamera, horizontalFovDegrees: 84 } };
  assert.throws(() => assertReplayCameraBaseline(wrongFov, overview, true), /field of view/);
  assert.doesNotThrow(() => assertReplayCameraBaseline(log, overview, true));
});
