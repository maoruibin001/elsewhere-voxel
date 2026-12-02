import type { FixedUpdate } from '../contracts/app.ts';

export function createFixedCounter(tickRateHz: number, update: (simTick: number, deltaSeconds: number) => void) {
  if (!Number.isSafeInteger(tickRateHz) || tickRateHz <= 0) {
    throw new RangeError('tickRateHz must be a positive safe integer');
  }

  const deltaSeconds = 1 / tickRateHz;
  let simTick = 0;
  let stepping = false;
  let failed = false;

  function stepTo(targetTick: number): void {
    if (failed) throw new Error('Fixed step failed; recreate the simulation from a valid snapshot');
    if (stepping) throw new Error('Fixed steps cannot be entered recursively');
    if (!Number.isSafeInteger(targetTick) || targetTick < simTick) {
      throw new RangeError('targetTick must be a safe integer at or after the current tick');
    }

    stepping = true;
    try {
      while (simTick < targetTick) {
        const nextTick = simTick + 1;
        update(nextTick, deltaSeconds);
        simTick = nextTick;
      }
    } catch (error) {
      // Re-running an interrupted callback could apply its mutations twice.
      failed = true;
      throw error;
    } finally {
      stepping = false;
    }
  }

  return {
    get simTick() { return simTick; },
    deltaSeconds,
    step() { stepTo(simTick + 1); },
    stepTo,
  };
}

/** The legacy replay helper gives callbacks a retainable step snapshot. */
export function createFixedLoop(tickRateHz: number, update: FixedUpdate) {
  return createFixedCounter(tickRateHz, (simTick, deltaSeconds) => update({ simTick, deltaSeconds }));
}
