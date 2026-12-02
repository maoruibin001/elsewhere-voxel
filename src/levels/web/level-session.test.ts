import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleDef } from '../../contracts/kernel.ts';
import { LevelService, Levels, type LevelDef } from '../../contracts/services/levels.ts';
import { bootstrap } from '../../kernel/index.ts';
import type { createLevelSessions } from './internal/level-session.ts';
import { module } from './index.ts';

const context = {
  services: new Set(['chunk-patch@1']), materials: new Set(['stone']),
  rules: new Set<string>(), panels: new Set<string>(),
};
const grass = { id: 'prairie', revision: 1, slotId: 'default' } as const;
const court = (slotId: string) => ({ id: 'gravel-court', revision: 1, slotId });
const initial = { selection: grass, head: { slot: 'prairie', worldRevision: 7 } };
const legacyPrairie = {
  schemaVersion: 1, id: 'prairie', title: '草原', revision: 1,
  requires: [], rules: [], panels: [], spawn: { origin: [0, 0, 6], yawQuarter: 0 }, setup: [],
} satisfies LevelDef;

const prairie: ModuleDef = {
  id: 'prairie-fixture',
  install(ctx) { ctx.extend(Levels, 'prairie@1', legacyPrairie); },
};

type Runtime = Awaited<ReturnType<typeof bootstrap>>;
type Session = ReturnType<ReturnType<typeof createLevelSessions>['createSession']>;

function sessions(runtime: Runtime) {
  const levels = runtime.read(LevelService);
  assert.ok('createSession' in levels && typeof levels.createSession === 'function');
  return levels as typeof levels & Pick<ReturnType<typeof createLevelSessions>, 'createSession'>;
}

function prepare(session: Session, slotId: string) {
  const prepared = session.prepare(court(slotId), context);
  if (!prepared.ok) assert.fail(prepared.message);
  return prepared.candidate;
}

test('a switch stages cold geometry and publishes only in fixed admit, preserving two slots on the same revision', async () => {
  const observed: [phase: string, tick: number, slot?: string][] = [];
  let session: Session;
  const collector: ModuleDef = {
    id: 'switch-phase-fixture',
    requires: [LevelService],
    install(ctx) {
      ctx.schedule({ id: 'read-before-switch', phase: 'growth', run({ simTick }) {
        observed.push(['growth', simTick, session.active()?.storageSlot]);
      } });
      ctx.schedule({ id: 'read-after-switch', phase: 'post', run({ simTick }) {
        observed.push(['post', simTick, session.active()?.storageSlot]);
      } });
    },
  };
  const kernel = await bootstrap([collector, prairie, module], { clock: () => 0 });
  try {
    session = sessions(kernel).createSession(initial);
    const primary = prepare(session, 'slot-A');
    const slotA = 'level:gravel-court@1:slot-A';
    const slotB = 'level:gravel-court@1:slot-B';
    assert.equal(primary.target.storageSlot, slotA);
    assert.equal(primary.initialTerrain?.ops.length, 5);
    assert.equal(primary.initialTerrain?.dependencies.worldRevision, 0);
    assert.ok(Object.isFrozen(primary));
    assert.ok(Object.isFrozen(primary.target));
    const first = session.queue(primary, { slot: slotA, worldRevision: 23 }, simTick => {
      observed.push(['publish', simTick, session.active()?.storageSlot]);
      return true;
    });
    assert.equal(kernel.simTick, 0);
    assert.equal(session.active()?.storageSlot, 'prairie');
    kernel.stepTo(1);
    const receiptA = await first;
    assert.ok(receiptA.ok);
    assert.equal(receiptA.admittedTick, 1);
    assert.equal(receiptA.worldRevision, 23);
    assert.equal(receiptA.previous?.storageSlot, 'prairie');

    const secondary = prepare(session, 'slot-B');
    assert.equal(secondary.target.storageSlot, slotB);
    assert.deepEqual(secondary.initialTerrain, primary.initialTerrain);
    const wrongHead = await session.queue(secondary, { slot: slotA, worldRevision: 23 }, () => assert.fail('wrong slot published'));
    assert.ok(!wrongHead.ok);
    assert.equal(wrongHead.code, 'INVALID_HEAD');
    const second = session.queue(secondary, { slot: slotB, worldRevision: 0 }, simTick => {
      observed.push(['publish', simTick, session.active()?.storageSlot]);
      return true;
    });
    kernel.stepTo(2);
    const receiptB = await second;
    assert.ok(receiptB.ok);
    assert.equal(receiptB.worldRevision, 0);
    assert.equal(receiptB.previous?.storageSlot, slotA);
    assert.equal(receiptB.active.storageSlot, slotB);
    assert.deepEqual(observed, [
      ['growth', 1, 'prairie'], ['publish', 1, 'prairie'], ['post', 1, slotA],
      ['growth', 2, slotA], ['publish', 2, slotA], ['post', 2, slotB],
    ]);
  } finally {
    kernel.dispose();
  }
});

