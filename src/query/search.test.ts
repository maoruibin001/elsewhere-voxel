import assert from 'node:assert/strict';
import test from 'node:test';
import { EntityQueryService, type EntityQueryFailure, type EntityQueryPage } from '../contracts/services/entity-query.ts';
import type { WorldEntityRow, WorldEntitySnapshot } from '../contracts/services/world-entities.ts';
import { WorldEntityViewService } from '../contracts/services/world-entities.ts';
import type { Vec3 } from '../contracts/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';
import { createEntitySearch } from './internal/search.ts';

const worldId = 'slot-a';
const parent = { worldId, entityId: 'structure-1' };

function wall(partId: string, x: number, changes: Partial<WorldEntityRow> = {}): WorldEntityRow {
  return {
    ref: { ...parent, partId }, parent, source: 'structure', name: partId, aliases: [], areas: ['courtyard'],
    origin: [x, 0, 0], bounds: { min: [x, -1, -1], max: [x + 1, 2, 1] }, role: 'wall', relations: [], ...changes,
  };
}

const wallTie = wall('a-tie', -4, { aliases: ['北墙', 'North Wall'], relations: [{ kind: 'bounds', target: parent }] });
const wallUnknown = wall('d-unlocated', 7, { origin: null, bounds: null });
const rows = [wall('b-tie', 4), wallUnknown, wall('z-near', 1), wallTie,
  wall('other-room', 0, { areas: ['interior'] }), wall('unbound', 0, { role: null, name: '庭院围墙' })];
const origin: Vec3 = [0, 0, 0];

function fixture(entities: readonly WorldEntityRow[] = rows): WorldEntitySnapshot {
  return { worldId, sessionEpoch: 1, worldRevision: 1, viewRevision: 1,
    simTick: 0, admittedTick: 1, entities,
    coverage: { houseRoots: 0, structureRoots: 1, observedParts: entities.length, rootsWithUnknownBounds: 0 } };
}

function page(result: EntityQueryFailure | EntityQueryPage): EntityQueryPage {
  if (result.status !== 'ok') assert.fail(result.message);
  return result;
}

const parts = (page: EntityQueryPage) => page.entries.map(({ entity }) => entity.ref.partId);

test('observed role and area aliases resolve across exact intersections; ties, unknown positions and pages are stable', async () => {
  const runtime = await bootstrap([{ id: 'query-test-world', provides: [WorldEntityViewService], install(ctx) {
    ctx.provide(WorldEntityViewService, { read: () => view });
  } }, module]);
  try {
    const query = runtime.read(EntityQueryService);
    const first = page(query.begin({ filters: { role: '墙体', area: '院内' }, order: 'distance', originMeters: origin, limit: 2 }));
    assert.deepEqual(parts(first), ['z-near', 'a-tie']);
    assert.deepEqual(first.entries.map(row => row.distanceMeters), [1, 4]);
    assert.equal(first.total, 4);
    assert.ok(first.nextCursor);
    const second = page(query.page(first.nextCursor));
    assert.deepEqual(parts(second), ['b-tie', 'd-unlocated']);
    assert.deepEqual(second.entries.map(row => row.distanceMeters), [4, null]);
    assert.deepEqual(query.page(first.nextCursor), second);
    assert.ok(second.previousCursor);
    assert.deepEqual(query.page(second.previousCursor), first);
    assert.equal(second.nextCursor, null);
    assert.deepEqual(parts(page(query.begin({ filters: { name: 'Ｎｏｒｔｈ  WALL', parent, relation: { kind: 'BOUNDS', target: parent } } }))), ['a-tie']);
    assert.deepEqual(query.select(wallTie.ref, first.stamp), { status: 'ok', stamp: first.stamp, entity: wallTie });
  } finally {
    runtime.dispose();
  }
});
const view = fixture();

test('changes to bindings, slot epoch, durable revision or view availability invalidate existing selections and cursors', () => {
  let view: WorldEntitySnapshot | null = fixture();
  const query = createEntitySearch({ read: () => view });
  const first = page(query.begin({ limit: 2 }));
  assert.ok(first.nextCursor);
  const updated = { ...wallTie, name: '改名后的北墙' };
  view = { ...view, viewRevision: 2, entities: [updated, ...rows.filter(row => row !== wallTie)] };
  assert.equal(query.page(first.nextCursor).status, 'resync-required');
  assert.equal(query.select(wallTie.ref, first.stamp).status, 'resync-required');
  const second = page(query.begin({ filters: { name: updated.name }, limit: 1 }));
  assert.deepEqual(second.entries.map(entry => entry.entity.ref), [wallTie.ref]);
  assert.deepEqual(query.select(wallTie.ref, second.stamp), { status: 'ok', stamp: second.stamp, entity: updated });
  view = { ...view, worldRevision: 2 };
  assert.equal(query.select(wallTie.ref, second.stamp).status, 'resync-required');
  view = { ...view, sessionEpoch: 2, worldId: 'slot-b', entities: [] };
  const third = page(query.begin({}));
  assert.equal(third.stamp.worldId, 'slot-b');
  assert.equal(query.select(wallTie.ref, third.stamp).status, 'invalid');
  assert.equal(third.total, 0);
  view = null;
  assert.equal(query.begin({}).status, 'no-view');
  assert.equal(query.select(wallTie.ref, third.stamp).status, 'resync-required');
});

test('spatial filters apply exact entity bounds even if two filters are disjoint and reject unavailable inputs', () => {
  const large = wall('large', 0, { bounds: { min: [0, 0, 0], max: [900, 20, 40] } });
  const view = fixture([large, ...rows]);
  let now = 50;
  const query = createEntitySearch({ read: () => view }, () => now);
  const result = query.begin({ filters: { bounds: { min: [899, 0, 0], max: [901, 3, 3] } }, originMeters: origin, radiusMeters: 0 });
  assert.deepEqual(parts(page(result)), ['large']);
  assert.deepEqual(parts(page(query.begin({ filters: { role: 'wall', area: 'courtyard' },
    originMeters: origin, radiusMeters: 1 }))), ['large', 'z-near']);
  assert.equal(query.begin({ order: 'distance' }).status, 'invalid');
  assert.equal(query.begin({ limit: 257 }).status, 'invalid');
  assert.equal(query.begin({ radiusMeters: -1, originMeters: origin }).status, 'invalid');
  assert.equal(query.begin({ originMeters: [Infinity, 0, 0] }).status, 'invalid');
  const first = page(query.begin({ limit: 2 }));
  assert.ok(first.nextCursor);
  now += 120_000;
  assert.equal(query.page(first.nextCursor).status, 'resync-required');
  assert.equal(query.page('q1.999999999').status, 'resync-required');
});
