import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleDef } from '../contracts/kernel.ts';
import {
  WorldEntityViewPublisher, WorldEntityViewService, type PreparedWorldEntityView, type WorldEntityViewSource,
} from '../contracts/services/world-entities.ts';
import type { BrowserWorldState } from '../contracts/services/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';

const state: BrowserWorldState = {
  schemaVersion: 1, revision: 3, houses: [{ id: 'house-1', x: 2, z: -4, floors: 1, doorColor: '#000000' }],
  lastHouseId: 'house-1', undo: [], structureState: { schemaVersion: 1, structures: [{
    id: 'structure-3', houseUndoDepth: 0, pose: { pivotCells: [-2, 0, 7], yawQuarter: 1 },
    ops: [{ type: 'fillBox', materialId: 'stone', aabb: { min: [-4, 0, 6], max: [2, 4, 10] } }],
  }] },
};

function source(overrides: Partial<WorldEntityViewSource> = {}): WorldEntityViewSource {
  return { worldId: 'level:ridge@1:slot-a', sessionEpoch: 1, worldRevision: state.revision,
    simTick: 0, state, ...overrides };
}

function candidate(publisher: WorldEntityViewPublisher, value: WorldEntityViewSource) {
  const prepared = publisher.prepare(value);
  assert.ok(prepared.ok);
  return prepared.prepared;
}

test('publishes a real stored entity roster only from the fixed admit callback', async () => {
  let pending: PreparedWorldEntityView | undefined;
  let visibleInGrowth = true;
  const host: ModuleDef = {
    id: 'entity-view-host', requires: [WorldEntityViewPublisher, WorldEntityViewService],
    install(ctx) {
      const publisher = ctx.use(WorldEntityViewPublisher);
      const reader = ctx.use(WorldEntityViewService);
      ctx.schedule({ id: 'entity-view-grow', phase: 'growth', run() { visibleInGrowth = reader.read() !== null; } });
      ctx.schedule({ id: 'entity-view-admit', phase: 'admit', run({ simTick }) {
        if (pending) assert.ok(publisher.publish(pending, simTick));
        pending = undefined;
      } });
    },
  };
  const runtime = await bootstrap([host, module]);
  try {
    const writer = runtime.read(WorldEntityViewPublisher);
    const reader = runtime.read(WorldEntityViewService);
    pending = candidate(writer, source());
    assert.equal(reader.read(), null);
    runtime.stepTo(1);
    assert.equal(visibleInGrowth, false);
    const view = reader.read();
    assert.ok(view);
    assert.deepEqual(view.coverage, { houseRoots: 1, structureRoots: 1, observedParts: 0, rootsWithUnknownBounds: 1 });
    assert.deepEqual([view.worldRevision, view.simTick, view.admittedTick, view.viewRevision], [3, 0, 1, 1]);
    assert.deepEqual(view.entities.map(row => row.ref.entityId), ['house-1', 'structure-3']);
    assert.deepEqual(view.entities[0]?.origin, [2, 0, -4]);
    assert.equal(view.entities[0]?.bounds, null);
    assert.deepEqual(view.entities[1]?.origin, [-0.5, 0, 1.75]);
    assert.deepEqual(view.entities[1]?.bounds, { min: [-1, 0, 1.5], max: [0.5, 1, 2.5] });
    assert.equal('publish' in reader, false);
  } finally {
    runtime.dispose();
  }
});

