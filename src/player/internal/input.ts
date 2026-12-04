import type { FixedStep } from '../../contracts/app.ts';
import type { FrameInfo } from '../../contracts/kernel.ts';
import type { PlayerCameraSnapshot } from '../../contracts/services/player-camera.ts';
import type { PlayerInputLog, PlayerInputSample, PlayerInputService, PlayerMotionPort } from '../../contracts/services/player-input.ts';
import { copyCameraSnapshot, createPlayerCamera, maxOverviewWheelSteps, snapshotCamera, validOverviewWheelSteps,
  type CameraBaseline } from './camera.ts';
import { comparePlayerStateTraces, createPlayerStateTrace } from './state-trace.ts';
import { createWaterMotionSampler } from './water-motion.ts';

const jumpButton = 16;
const keys = new Map<string, number>([
  ['KeyW', 1], ['KeyA', 2], ['KeyS', 4], ['KeyD', 8], ['Space', jumpButton],
  ['ShiftLeft', 32], ['ShiftRight', 64],
]);
const tickCapacity = 4096;
const episodeTickRate = 60;
const episodeTicks = episodeTickRate * 60 * 10;
const lookValuesPerTick = 128;
const horizontalButtons = 15;
const buttonMask = 127;
const pausedFlag = 128;
const overviewToggleFlag = 256;
const baselineStride = 6;
const unavailableReplayAnchor = new Error('Replaying F6 requires a ready player camera anchor');
const noPlayerControls = { has: (_key: string) => false };

type Motion = PlayerMotionPort;

interface EpisodeRecording {
  readonly firstTick: number;
  readonly endTick: number;
  readonly buffer: ReturnType<typeof createInputBuffer>;
  readonly initialCamera: PlayerCameraSnapshot | undefined;
  size: number;
  failure: string | undefined;
}

