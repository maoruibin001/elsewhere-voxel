import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleDef } from '../../contracts/kernel.ts';
import { bootstrap, hashWorldState } from '../../kernel/index.ts';
import { module } from './index.ts';
import { FixedMatch, MATCH_INPUT_CAPACITY } from './internal/fixed-match.ts';
import { scheduleMatch } from './internal/match-system.ts';
import type { MatchInput } from './types.ts';

const log: readonly MatchInput[] = [
  { kind: 'score', session: 1, tick: 1, side: 0, points: 4 },
  { kind: 'start', session: 1, tick: 1, durationTicks: 3 },
  { kind: 'score', session: 1, tick: 1, side: 0, points: 2 },
  { kind: 'start', session: 2, tick: 2, durationTicks: 5 },
  { kind: 'score', session: 2, tick: 2, side: 1, points: 9 },
  { kind: 'reset', session: 2, tick: 2 },
  { kind: 'score', session: 1, tick: 3, side: 1, points: 2 },
  { kind: 'score', session: 1, tick: 4, side: 1, points: 1 },
  { kind: 'reset', session: 1, tick: 5 },
  { kind: 'start', session: 1, tick: 5, durationTicks: 2 },
  { kind: 'start', session: 2, tick: 5, durationTicks: 2 },
  { kind: 'score', session: 2, tick: 5, side: 1, points: 3 },
  { kind: 'score', session: 1, tick: 6, side: 0, points: 5 },
  { kind: 'score', session: 2, tick: 7, side: 0, points: 5 },
];

test('replays the same ordered input through rules and produces identical per-tick hashes', async () => {
  async function replay(reverse: boolean) {
    const match = new FixedMatch();
    const recorded: ReturnType<FixedMatch['readback']>[] = [];
    const consumer: ModuleDef = { id: 'arena-fixture', install: (ctx) => scheduleMatch(ctx, match) };
    const journal: ModuleDef = {
      id: 'journal-fixture',
      install(ctx) {
        let cursor = 0;
        ctx.schedule({ phase: 'input', id: 'feed-match', run({ simTick }) {
          while (log[cursor]?.tick === simTick) assert.equal(match.enqueue(log[cursor++]!), true);
        } });
        return ctx.schedule({ phase: 'record', id: 'record-match', run() { recorded.push(match.readback()); } });
      },
    };
    const host = await bootstrap(reverse ? [journal, consumer] : [consumer, journal]);
    try {
      host.stepTo(8);
      const hashes = await Promise.all(recorded.map(({ scores, ...snapshot }) =>
        hashWorldState({ ...snapshot, scores: [scores[0], scores[1]] }, 0)));
      return { recorded, hashes };
    } finally {
      host.dispose();
    }
  }

  const first = await replay(false);
  assert.deepEqual(first, await replay(true));
  assert.equal(first.hashes.length, 8);
  assert.equal(new Set(first.hashes).size, 8);
  assert.deepEqual(first.recorded, [
    { tick: 1, session: 1, phase: 'running', deadlineTick: 4, remainingTicks: 3, scores: [2, 0], outcome: null },
    { tick: 2, session: 1, phase: 'running', deadlineTick: 4, remainingTicks: 2, scores: [2, 0], outcome: null },
    { tick: 3, session: 1, phase: 'running', deadlineTick: 4, remainingTicks: 1, scores: [2, 2], outcome: null },
    { tick: 4, session: 1, phase: 'expired', deadlineTick: 4, remainingTicks: 0, scores: [2, 2], outcome: 'tie' },
    { tick: 5, session: 2, phase: 'running', deadlineTick: 7, remainingTicks: 2, scores: [0, 3], outcome: null },
    { tick: 6, session: 2, phase: 'running', deadlineTick: 7, remainingTicks: 1, scores: [0, 3], outcome: null },
    { tick: 7, session: 2, phase: 'expired', deadlineTick: 7, remainingTicks: 0, scores: [0, 3], outcome: 1 },
    { tick: 8, session: 2, phase: 'expired', deadlineTick: 7, remainingTicks: 0, scores: [0, 3], outcome: 1 },
  ]);
});

test('rejects invalid addresses and quantities, and ignores a score that would overflow', () => {
  const match = new FixedMatch();
  const start = { kind: 'start', session: 1, tick: 1, durationTicks: 2 } as const;
  const score = { kind: 'score', session: 1, tick: 2, side: 0, points: 1 } as const;
  assert.equal(match.enqueue({ ...start, tick: 0 }), false);
  assert.equal(match.enqueue({ ...start, tick: 1.2 }), false);
  assert.equal(match.enqueue({ ...start, session: 0 }), false);
  assert.equal(match.enqueue({ ...start, durationTicks: 0 }), false);
  assert.equal(match.enqueue({ ...start, durationTicks: Number.MAX_SAFE_INTEGER }), false);
  assert.equal(match.enqueue({ ...score, side: 3 } as unknown as MatchInput), false);
  assert.equal(match.enqueue({ ...score, points: NaN }), false);
  assert.equal(match.enqueue({ ...score, points: -1 }), false);
  assert.equal(match.enqueue(start), true);
  assert.equal(match.enqueue({ ...score, points: Number.MAX_SAFE_INTEGER }), true);
  assert.equal(match.enqueue({ ...start, session: 2 }), false);
  assert.equal(match.enqueue(score), true);
  assert.throws(() => match.step(2), /consecutive fixed ticks/);
  match.step(1);
  assert.equal(match.enqueue(start), false);
  match.step(2);
  match.step(3);
  assert.deepEqual(match.readback().scores, [Number.MAX_SAFE_INTEGER, 0]);
  assert.equal(match.readback().outcome, 0);
});

test('bounds queued inputs, reuses capacity, and keeps input and readback snapshots independent', () => {
  const match = new FixedMatch();
  const start = { kind: 'start' as const, session: 1, tick: 1, durationTicks: 3 };
  const score = { kind: 'score' as const, session: 1, tick: 1, side: 0 as const, points: 1 };
  assert.equal(match.enqueue(start), true);
  start.durationTicks = 1;
  for (let count = 1; count < MATCH_INPUT_CAPACITY; count++) assert.equal(match.enqueue(score), true);
  assert.equal(match.enqueue(score), false);
  score.points = 3;
  match.step(1);
  const previous = match.readback();
  assert.deepEqual(previous.scores, [MATCH_INPUT_CAPACITY - 1, 0]);
  assert.equal(previous.deadlineTick, 4);
  assert.equal(match.enqueue({ ...score, tick: 2 }), true);
  assert.equal(match.enqueue({ kind: 'reset', session: 1, tick: 2 }), true);
  assert.equal(match.enqueue({ ...score, tick: 2 }), true);
  match.step(2);
  assert.deepEqual(match.readback(), {
    tick: 2, session: 1, phase: 'idle', deadlineTick: null, remainingTicks: 0, scores: [0, 0], outcome: null,
  });
  assert.deepEqual(previous.scores, [MATCH_INPUT_CAPACITY - 1, 0]);
});

test('arena manifest installs and runs its rules system without dependencies', async () => {
  const host = await bootstrap([module]);
  try {
    host.stepTo(2);
    assert.equal(host.simTick, 2);
    assert.match(host.telemetry.exportJson(), /fixed:arena-match/);
  } finally {
    host.dispose();
  }
});