test('observed parts and relations are detached and stable through a display-name update', async () => {
  const runtime = await bootstrap([module]);
  try {
    const writer = runtime.read(WorldEntityViewPublisher);
    const reader = runtime.read(WorldEntityViewService);
    const alias = ['入口墙'];
    const part = { ref: { entityId: 'house-1', partId: 'entry-wall' }, name: '门边墙', aliases: alias,
      role: 'wall', areas: ['院内'], origin: [2, 0, -4] as const,
      bounds: { min: [1, 0, -4] as const, max: [3, 1, -4] as const },
      relations: [{ kind: 'part-of', target: { entityId: 'house-1' } }],
    };
    const prepared = candidate(writer, source({ observations: [part] }));
    alias[0] = '调用侧修改';
    assert.ok(writer.publish(prepared, 2));
    const first = reader.read()!;
    const previousPart = first.entities[1]!;
    assert.deepEqual(previousPart.aliases, ['入口墙']);
    assert.equal(previousPart.parent?.entityId, 'house-1');
    assert.equal(previousPart.relations[0]?.target, previousPart.parent);
    assert.ok(Object.isFrozen(previousPart.bounds?.min) && Object.isFrozen(previousPart.ref) && Object.isFrozen(first.entities));

    const updatedState = { ...state, revision: 4 };
    const changed = candidate(writer, source({ state: updatedState, worldRevision: 4, simTick: 2,
      observations: [{ ...part, name: '东门侧墙' }] }));
    assert.equal(reader.read(), first);
    assert.ok(writer.publish(changed, 3));
    const renamed = reader.read()!;
    assert.equal(renamed.entities[1]?.name, '东门侧墙');
    assert.deepEqual(renamed.entities[1]?.ref, previousPart.ref);
    assert.equal(previousPart.name, '门边墙');
    assert.equal(first.admittedTick, 2);
    assert.equal(renamed.admittedTick, 3);
  } finally {
    runtime.dispose();
  }
});

test('stale, foreign, consumed and cleared views cannot overwrite current session identity', async () => {
  const first = await bootstrap([module]);
  const second = await bootstrap([module]);
  try {
    const writer = first.read(WorldEntityViewPublisher);
    const reader = first.read(WorldEntityViewService);
    const other = second.read(WorldEntityViewPublisher);
    const stale = candidate(writer, source());
    const newer = candidate(writer, source({ simTick: 2 }));
    assert.equal(other.publish(newer, 2), false);
    assert.equal(writer.publish(newer, 1), false);
    assert.ok(writer.publish(newer, 2));
    assert.equal(writer.publish(stale, 2), false);
    assert.equal(writer.publish(newer, 2), false);

    const previous = reader.read();
    const empty: BrowserWorldState = { schemaVersion: 1, revision: 0, houses: [], lastHouseId: null, undo: [] };
    const switchSource = source({ state: empty, worldId: 'level:ridge@1:slot-b', worldRevision: 0, simTick: 3 });
    const next = candidate(writer, switchSource);
    assert.equal(reader.read(), previous);
    assert.ok(writer.publish(next, 4));
    assert.deepEqual(reader.read()?.entities, []);
    assert.notEqual(reader.read()?.worldId, previous?.worldId);
    const beforeExit = candidate(writer, switchSource);
    writer.clear();
    assert.equal(reader.read(), null);
    assert.equal(writer.publish(beforeExit, 5), false);
  } finally {
    first.dispose();
    second.dispose();
  }
});

test('invalid entity data and inconsistent provenance leave committed observations readable', async () => {
  const runtime = await bootstrap([module]);
  try {
    const writer = runtime.read(WorldEntityViewPublisher);
    const reader = runtime.read(WorldEntityViewService);
    assert.ok(writer.publish(candidate(writer, source({ sessionEpoch: 2 })), 1));
    const previous = reader.read();
    const invalid = [
      source({ worldRevision: 1, sessionEpoch: 2 }),
      source({ sessionEpoch: 2, observations: [{ ref: { entityId: 'house-2', partId: 'wall' }, name: '墙' }] }),
      source({ sessionEpoch: 2, observations: [{ ref: { entityId: 'house-1' }, relations: [{
        kind: 'next-to', target: { entityId: 'house-2' },
      }] }] }),
      source({ sessionEpoch: 2, observations: [{ ref: { entityId: 'house-1' }, origin: [0, NaN, 0] }] }),
    ];
    for (const input of invalid) {
      const result = writer.prepare(input);
      assert.ok(!result.ok && result.reason === 'INVALID_INPUT');
      assert.equal(reader.read(), previous);
    }
    const stale = writer.prepare(source());
    assert.ok(!stale.ok && stale.reason === 'CONFLICT');
  } finally {
    runtime.dispose();
  }
});