export function createPlayerInput() {
  let motion: Motion | undefined;
  const camera = createPlayerCamera();
  const readHorizontalScale = createWaterMotionSampler();
  let liveButtons = 0;
  let livePaused = false;
  let liveOverviewHeld = false;
  let queuedOverviewToggle = false;
  let queuedJump = false;
  let queuedWheel = 0;
  let queuedKeyReleases = 0;
  let queuedValues = 0;
  let queuedLookOverflow = false;
  let queuedLook = new Float64Array(lookValuesPerTick);
  let sampledLook = new Float64Array(lookValuesPerTick);
  let replay: readonly PlayerInputSample[] | undefined;
  let replayCursor = 0;
  let recording: EpisodeRecording | undefined;

  let tick = 0;
  let tickButtons = 0;
  let horizontalScale = 1;
  let tickPaused = false;
  let tickLook: ArrayLike<number> = sampledLook;
  let tickLookValues = 0;
  let tickOverviewToggle = false;
  let tickWheel = 0;
  let tickKeyReleases = 0;
  let blockedActorButtons = 0;
  let changed = false;
  const pressedKeys = { has: (key: string) => (tickButtons & (keys.get(key) ?? 0)) !== 0 };

  const history = createInputBuffer(tickCapacity, true);
  let cursor = 0;
  let size = 0;
  let discardedTicks = 0;
  let discardedLookEvents = 0;

  function clearLiveInput(): void {
    liveButtons = 0;
    liveOverviewHeld = false;
    queuedOverviewToggle = false;
    queuedJump = false;
    queuedWheel = 0;
    queuedKeyReleases = buttonMask;
    queuedValues = 0;
    queuedLookOverflow = false;
  }

  function resetForScene(): void {
    clearLiveInput();
    blockedActorButtons = 0;
    camera.restore(undefined);
    changed = true;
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
      tickOverviewToggle = replaySample?.overviewToggle === true;
      tickWheel = replaySample?.overviewWheel ?? 0;
      history.writeCameraBaseline(cursor, camera.state);
      return;
    }

    history.writeCameraBaseline(cursor, camera.state);
    const old = sampledLook;
    sampledLook = queuedLook;
    queuedLook = old;
    tickLook = sampledLook;
    tickPaused = livePaused;
    // A v1 replay already has the actions recorded by its producer. Normalize only live input.
    tickButtons = livePaused ? 0 : (liveButtons & ~jumpButton) | (queuedJump ? jumpButton : 0);
    queuedJump = false;
    tickLookValues = livePaused ? 0 : queuedValues;
    tickOverviewToggle = !livePaused && queuedOverviewToggle;
    tickWheel = livePaused ? 0 : queuedWheel;
    tickKeyReleases = queuedKeyReleases;
    queuedOverviewToggle = false;
    queuedWheel = 0;
    queuedKeyReleases = 0;
    queuedValues = 0;
    queuedLookOverflow = false;
  }

  /** @hot */
  function control(step: FixedStep): void {
    horizontalScale = 1;
    if (tickPaused) {
      blockedActorButtons = 0;
      return;
    }

    const switched = tickOverviewToggle && camera.toggle(motion);
    if (switched) changed = true;
    else if (tickOverviewToggle) {
      if (replay) throw unavailableReplayAnchor;
      tickOverviewToggle = false;
      tickWheel = 0;
    }
    if (camera.state.overview) {
      if (!replay) tickButtons &= ~jumpButton;
      const forward = Number((tickButtons & 1) !== 0) - Number((tickButtons & 4) !== 0);
      const lateral = Number((tickButtons & 8) !== 0) - Number((tickButtons & 2) !== 0);
      if (camera.advance(forward, lateral, tickWheel, step.deltaSeconds)) changed = true;
      return;
    }

    if (!replay) {
      blockedActorButtons &= tickButtons & ~tickKeyReleases;
      if (switched) blockedActorButtons |= tickButtons;
      tickButtons &= ~blockedActorButtons;
    }
    if (switched) {
      tickLookValues = 0;
      tickButtons = 0;
    }
    if (tickButtons & horizontalButtons) horizontalScale = readHorizontalScale(motion);
  }

  /** @hot */
  function applyMotion(): void {
    if (tickPaused || !motion) return;
    if (camera.state.overview) {
      // Overview owns the player's controls, while the existing gameplay physics step still runs.
      if (motion.move(noPlayerControls)) changed = true;
      return;
    }
    for (let index = 0; index < tickLookValues; index += 2) {
      motion.turn(tickLook[index]!, tickLook[index + 1]!);
    }
    const moved = horizontalScale === 1 ? motion.move(pressedKeys) : motion.move(pressedKeys, horizontalScale);
    if (moved || tickLookValues > 0) changed = true;
  }

  /** @hot */
  function record(step: FixedStep): void {
    const flags = tickButtons | (tickPaused ? pausedFlag : 0) | (tickOverviewToggle ? overviewToggleFlag : 0);
    history.write(cursor, tick, flags, tickLook, tickLookValues, tickWheel);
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
    recording.buffer.write(recording.size, tick, flags, tickLook, tickLookValues, tickWheel);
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
      if (code === 'F6') {
        if (!replay && !livePaused) {
          if (pressed && !liveOverviewHeld) queuedOverviewToggle = true;
          liveOverviewHeld = pressed;
        }
        return true;
      }
      const mask = keys.get(code);
      if (!mask) return false;
      if (!replay && !livePaused) {
        if (mask === jumpButton && pressed && !(liveButtons & jumpButton)) queuedJump = true;
        if (!pressed) queuedKeyReleases |= mask;
        liveButtons = pressed ? liveButtons | mask : liveButtons & ~mask;
      }
      return true;
    },
    addWheelSteps(steps: number) {
      if (replay || livePaused || (!camera.state.overview && !queuedOverviewToggle) || !validOverviewWheelSteps(steps)) return false;
      queuedWheel = Math.max(-maxOverviewWheelSteps, Math.min(maxOverviewWheelSteps, queuedWheel + steps));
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
      const first = cursor + tickCapacity - size;
      const log: PlayerInputLog = { schemaVersion: 1, discardedTicks, discardedLookEvents, samples: history.read(first, size) };
      const initialCamera = size === 0 ? undefined : history.readCameraBaseline(first);
      return initialCamera ? { ...log, initialCamera } : log;
    },
    startEpisodeRecording() {
      if (recording) throw new Error('A player input episode is already recording');
      if (replay) throw new Error('Cannot record a player input episode during replay');
      const firstTick = tick + 1;
      const endTick = tick + episodeTicks;
      if (!Number.isSafeInteger(endTick)) throw new RangeError('Player input episode exceeds the fixed tick range');
      recording = {
        firstTick, endTick, size: 0, buffer: createInputBuffer(episodeTicks), initialCamera: snapshotCamera(camera.state),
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
      const log: PlayerInputLog = {
        schemaVersion: 1, discardedTicks: 0, discardedLookEvents: 0,
        samples: completed.buffer.read(0, episodeTicks),
      };
      return completed.initialCamera ? { ...log, initialCamera: completed.initialCamera } : log;
    },
    cancelEpisodeRecording() {
      recording = undefined;
    },
    startReplay(log: PlayerInputLog) {
      if (recording) throw new Error('Cannot replay while recording a player input episode');
      const next = copyReplay(log, tick + 1);
      const initialCamera = copyCameraSnapshot(log.initialCamera);
      clearLiveInput();
      changed ||= camera.state.overview || initialCamera?.mode === 'overview';
      camera.restore(initialCamera);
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

  return { service, camera: { ...camera.service, resetForScene }, sample, control, applyMotion, record, observeFrame, dispose };
}

function createInputBuffer(capacity: number, keepCameraBaselines = false) {
  const ticks = new Float64Array(capacity);
  const flagsByTick = new Uint16Array(capacity);
  const wheelsByTick = new Int8Array(capacity);
  const lookLengths = new Uint8Array(capacity);
  const looks = new Float64Array(capacity * lookValuesPerTick);
  const cameraBaselines = keepCameraBaselines ? new Float64Array(capacity * baselineStride) : undefined;

  /** @hot */
  function write(slot: number, tick: number, flags: number, look: ArrayLike<number>, length: number, wheel: number): void {
    ticks[slot] = tick;
    flagsByTick[slot] = flags;
    wheelsByTick[slot] = wheel;
    lookLengths[slot] = length;
    const start = slot * lookValuesPerTick;
    for (let index = 0; index < length; index++) looks[start + index] = look[index]!;
  }

  /** @hot */
  function writeCameraBaseline(slot: number, state: CameraBaseline): void {
    if (!cameraBaselines) return;
    const offset = slot * baselineStride;
    cameraBaselines[offset] = Number(state.overview);
    cameraBaselines[offset + 1] = state.fovDegrees;
    cameraBaselines[offset + 2] = state.x;
    cameraBaselines[offset + 3] = state.y;
    cameraBaselines[offset + 4] = state.z;
    cameraBaselines[offset + 5] = state.yawRadians;
  }

  function readCameraBaseline(first: number): PlayerCameraSnapshot | undefined {
    if (!cameraBaselines) return undefined;
    const offset = (first % capacity) * baselineStride;
    return snapshotCamera({ overview: cameraBaselines[offset] !== 0, fovDegrees: cameraBaselines[offset + 1]!,
      x: cameraBaselines[offset + 2]!, y: cameraBaselines[offset + 3]!, z: cameraBaselines[offset + 4]!,
      yawRadians: cameraBaselines[offset + 5]! });
  }

  function read(first: number, size: number): PlayerInputSample[] {
    const samples: PlayerInputSample[] = [];
    for (let index = 0; index < size; index++) {
      const slot = (first + index) % capacity;
      const flags = flagsByTick[slot]!;
      const start = slot * lookValuesPerTick;
      const wheel = wheelsByTick[slot]!;
      samples.push({
        simTick: ticks[slot]!,
        buttons: flags & buttonMask,
        look: Array.from(looks.subarray(start, start + lookLengths[slot]!)),
        paused: (flags & pausedFlag) !== 0,
        ...((flags & overviewToggleFlag) !== 0 ? { overviewToggle: true } : undefined),
        ...(wheel !== 0 ? { overviewWheel: wheel } : undefined),
      });
    }
    return samples;
  }

  return { write, read, writeCameraBaseline, readCameraBaseline };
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
        (sample.overviewToggle !== undefined && sample.overviewToggle !== true) ||
        (sample.overviewWheel !== undefined && !validOverviewWheelSteps(sample.overviewWheel)) ||
        (sample.paused && (sample.look.length > 0 || sample.buttons !== 0 || sample.overviewToggle || sample.overviewWheel))) {
      throw new Error('Invalid or nonconsecutive player input sample at tick ' + (firstTick + index));
    }
    const look = Array.from(sample.look);
    if (!look.every((value): value is number => typeof value === 'number' && Number.isFinite(value))) {
      throw new Error('Invalid look delta at tick ' + sample.simTick);
    }
    copy.push({ simTick: sample.simTick, buttons: sample.buttons, look, paused: sample.paused,
      ...(sample.overviewToggle ? { overviewToggle: true } : undefined),
      ...(sample.overviewWheel !== undefined ? { overviewWheel: sample.overviewWheel } : undefined) });
  }
  return copy;
}
