import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleDef } from '../../contracts/kernel.ts';
import { Levels, LevelService, type LevelCatalogEntry, type LevelDef } from '../../contracts/services/levels.ts';
import { bootstrap } from '../../kernel/index.ts';
import { module } from './index.ts';

function fixture(id: string, revision: number) {
  return {
    schemaVersion: 1, id, revision, title: 'Catalog fixture',
    requires: ['rules@1', 'chunk-patch@1'], rules: ['cycle'], panels: ['stats'],
    spawn: { origin: [0, 1, 2], yawQuarter: 3 },
    setup: [{ type: 'fillBox', aabb: { min: [-1, -1, -1], max: [1, 1, 1] }, materialId: 'stone' }],
  } satisfies LevelDef;
}

function registrar(id: string, ...defs: readonly LevelDef[]): ModuleDef {
  return {
    id,
    install(ctx) {
      for (const def of defs) ctx.extend(Levels, `${def.id}@${def.revision}`, def);
    },
  };
}

const context = {
  worldRevision: 19, services: new Set(['chunk-patch@1', 'rules@1']), materials: new Set(['stone']),
  rules: new Set(['cycle']), panels: new Set(['stats']),
};

test('publishes the built-in scene through the kernel registry and public service', async () => {
  const host = await bootstrap([module], { clock: () => 0 });
  try {
    const levels = host.read(LevelService);
    const catalog = levels.list();
    assert.deepEqual(catalog.map(({ id }) => id), ['flood-lab', 'flood-town', 'gravel-court', 'red-cliff']);
    const court = catalog[2];
    assert.deepEqual(court, {
      id: 'gravel-court', revision: 1, schemaVersion: 1, title: '碎石庭院',
      requires: ['chunk-patch@1'], spawn: { origin: [0, 0, 2], yawQuarter: 2 }, rules: [], panels: [],
    });
    assert.deepEqual(levels.get(court.id, 1), { ok: true, level: court });
    const missing = levels.get(court.id, 2);
    assert.ok(!missing.ok);
    assert.equal(missing.code, 'NOT_FOUND');
    assert.match(missing.message, /gravel-court@2/);
    const ready = levels.prepare(court.id, 1, context);
    assert.ok(ready.ok);
    assert.equal(ready.worldRevision, 19);
    assert.equal(ready.patch?.ops.length, 5);
    assert.equal(ready.patch?.dependencies.worldRevision, 19);
    assert.equal(host.simTick, 0);
  } finally {
    host.dispose();
  }
});

test('observes registrations preceding and following the service and preserves old catalog snapshots', async () => {
  const before = registrar('a-scene', fixture('amber-terrace', 10));
  const after = registrar('z-scene', fixture('amber-terrace', 2));
  const source = fixture('cinder-hall', 1);
  const earlySnapshots: (readonly LevelCatalogEntry[])[] = [];
  const reader: ModuleDef = {
    id: 'x-reader',
    requires: [LevelService],
    install(ctx) {
      earlySnapshots.push(ctx.use(LevelService).list());
      ctx.extend(Levels, 'cinder-hall@1', source);
    },
  };
  const host = await bootstrap([after, reader, module, before], { clock: () => 0 });
  const reversed = await bootstrap([before, module, reader, after], { clock: () => 0 });
  try {
    const levels = host.read(LevelService);
    const latest = levels.list();
    for (const snapshot of earlySnapshots) {
      assert.deepEqual(snapshot.map(({ id, revision }) => [id, revision]), [
        ['amber-terrace', 10], ['flood-lab', 1], ['flood-town', 1], ['gravel-court', 1], ['red-cliff', 1],
      ]);
      assert.ok(Object.isFrozen(snapshot));
    }
    assert.deepEqual(latest.map(({ id, revision }) => [id, revision]), [
      ['amber-terrace', 2], ['amber-terrace', 10], ['cinder-hall', 1],
      ['flood-lab', 1], ['flood-town', 1], ['gravel-court', 1], ['red-cliff', 1],
    ]);
    assert.deepEqual(latest, reversed.read(LevelService).list());
    assert.ok(Object.isFrozen(latest));
    assert.ok(Object.isFrozen(latest[2]));
    assert.ok(Object.isFrozen(latest[2].spawn.origin));
    assert.ok(Object.isFrozen(latest[2].requires));
    assert.strictEqual(latest, levels.list());
    assert.throws(() => (latest[2].requires as string[]).push('bad@1'), TypeError);
    source.requires.push('unavailable@1');
    source.spawn.origin[0] = 42;
    const prepared = levels.prepare('cinder-hall', 1, context);
    assert.ok(prepared.ok);
    assert.strictEqual(prepared.level, latest[2]);
    assert.deepEqual(prepared.level.spawn.origin, [0, 1, 2]);
    assert.ok(Object.isFrozen(prepared.patch?.ops));
    assert.ok(Object.isFrozen(prepared.patch?.touchedChunks));
  } finally {
    host.dispose();
    reversed.dispose();
  }
});

test('reads exact revisions and returns structured preparation failures', async () => {
  const empty = { ...fixture('empty-yard', 4), setup: [] };
  const host = await bootstrap([module, registrar('test-levels', fixture('amber-terrace', 1), empty)]);
  try {
    const levels = host.read(LevelService);
    const cases = [
      [{ ...context, services: new Set(['rules@1', 'chunk-patch@2']) }, 'requires'],
      [{ ...context, materials: new Set<string>() }, 'materials'],
      [{ ...context, rules: new Set<string>() }, 'rules'],
      [{ ...context, panels: new Set<string>() }, 'panels'],
    ] as const;
    for (const [input, path] of cases) {
      const result = levels.prepare('amber-terrace', 1, input);
      assert.ok(!result.ok);
      assert.equal(result.code, 'MISSING_DEPENDENCY');
      assert.equal(result.path, path);
    }
    const stale = levels.prepare('amber-terrace', 2, context);
    assert.ok(!stale.ok);
    assert.equal(stale.code, 'NOT_FOUND');
    const invalid = levels.prepare('amber-terrace', 1, { ...context, worldRevision: -1 });
    assert.ok(!invalid.ok);
    assert.equal(invalid.code, 'INVALID_INPUT');
    assert.equal(invalid.path, 'worldRevision');
    const noTerrain = levels.prepare('empty-yard', 4, context);
    assert.ok(noTerrain.ok);
    assert.equal(noTerrain.worldRevision, 19);
    assert.equal(noTerrain.patch, null);
  } finally {
    host.dispose();
  }
});

test('rejects colliding registrations and a registry key aliased to a different revision', async () => {
  const duplicate = registrar('z-copy', fixture('gravel-court', 1));
  await assert.rejects(bootstrap([module, duplicate]), /Duplicate registration for levels@1: gravel-court@1/);
  const wrongKey: ModuleDef = {
    id: 'z-invalid',
    install: (ctx) => ctx.extend(Levels, 'shifted-id@2', fixture('shifted-id', 1)),
  };
  const host = await bootstrap([module, wrongKey]);
  try {
    const levels = host.read(LevelService);
    const result = levels.get('shifted-id', 2);
    assert.ok(!result.ok);
    assert.equal(result.code, 'INVALID_INPUT');
    assert.equal(result.path, 'catalog');
    assert.throws(() => levels.list(), /shifted-id@2/);
  } finally {
    host.dispose();
  }
});
