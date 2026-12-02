import type { FixedStep } from '../../contracts/app.ts';
import type { PlayerInputLog, PlayerInputSample, PlayerInputService } from '../../contracts/services/player-input.ts';

const keys = new Map<string, number>([
  ['KeyW', 1], ['KeyA', 2], ['KeyS', 4], ['KeyD', 8], ['Space', 16],
  ['ShiftLeft', 32], ['ShiftRight', 64],
]);
const tickCapacity = 4096;
const lookValuesPerTick = 128;
const buttonMask = 127;

type Motion = Parameters<PlayerInputService['bindMotion']>[0];

export function createPlayerInput() {
  let motion: Motion | undefined;
  let liveButtons = 0;
  let livePaused = false;
  let queuedValues = 0;
  let queuedLook = new Float64Array(lookValuesPerTick);
  let sampledLook = new Float64Array(lookValuesPerTick);
  let replay: readonly PlayerInputSample[] | undefined;
  let replayCursor = 0;

  let tick = 0;
  let tickButtons = 0;
  let tickPaused = false;
  let tickLook: ArrayLike<number> = sampledLook;
  let tickLookValues = 0;
  let changed = false;
  const pressedKeys = { has: (key: string) => (tickButtons & (keys.get(key) ?? 0)) !== 0 };

  const recordedTicks = new Float64Array(tickCapacity);
  const recordedButtons = new Uint8Array(tickCapacity);
  const recordedPaused = new Uint8Array(tickCapacity);
  const recordedLookLengths = new Uint8Array(tickCapacity);
  const recordedLook = new Float64Array(tickCapacity * lookValuesPerTick);
  let cursor = 0;
  let size = 0;
  let discardedTicks = 0;
  let discardedLookEvents = 0;

  function clearLiveInput(): void {
    liveButtons = 0;
    queuedValues = 0;
  }

  /** @hot */
  function sample(step: FixedStep): void {
    tick = step.simTick;
    if (replay) {
      const replaySample = replay[replayCursor];
      if (replaySample) replayCursor++;
      tickButtons = replaySample?.buttons ?? 0;
      tickPaused = replaySample?.paused ?? true;
      tickLook = replaySample?.look ?? sampledLook;
      tickLookValues = replaySample?.look.length ?? 0;
      return;
    }

    const old = sampledLook;
    sampledLook = queuedLook;
    queuedLook = old;
    tickLook = sampledLook;
    tickPaused = livePaused;
    tickButtons = livePaused ? 0 : liveButtons;
    tickLookValues = livePaused ? 0 : queuedValues;
    queuedValues = 0;
  }

  /** @hot */
  function applyMotion(): void {
    if (tickPaused || !motion) return;
    for (let index = 0; index < tickLookValues; index += 2) {
      motion.turn(tickLook[index]!, tickLook[index + 1]!);
    }
    if (motion.move(pressedKeys) || tickLookValues > 0) changed = true;
  }

  /** @hot */
  function record(): void {
    recordedTicks[cursor] = tick;
    recordedButtons[cursor] = tickButtons;
    recordedPaused[cursor] = Number(tickPaused);
    recordedLookLengths[cursor] = tickLookValues;
    const start = cursor * lookValuesPerTick;
    for (let index = 0; index < tickLookValues; index++) {
      recordedLook[start + index] = tickLook[index]!;
    }
    cursor = (cursor + 1) % tickCapacity;
    if (size < tickCapacity) size++;
    else discardedTicks++;
  }

  const service: PlayerInputService = {
    bindMotion(port) {
      if (motion) throw new Error('Player motion is already bound');
      motion = port;
      return () => { if (motion === port) motion = undefined; };
    },
    setKey(code, pressed) {
      const mask = keys.get(code);
      if (!mask) return false;
      if (!replay && !livePaused) liveButtons = pressed ? liveButtons | mask : liveButtons & ~mask;
      return true;
    },
    addLookDelta(dx, dy) {
      if (replay || livePaused || !Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return;
      if (queuedValues === lookValuesPerTick) {
        discardedLookEvents++;
        return;
      }
      queuedLook[queuedValues++] = dx;
      queuedLook[queuedValues++] = dy;
    },
    clearLiveInput,
    setPaused(next) {
      livePaused = next;
      if (next) clearLiveInput();
    },
    consumeMotionChange() {
      const result = changed;
      changed = false;
      return result;
    },
    readInputLog() {
      const samples: PlayerInputSample[] = [];
      const first = cursor + tickCapacity - size;
      for (let index = 0; index < size; index++) {
        const slot = (first + index) % tickCapacity;
        const start = slot * lookValuesPerTick;
        samples.push({
          simTick: recordedTicks[slot]!,
          buttons: recordedButtons[slot]!,
          look: Array.from(recordedLook.subarray(start, start + recordedLookLengths[slot]!)),
          paused: recordedPaused[slot] === 1,
        });
      }
      return { schemaVersion: 1, discardedTicks, discardedLookEvents, samples };
    },
    startReplay(log) {
      const next = copyReplay(log, tick + 1);
      clearLiveInput();
      replay = next;
      replayCursor = 0;
    },
    stopReplay() {
      replay = undefined;
      replayCursor = 0;
      clearLiveInput();
    },
  };

  function dispose(): void {
    motion = undefined;
    changed = false;
    service.stopReplay();
  }

  return { service, sample, applyMotion, record, dispose };
}

function copyReplay(log: PlayerInputLog, firstTick: number): PlayerInputSample[] {
  if (log.schemaVersion !== 1 || !Number.isSafeInteger(log.discardedTicks) || log.discardedTicks < 0 ||
      !Number.isSafeInteger(log.discardedLookEvents) || log.discardedLookEvents < 0 ||
      !Array.isArray(log.samples) || log.samples.length === 0 || log.samples.length > tickCapacity) {
    throw new Error('Invalid player input log');
  }
  const copy: PlayerInputSample[] = [];
  for (const [index, sample] of log.samples.entries()) {
    if (!sample || !Number.isSafeInteger(sample.simTick) || sample.simTick !== firstTick + index ||
        !Number.isInteger(sample.buttons) || sample.buttons < 0 || sample.buttons > buttonMask ||
        typeof sample.paused !== 'boolean' || !Array.isArray(sample.look) ||
        sample.look.length > lookValuesPerTick || sample.look.length % 2 !== 0 ||
        (sample.paused && (sample.look.length > 0 || sample.buttons !== 0))) {
      throw new Error('Invalid or nonconsecutive player input sample at tick ' + (firstTick + index));
    }
    const look = Array.from(sample.look);
    if (!look.every((value): value is number => typeof value === 'number' && Number.isFinite(value))) {
      throw new Error('Invalid look delta at tick ' + sample.simTick);
    }
    copy.push({ simTick: sample.simTick, buttons: sample.buttons, look, paused: sample.paused });
  }
  return copy;
}
