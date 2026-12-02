const magic = 0x45575053; // EWPS, read as ASCII bytes.
const version = 1;
const headerBytes = 24;
const maxTicks = 36_001;
const scalarBytes = Float64Array.BYTES_PER_ELEMENT;
const scalars = [
  'x', 'y', 'z', 'rotationX', 'rotationY', 'rotationZ', 'rotationW', 'verticalSpeed', 'yaw', 'pitch',
] as const;
const groundedOffset = scalars.length * scalarBytes;
const rowBytes = groundedOffset + 1;

export type PlayerKinematicState = Record<typeof scalars[number], number> & { grounded: boolean };

interface Divergence {
  readonly simTick: number;
  readonly field: keyof PlayerKinematicState | 'firstTick' | 'endTick';
  readonly expected: number | boolean;
  readonly actual: number | boolean;
}

type Comparison =
  | { readonly equal: true; readonly comparedTicks: number }
  | { readonly equal: false; readonly divergence: Divergence };

function countTicks(firstTick: number, endTick: number): number {
  const count = endTick - firstTick + 1;
  if (!Number.isSafeInteger(firstTick) || firstTick < 0 || !Number.isSafeInteger(endTick) ||
      count <= 0 || count > maxTicks) {
    throw new RangeError('Invalid player state trace tick range');
  }
  return count;
}

export function createPlayerStateTrace(firstTick: number, endTick: number) {
  const count = countTicks(firstTick, endTick);
  let data: DataView<ArrayBuffer> | undefined = new DataView(new ArrayBuffer(headerBytes + count * rowBytes));
  data.setUint32(0, magic);
  data.setUint16(4, version, true);
  data.setUint16(6, rowBytes, true);
  data.setFloat64(8, firstTick, true);
  data.setFloat64(16, endTick, true);
  let used = 0;

  /** @hot */
  function append(simTick: number, state: Readonly<PlayerKinematicState>): void {
    // @hot-allow Rejects an append after cold finalization.
    if (!data) throw new Error('Player state trace is already finished');
    if (used >= count || simTick !== firstTick + used) {
      // @hot-allow Failure only for a broken tick sequence.
      throw new RangeError('Player state trace tick is missing, repeated, or outside the range');
    }
    // @hot-allow Failure only for an invalid host state.
    if (typeof state.grounded !== 'boolean') throw new TypeError('Player grounded state must be boolean');

    const row = headerBytes + used * rowBytes;
    for (let index = 0; index < scalars.length; index++) {
      const value = state[scalars[index]!];
      // @hot-allow Failure only for an invalid host state.
      if (!Number.isFinite(value)) throw new TypeError('Player state scalars must be finite');
      data.setFloat64(row + index * scalarBytes, value, true);
    }
    data.setUint8(row + groundedOffset, state.grounded ? 1 : 0);
    used++;
  }

  function finish(): Blob {
    if (!data) throw new Error('Player state trace is already finished');
    if (used !== count) throw new Error('Player state trace is incomplete');
    const result = new Blob([data.buffer], { type: 'application/x-elsewhere-player-state-trace' });
    data = undefined;
    return result;
  }

  return { append, finish };
}

async function readPlayerStateTrace(blob: Blob) {
  if (blob.size < headerBytes + rowBytes || blob.size > headerBytes + maxTicks * rowBytes) {
    throw new RangeError('Invalid player state trace byte size');
  }
  const data = new DataView(await blob.arrayBuffer());
  if (data.getUint32(0) !== magic || data.getUint16(4, true) !== version || data.getUint16(6, true) !== rowBytes) {
    throw new TypeError('Invalid player state trace header');
  }
  const firstTick = data.getFloat64(8, true);
  const endTick = data.getFloat64(16, true);
  const count = countTicks(firstTick, endTick);
  if (data.byteLength !== headerBytes + count * rowBytes) throw new RangeError('Player state trace length differs from its range');

  for (let row = headerBytes; row < data.byteLength; row += rowBytes) {
    for (let offset = 0; offset < groundedOffset; offset += scalarBytes) {
      if (!Number.isFinite(data.getFloat64(row + offset, true))) {
        throw new TypeError('Player state trace contains a nonfinite scalar');
      }
    }
    if (data.getUint8(row + groundedOffset) > 1) throw new TypeError('Player state trace contains an invalid grounded flag');
  }

  return { firstTick, endTick, count, data };
}

export async function comparePlayerStateTraces(expectedBlob: Blob, actualBlob: Blob): Promise<Comparison> {
  const [expected, actual] = await Promise.all([readPlayerStateTrace(expectedBlob), readPlayerStateTrace(actualBlob)]);
  if (expected.firstTick !== actual.firstTick) {
    return { equal: false, divergence: {
      simTick: Math.min(expected.firstTick, actual.firstTick),
      field: 'firstTick', expected: expected.firstTick, actual: actual.firstTick,
    } };
  }

  const comparedTicks = Math.min(expected.count, actual.count);
  for (let index = 0; index < comparedTicks; index++) {
    const row = headerBytes + index * rowBytes;
    for (let scalar = 0; scalar < scalars.length; scalar++) {
      const offset = row + scalar * scalarBytes;
      const expectedValue = expected.data.getFloat64(offset, true);
      const actualValue = actual.data.getFloat64(offset, true);
      if (!Object.is(expectedValue, actualValue)) {
        return { equal: false, divergence: {
          simTick: expected.firstTick + index, field: scalars[scalar]!, expected: expectedValue, actual: actualValue,
        } };
      }
    }

    const expectedGrounded = expected.data.getUint8(row + groundedOffset) === 1;
    const actualGrounded = actual.data.getUint8(row + groundedOffset) === 1;
    if (expectedGrounded !== actualGrounded) {
      return { equal: false, divergence: {
        simTick: expected.firstTick + index, field: 'grounded', expected: expectedGrounded, actual: actualGrounded,
      } };
    }
  }
  if (expected.endTick !== actual.endTick) {
    return { equal: false, divergence: {
      simTick: expected.firstTick + comparedTicks, field: 'endTick', expected: expected.endTick, actual: actual.endTick,
    } };
  }
  return { equal: true, comparedTicks };
}
