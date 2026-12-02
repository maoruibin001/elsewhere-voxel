import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { StoreService, type EpisodePart } from '../contracts/services/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';

interface Request<T> {
  result?: T;
  error?: unknown;
  onsuccess?: () => void;
  onerror?: () => void;
}

function asyncRequest<T>(read: () => T): Request<T> {
  const request: Request<T> = {};
  queueMicrotask(() => {
    try { request.result = read(); }
    catch (error) {
      request.error = error;
      request.onerror?.();
      return;
    }
    request.onsuccess?.();
  });
  return request;
}

async function fixture(t: TestContext) {
  const files = new Map<string, Blob>();
  const attempts: string[] = [];
  const modes: string[] = [];
  let opens = 0;
  let aborts = 0;
  const db = {
    transaction(names: string[], mode: string, options?: { durability: string }) {
      assert.deepEqual(names, ['episodes']);
      if (mode === 'readwrite') assert.equal(options?.durability, 'strict');
      modes.push(mode);
      const pending = new Map<string, Blob>();
      let active = true;
      const transaction = {
        oncomplete: undefined as (() => void) | undefined,
        onabort: undefined as (() => void) | undefined,
        objectStore(name: string) {
          assert.equal(name, 'episodes');
          return {
            add(blob: Blob, key: [string, string]) {
              return asyncRequest(() => {
                const encoded = JSON.stringify(key);
                attempts.push(key[1]);
                if (key[1] === 'quota-fixture') throw new DOMException('quota fixture', 'QuotaExceededError');
                if (files.has(encoded) || pending.has(encoded)) throw new DOMException('existing key', 'ConstraintError');
                pending.set(encoded, blob);
              });
            },
            put(blob: Blob, key: [string, string]) {
              return asyncRequest(() => { pending.set(JSON.stringify(key), blob); });
            },
            get(key: [string, string]) {
              return asyncRequest(() => files.get(JSON.stringify(key)));
            },
          };
        },
        abort() {
          assert.ok(active);
          active = false;
          aborts++;
          queueMicrotask(() => transaction.onabort?.());
        },
      };
      setImmediate(() => {
        if (!active) return;
        active = false;
        for (const [key, blob] of pending) files.set(key, blob);
        transaction.oncomplete?.();
      });
      return transaction;
    },
    close() {},
  };
  const old = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open(name: string, version: number) {
        assert.equal(name, 'elsewhere-voxel-world');
        assert.equal(version, 2);
        opens++;
        return asyncRequest(() => db);
      },
    },
  });
  const runtime = await bootstrap([module]);
  t.after(() => {
    runtime.dispose();
    if (old) Object.defineProperty(globalThis, 'indexedDB', old);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  });
  return { store: runtime.read(StoreService), attempts, modes, get opens() { return opens; }, get aborts() { return aborts; } };
}

const part = (id: string, text: string) => ({ id, blob: new Blob([text]) });
const slot = 'prairie';

test('a group writes both blobs in one transaction and reads through the existing API', async t => {
  const { store, modes } = await fixture(t);
  const files = [part('sample.world.json', 'world'), part('sample.ewps', 'positions'), part('sample.empty', '')];
  const saving = store.saveEpisodeParts(slot, files);
  files[0]!.id = 'mutated';
  files[0]!.blob = new Blob(['mutated']);
  await saving;

  assert.deepEqual(modes, ['readwrite']);
  assert.equal(await (await store.loadEpisode(slot, 'sample.world.json'))?.text(), 'world');
  assert.equal(await (await store.loadEpisode(slot, 'sample.ewps'))?.text(), 'positions');
  assert.equal((await store.loadEpisode(slot, 'sample.empty'))?.size, 0);
  assert.equal(await store.loadEpisode('other-slot', 'sample.ewps'), null);
  assert.equal(await store.loadEpisode(slot, 'mutated'), null);
  await store.saveEpisode(slot, 'sample.ewps', new Blob(['old single-file API can overwrite']));
  assert.equal(await (await store.loadEpisode(slot, 'sample.ewps'))?.text(), 'old single-file API can overwrite');
});

test('preflighting an invalid group never opens IndexedDB', async t => {
  const f = await fixture(t);
  for (const files of [
    [],
    [part('same', 'a'), part('same', 'b')],
    [part('valid', 'a'), part('../bad', 'b')],
    [part('newline\n', 'bad')],
    [part('a'.repeat(129), 'bad')],
    [{ id: 'not-blob', blob: 'bad' }] as unknown as readonly EpisodePart[],
  ]) {
    await assert.rejects(f.store.saveEpisodeParts(slot, files), { code: 'INVALID_EPISODE_PART' });
  }
  await assert.rejects(f.store.saveEpisodeParts('', [part('valid', 'a')]), { code: 'INVALID_EPISODE_PART' });
  assert.equal(f.opens, 0);
});

test('a collision or late write failure aborts previously queued parts and preserves the old blob', async t => {
  const f = await fixture(t);
  await f.store.saveEpisode(slot, 'exists', new Blob(['old']));
  await assert.rejects(f.store.saveEpisodeParts(slot, [
    part('before-conflict', 'new'), part('exists', 'replacement'),
  ]), { code: 'EPISODE_PART_EXISTS' });
  assert.equal(await f.store.loadEpisode(slot, 'before-conflict'), null);
  assert.equal(await (await f.store.loadEpisode(slot, 'exists'))?.text(), 'old');
  await assert.rejects(f.store.saveEpisodeParts(slot, [
    part('before-quota', 'new'), part('quota-fixture', 'too big'),
  ]), { name: 'QuotaExceededError' });
  assert.equal(await f.store.loadEpisode(slot, 'before-quota'), null);
  assert.deepEqual(f.attempts, ['before-conflict', 'exists', 'before-quota', 'quota-fixture']);
  assert.equal(f.aborts, 2);
});
