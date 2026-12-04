import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlayerTeleportReplayEvent } from '../../src/contracts/player-teleport-episode.ts';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import { collectReplayPlanning } from './replay-planning.ts';

const prompt = ' 现在把我送到小屋旁 🌱\r\n';
const rawOutput = ' \r\n{"action":"teleport","teleport":{"targetRef":"t1"}}\n';
const plan = (requestId: string) => ({ input: prompt, rawOutput,
  route: { kind: 'codex' as const, provider: 'openai' as const, model: 'loopback-fixture', threadId: 'local-thread', turnId: requestId } });
const actor = (requestId: string, simTick: number): PlayerTeleportReplayEvent => ({
  requestId, simTick, worldRevision: 2, centerMeters: [0, .5, 0], landedFeetMeters: [0, .5 - .49, 0],
  rotation: [0, 0, 0, 1], grounded: true, target: { worldId: 'prairie', entityId: 'house-1' }, planning: plan(requestId),
});
const durable = {
  kind: 'commit', sequence: 0, requestId: 'edit-1', admittedTick: 9, baseRevision: 1, worldRevision: 2,
  payload: { origin: 'fixture', receipt: { revision: 2 }, state: { schemaVersion: 1, revision: 2, houses: [], lastHouseId: null, undo: [] } },
  planning: plan('edit-1'),
} satisfies StoredWorldEpisode['transactions'][0];
const checkpoint = { kind: 'checkpoint', requestId: 'checkpoint-1', admittedTick: 9, sequence: 1, baseRevision: 2, worldRevision: 2,
  payload: { checkpoint: { name: 'dry', revision: 2 } } } satisfies StoredWorldEpisode['transactions'][0];

test('actor provenance is associated by exact request and absolute tick even when two requests contain identical text', () => {
  const older = actor('actor-1', 8), later = actor('actor-2', 9);
  const plans = collectReplayPlanning([durable, checkpoint], [older, later]);
  assert.deepEqual(plans.map(({ requestId, simTick }) => [requestId, simTick]), [['actor-1', 8], ['edit-1', undefined], ['actor-2', 9]]);
  assert.deepEqual(plans.filter(row => row.source === 'player-teleport').map(row => Buffer.from(row.prompt)), [Buffer.from(prompt), Buffer.from(prompt)]);
  assert.deepEqual(plans.filter(row => row.source === 'player-teleport').map(row => Buffer.from(row.output)), [Buffer.from(rawOutput), Buffer.from(rawOutput)]);
  assert.deepEqual(JSON.parse(plans[0]!.route), older.planning!.route);
  assert.deepEqual(JSON.parse(plans[2]!.route), later.planning!.route);
  const { planning: _discarded, ...plainActor } = older;
  assert.deepEqual(collectReplayPlanning([durable], [plainActor]), collectReplayPlanning([durable]));
});

test('an actor request cannot shadow a durable commit or a checkpoint even if they have no model provenance', () => {
  for (const transaction of [durable, checkpoint]) {
    assert.throws(() => collectReplayPlanning([transaction], [actor(transaction.requestId, 9)]), /conflicts with a durable world transaction/);
  }
});
