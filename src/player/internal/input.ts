import type { FixedStep } from '../../contracts/app.ts';
import type { FrameInfo } from '../../contracts/kernel.ts';
import type { PlayerInputLog, PlayerInputSample, PlayerInputService } from '../../contracts/services/player-input.ts';
import { comparePlayerStateTraces, createPlayerStateTrace } from './state-trace.ts';

const keys = new Map<string, number>([
  ['KeyW', 1], ['KeyA', 2], ['KeyS', 4], ['KeyD', 8], ['Space', 16],
  ['ShiftLeft', 32], ['ShiftRight', 64],
]);
const tickCapacity = 4096;
const episodeTickRate = 60;
const episodeTicks = episodeTickRate * 60 * 10;
const lookValuesPerTick = 128;
const buttonMask = 127;
const pausedFlag = 128;

type Motion = Parameters<PlayerInputService['bindMotion']>[0];

interface EpisodeRecording {
  readonly firstTick: number;
  readonly endTick: number;
  readonly buffer: ReturnType<typeof createInputBuffer>;
  size: number;
  failure: string | undefined;
}

export function createPlayerInput() {
  let motion: Motion | undefined;
  let liveButtons = 0;
  let livePaused = false;
  let queuedValues = 0;
  let queuedLookOverflow = false;
  let queuedLook = new Float64Array(lookValuesPerTick);
  let sampledLook = new Float64Array(lookValuesPerTick);
  let replay: readonly PlayerInputSample[] | undefined;
  let replayCursor = 0;
  let recording: EpisodeRecording | undefined;

  let tick = 0;
  let tickButtons = 0;
  let tickPaused = false;
  let tickLook: ArrayLike<number> = sampledLook;
  let tickLookValues = 0;
  let changed = false;
  const pressedKeys = { has: (key: string) => (tickButtons & (keys.get(key) ?? 0)) !== 0 };

  const history = createInputBuffer(tickCapacity);
  let cursor = 0;
  let size = 0;
  let discardedTicks = 0;
  let discardedLookEvents = 0;

  function clearLiveInput(): void {
    liveButtons = 0;
    queuedValues = 0;
    queuedLookOverflow = false;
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
    queuedLookOverflow = false;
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
  function record(step: FixedStep): void {
    const flags = tickButtons | (tickPaused ? pausedFlag : 0);
    history.write(cursor, tick, flags, tickLook, tickLookValues);
    cursor = (cursor + 1) % tickCapacity;
    if (size < tickCapacity) size++;
    else discardedTicks++;

    if (!recording || recording.failure || recording.size === episodeTicks) return;
    if (tick !== recording.firstTick + recording.size) {
      recording.failure = 'nonconsecutive fixed ticks';
      return;
    }
    if (step.deltaSeconds !== 1 / episodeTickRate) {
      recording.failure = 'fixed tick rate other than 60 Hz';
      return;
    }
    recording.buffer.write(recording.size, tick, flags, tickLook, tickLookValues);
    recording.size++;
  }

  /** @hot */
  function observeFrame(frame: FrameInfo): void {
    // The kernel reports discarded wall-clock steps after running this frame's fixed steps.
    if (!recording || !frame.droppedSteps || frame.simTick < recording.firstTick ||
        frame.simTick - frame.steps >= recording.endTick) return;
    recording.failure ??= 'discarded fixed steps';
  }

  const service = {
    createStateTrace: createPlayerStateTrace,
    compareStateTraces: comparePlayerStateTraces,
    bindMotion(port: Motion) {
      if (motion) throw new Error('Player motion is already bound');
      motion = port;
      return () => { if (motion === port) motion = undefined; };
    },
    setKey(code: string, pressed: boolean) {
      const mask = keys.get(code);
      if (!mask) return false;
      if (!replay && !livePaused) liveButtons = pressed ? liveButtons | mask : liveButtons & ~mask;
      return true;
    },
    addLookDelta(dx: number, dy: number) {
      if (replay || livePaused || !Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return;
      if (queuedValues === lookValuesPerTick) {
        discardedLookEvents++;
        queuedLookOverflow = true;
        if (recording && tick < recording.endTick) recording.failure ??= 'discarded look events';
        return;
      }
      queuedLook[queuedValues++] = dx;
      queuedLook[queuedValues++] = dy;
    },
    clearLiveInput,
    setPaused(next: boolean) {
      livePaused = next;
      if (next) clearLiveInput();
    },
    consumeMotionChange() {
      const result = changed;
      changed = false;
      return result;
    },
    readInputLog(): PlayerInputLog {
      const samples = history.read(cursor + tickCapacity - size, size);
      return { schemaVersion: 1, discardedTicks, discardedLookEvents, samples };
    },
    startEpisodeRecording() {
      if (recording) throw new Error('A player input episode is already recording');
      if (replay) throw new Error('Cannot record a player input episode during replay');
      const firstTick = tick + 1;
      const endTick = tick + episodeTicks;
      if (!Number.isSafeInteger(endTick)) throw new RangeError('Player input episode exceeds the fixed tick range');
      recording = {
        firstTick, endTick, size: 0, buffer: createInputBuffer(episodeTicks),
        failure: queuedLookOverflow ? 'discarded look events' : undefined,
      };
      return { firstTick, endTick, tickRateHz: episodeTickRate } as const;
    },
    finishEpisodeRecording(): PlayerInputLog {
      if (!recording) throw new Error('No player input episode is recording');
      if (recording.failure) {
        const failure = recording.failure;
        recording = undefined;
        throw new Error('Player input episode cannot be published: ' + failure);
      }
      if (recording.size !== episodeTicks) throw new Error('Player input episode is incomplete');
      const completed = recording;
      recording = undefined;
      return {
        schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
        samples: completed.buffer.read(0, episodeTicks),
      };
    },
    cancelEpisodeRecording() {
      recording = undefined;
    },
    startReplay(log: PlayerInputLog) {
      if (recording) throw new Error('Cannot replay while recording a player input episode');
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
    service.cancelEpisodeRecording();
    service.stopReplay();
  }

  return { service, sample, applyMotion, record, observeFrame, dispose };
}

function createInputBuffer(capacity: number) {
  const ticks = new Float64Array(capacity);
  const flagsByTick = new Uint8Array(capacity);
  const lookLengths = new Uint8Array(capacity);
  const looks = new Float64Array(capacity * lookValuesPerTick);

  /** @hot */
  function write(slot: number, tick: number, flags: number, look: ArrayLike<number>, length: number): void {
    ticks[slot] = tick;
    flagsByTick[slot] = flags;
    lookLengths[slot] = length;
    const start = slot * lookValuesPerTick;
    for (let index = 0; index < length; index++) looks[start + index] = look[index]!;
  }

  function read(first: number, size: number): PlayerInputSample[] {
    const samples: PlayerInputSample[] = [];
    for (let index = 0; index < size; index++) {
      const slot = (first + index) % capacity;
      const flags = flagsByTick[slot]!;
      const start = slot * lookValuesPerTick;
      samples.push({
        simTick: ticks[slot]!,
        buttons: flags & buttonMask,
        look: Array.from(looks.subarray(start, start + lookLengths[slot]!)),
        paused: (flags & pausedFlag) !== 0,
      });
    }
    return samples;
  }

  return { write, read };
}

function copyReplay(log: PlayerInputLog, firstTick: number): PlayerInputSample[] {
  if (log.schemaVersion !== 1 || !Number.isSafeInteger(log.discardedTicks) || log.discardedTicks < 0 ||
      !Number.isSafeInteger(log.discardedLookEvents) || log.discardedLookEvents < 0 ||
      !Array.isArray(log.samples) || log.samples.length === 0 || log.samples.length > episodeTicks) {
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
