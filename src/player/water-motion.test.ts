import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlayerInputService, type PlayerMotionPort } from '../contracts/services/player-input.ts';
import type { WaterImmersionSample } from '../contracts/services/water-world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as playerModule } from './index.ts';
import { createWaterMotionSampler } from './internal/water-motion.ts';

const feetMeters = [2, 0.05, -3];
const bodyHeight = 0.98;

test('reads the prior completed water step in control and composes its scale with intact physics input', async () => {
  const trace: string[] = [];
  const steps: { scale: number; forward: boolean; jump: boolean; shift: boolean }[] = [];
  let completedStep = 0;
  let worldAvailable = true;
  let previousFeet: readonly number[] | undefined;
  let previousSample: WaterImmersionSample | undefined;
  const scales = [1, 0.8, 0.45, 1];
  const field = { sampleImmersion(feet: readonly number[], height: number, output: WaterImmersionSample) {
    trace.push('control:' + completedStep);
    assert.deepEqual(feet, feetMeters);
    assert.equal(height, bodyHeight);
    if (previousFeet) assert.equal(feet, previousFeet);
    if (previousSample) assert.equal(output, previousSample);
    previousFeet = feet;
    previousSample = output;
    output.speedScale = scales[completedStep] ?? 0.45;
    return true;
  }};
  const host: PlayerMotionPort = {
    move(keys, scale = 1) {
      trace.push('physics:' + completedStep);
      steps.push({ scale, forward: keys.has('KeyW'), jump: keys.has('Space'), shift: keys.has('ShiftRight') });
      return true;
    },
    turn() {},
    readWaterBody(feet) {
      feet[0] = feetMeters[0]!;
      feet[1] = feetMeters[1]!;
      feet[2] = feetMeters[2]!;
      return bodyHeight;
    },
    readWaterWorld() { return worldAvailable ? field : undefined; },
  };
  const kernel = await bootstrap([playerModule, {
    id: 'water-motion-fixture',
    install(ctx) {
      ctx.schedule({ id: 'water-fixture-sim', phase: 'sim', run({ simTick }) {
        completedStep = simTick;
        trace.push('sim:' + completedStep);
      }});
    },
  }]);
  try {
    const input = kernel.read(PlayerInputService);
    input.bindMotion(host);
    input.setKey('KeyW', true);
    input.setKey('ShiftRight', true);
    input.setKey('Space', true);
    kernel.stepTo(4);
    assert.deepEqual(trace, scales.flatMap((_, step) => [
      'control:' + step, 'physics:' + step, 'sim:' + (step + 1),
    ]));
    assert.deepEqual(steps, scales.map((scale, index) => ({ scale, forward: true, jump: index === 0, shift: true })));

    worldAvailable = false;
    kernel.stepTo(5);
    assert.deepEqual(trace.slice(-2), ['physics:4', 'sim:5']);
    assert.equal(steps.at(-1)!.scale, 1);

    worldAvailable = true;
    input.setPaused(true);
    kernel.stepTo(6);
    assert.equal(trace.at(-1), 'sim:6');
    assert.equal(steps.length, 5);

    input.setPaused(false);
    input.setKey('Space', true);
    kernel.stepTo(7);
    assert.deepEqual(trace.slice(-2), ['physics:6', 'sim:7']);
    assert.deepEqual(steps.at(-1), { scale: 1, forward: false, jump: true, shift: false });
  } finally { kernel.dispose(); }
});

test('unavailable and malformed immersion reads restore baseline speed without carrying the previous sample', () => {
  const sample = createWaterMotionSampler();
  let height = bodyHeight;
  let mode: 'wet' | 'absent' | 'no-write' | 'out-of-range' = 'wet';
  const host: Pick<PlayerMotionPort, 'readWaterBody' | 'readWaterWorld'> = {
    readWaterBody() { return height; },
    readWaterWorld() {
      return { sampleImmersion(_feet, _height, result) {
        if (mode === 'absent') return false;
        if (mode === 'wet') result.speedScale = 0.55;
        if (mode === 'out-of-range') result.speedScale = 1.1;
        return true;
      }};
    },
  };
  assert.equal(sample(host), 0.55);
  mode = 'absent';
  assert.equal(sample(host), 1);
  mode = 'wet';
  assert.equal(sample(host), 0.55);
  mode = 'no-write';
  assert.equal(sample(host), 1);
  mode = 'out-of-range';
  assert.equal(sample(host), 1);
  mode = 'wet';
  height = 0;
  assert.equal(sample(host), 1);
  assert.equal(sample(undefined), 1);
});
