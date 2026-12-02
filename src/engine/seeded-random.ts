const UINT32_RANGE = 2 ** 32;

export function createSeededRandom(seed: number) {
  if (!Number.isInteger(seed) || seed < 0 || seed >= UINT32_RANGE) {
    throw new RangeError('seed must be an unsigned 32-bit integer');
  }

  let state = seed >>> 0;

  // Mulberry32. Math.imul and the unsigned shifts fix the result to 32-bit arithmetic.
  function nextUint32(): number {
    state = (state + 0x6D2B79F5) >>> 0;
    let result = Math.imul(state ^ (state >>> 15), state | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return (result ^ (result >>> 14)) >>> 0;
  }

  return {
    get state() { return state; },
    nextUint32,
    nextFloat() { return nextUint32() / UINT32_RANGE; },
  };
}

export type SeededRandom = ReturnType<typeof createSeededRandom>;