test('superseded tickets, forged copies and duplicate queues cannot apply a candidate', async () => {
  const kernel = await bootstrap([module, prairie], { clock: () => 0 });
  try {
    const session = sessions(kernel).createSession(initial);
    const obsolete = prepare(session, 'slot-A');
    const first = session.queue(obsolete, { slot: obsolete.target.storageSlot, worldRevision: 4 }, () => assert.fail('superseded assignment'));
    const replacement = prepare(session, 'slot-B');
    const cancellation = await first;
    assert.ok(!cancellation.ok);
    assert.equal(cancellation.code, 'CANCELLED');

    const check = { slot: replacement.target.storageSlot, worldRevision: 6 };
    const fake = await session.queue({ ...replacement }, check, () => assert.fail('forged assignment'));
    assert.ok(!fake.ok);
    assert.equal(fake.code, 'STALE_CANDIDATE');
    const queued = session.queue(replacement, check, () => true);
    const duplicate = await session.queue(replacement, check, () => assert.fail('duplicate assignment'));
    assert.ok(!duplicate.ok);
    assert.equal(duplicate.code, 'ALREADY_QUEUED');
    assert.equal(session.cancel(replacement), true);
    assert.equal(session.cancel(replacement), false);
    assert.equal(session.active()?.storageSlot, 'prairie');
    kernel.stepTo(1);
    const settled = await queued;
    assert.ok(!settled.ok);
    assert.equal(settled.code, 'CANCELLED');
    assert.equal(session.active()?.storageSlot, 'prairie');
  } finally {
    kernel.dispose();
  }
});

test('native refusal, thrown publication and runtime disposal leave the prior selection coherent', async () => {
  const kernel = await bootstrap([prairie, module], { clock: () => 0 });
  try {
    const service = sessions(kernel);
    const session = service.createSession(initial);
    for (const [slot, publish] of [
      ['rejected', () => false], ['throwing', () => { throw new Error('diagnostic fake rejection'); }],
    ] as const) {
      const candidate = prepare(session, slot);
      const queued = session.queue(candidate, { slot: candidate.target.storageSlot, worldRevision: 0 }, publish);
      kernel.stepTo(kernel.simTick + 1);
      const outcome = await queued;
      assert.ok(!outcome.ok);
      assert.equal(outcome.code, 'PUBLISH_REJECTED');
      assert.equal(session.active()?.storageSlot, 'prairie');
    }
    const next = prepare(session, 'unused');
    const closing = session.queue(next, { slot: next.target.storageSlot, worldRevision: 0 }, () => assert.fail('closed assignment'));
    kernel.dispose();
    const receipt = await closing;
    assert.ok(!receipt.ok);
    assert.equal(receipt.code, 'SESSION_CLOSED');
    assert.equal(session.active(), null);
    assert.throws(() => service.createSession(), /关卡会话/);
  } finally {
    kernel.dispose();
  }
});

test('an exact original slot remains available across sessions without accepting invalid heads or missing dependencies', async () => {
  const kernel = await bootstrap([module, prairie], { clock: () => 0 });
  try {
    const service = sessions(kernel);
    assert.throws(() => service.createSession({ ...initial, head: { slot: 'other', worldRevision: 7 } }), /存档头/);
    const session = service.createSession(initial);
    assert.throws(() => service.createSession(), /关卡会话/);
    const same = session.prepare(grass, context);
    assert.ok(!same.ok);
    assert.equal(same.code, 'SAME_SESSION');
    const invalid = session.prepare(court('slot:alias'), context);
    assert.ok(!invalid.ok);
    assert.equal(invalid.code, 'INVALID_INPUT');
    const missing = session.prepare({ ...court('other'), revision: 400 }, context);
    assert.ok(!missing.ok);
    assert.equal(missing.code, 'NOT_FOUND');
    const dependency = session.prepare(court('other'), { ...context, services: new Set() });
    assert.ok(!dependency.ok);
    assert.equal(dependency.code, 'MISSING_DEPENDENCY');
    session.close();
    const fresh = service.createSession();
    assert.equal(fresh.active(), null);
    const legacy = fresh.prepare(grass, context);
    assert.ok(legacy.ok);
    assert.equal(legacy.candidate.target.storageSlot, 'prairie');
    assert.equal(legacy.candidate.initialTerrain, null);
  } finally {
    kernel.dispose();
  }
});
