import type { MatchInput, MatchReadback, MatchSide } from '../types.ts';

export const MATCH_INPUT_CAPACITY = 256;

interface QueuedInput {
  kind: MatchInput['kind'];
  session: number;
  tick: number;
  side: MatchSide;
  amount: number;
}

export class FixedMatch {
  readonly #queue = Array.from({ length: MATCH_INPUT_CAPACITY }, (): QueuedInput => ({
    kind: 'reset', session: 0, tick: 0, side: 0, amount: 0,
  }));
  readonly #scores: [number, number] = [0, 0];
  #head = 0;
  #size = 0;
  #lastQueuedTick = 0;
  #tick = 0;
  #session = 0;
  #phase: MatchReadback['phase'] = 'idle';
  #deadlineTick: number | null = null;
  #outcome: MatchReadback['outcome'] = null;

  /** Buffer ordered log entries. Equal ticks use log order. `false` leaves the queue unchanged.
   * @hot
   */
  enqueue(input: MatchInput): boolean {
    if (!Number.isSafeInteger(input.tick) || input.tick <= this.#tick || input.tick < this.#lastQueuedTick ||
        !Number.isSafeInteger(input.session) || input.session <= 0 || this.#size === MATCH_INPUT_CAPACITY) {
      return false;
    }

    const { tick, session, kind } = input;
    let side: MatchSide = 0;
    let amount = 0;
    switch (kind) {
      case 'start': {
        const { durationTicks } = input;
        if (!Number.isSafeInteger(durationTicks) || durationTicks <= 0 ||
            !Number.isSafeInteger(tick + durationTicks)) return false;
        amount = durationTicks;
        break;
      }
      case 'score': {
        const { points } = input;
        if ((input.side !== 0 && input.side !== 1) || !Number.isSafeInteger(points) || points <= 0) return false;
        side = input.side;
        amount = points;
        break;
      }
      case 'reset':
        break;
      default:
        return false;
    }

    const entry = this.#queue[(this.#head + this.#size) % MATCH_INPUT_CAPACITY]!;
    entry.kind = kind;
    entry.session = session;
    entry.tick = tick;
    entry.side = side;
    entry.amount = amount;
    this.#size++;
    this.#lastQueuedTick = tick;
    return true;
  }

  /** Advances one fixed tick. Deadline settlement precedes inputs at that tick. */
  step(tick: number): void {
    if (!Number.isSafeInteger(tick) || tick !== this.#tick + 1) {
      throw new RangeError('Match requires consecutive fixed ticks');
    }
    this.#advance(tick);
  }

  /** @hot */
  #advance(tick: number): void {
    this.#tick = tick;
    if (this.#phase === 'running' && tick === this.#deadlineTick) {
      this.#phase = 'expired';
      const first = this.#scores[0];
      const second = this.#scores[1];
      this.#outcome = first === second ? 'tie' : first > second ? 0 : 1;
    }

    while (this.#size > 0) {
      const input = this.#queue[this.#head]!;
      if (input.tick !== tick) break;
      this.#head = (this.#head + 1) % MATCH_INPUT_CAPACITY;
      this.#size--;
      this.#apply(input);
    }
  }

  /** @hot */
  #apply(input: QueuedInput): void {
    if (input.kind === 'start') {
      if (this.#phase === 'idle' && input.session > this.#session) {
        this.#session = input.session;
        this.#phase = 'running';
        this.#deadlineTick = input.tick + input.amount;
      }
      return;
    }
    if (input.session !== this.#session || this.#phase === 'idle') return;

    if (input.kind === 'reset') {
      this.#phase = 'idle';
      this.#deadlineTick = null;
      this.#scores[0] = 0;
      this.#scores[1] = 0;
      this.#outcome = null;
    } else if (this.#phase === 'running') {
      const total = this.#scores[input.side] + input.amount;
      if (Number.isSafeInteger(total)) this.#scores[input.side] = total;
    }
  }

  readback(): MatchReadback {
    return {
      tick: this.#tick,
      session: this.#session,
      phase: this.#phase,
      deadlineTick: this.#deadlineTick,
      remainingTicks: this.#phase === 'running' ? this.#deadlineTick! - this.#tick : 0,
      scores: [this.#scores[0], this.#scores[1]],
      outcome: this.#outcome,
    };
  }
}
