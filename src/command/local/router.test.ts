import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleDef } from '../../contracts/kernel.ts';
import { ParserRules, RouterService } from '../../contracts/services/router.ts';
import { bootstrap } from '../../kernel/index.ts';
import { module } from './index.ts';

test('publishes the prairie rule and its local parser through the public tokens', async () => {
  const consumer: ModuleDef = {
    id: 'consumer',
    requires: [RouterService],
    install(ctx) {
      const router = ctx.use(RouterService);
      assert.deepEqual(ctx.registry(ParserRules).list().map(([key]) => key), ['prairie']);
      assert.deepEqual(router.parseLocal('　帮我造﹐一间小屋｡'), { type: 'build' });
      assert.deepEqual(router.parseLocal('把门刷成蓝色'), { type: 'paint-door', color: '#315ebf' });
      assert.equal(router.parseLocal('把那个入口挪到那边'), null);
      assert.equal(router.parseLocal('　？！'), null);
    },
  };

  const host = await bootstrap([consumer, module]);
  try {
    assert.deepEqual(host.moduleIds, ['local', 'consumer']);
  } finally {
    host.dispose();
  }
});

test('uses normalized input and the first matching registry key after another module extends the rules', async () => {
  const calls: { key: string; phrase: string }[] = [];
  const extension: ModuleDef = {
    id: 'extension',
    requires: [RouterService],
    install(ctx) {
      const router = ctx.use(RouterService);
      assert.equal(router.parseLocal('配方示例'), null);

      ctx.extend(ParserRules, 'z-later-match', {
        parse(phrase) {
          calls.push({ key: 'z-later-match', phrase });
          return phrase === '配方示例' ? { type: 'undo' } : null;
        },
      });
      ctx.extend(ParserRules, 'b-first-match', {
        parse(phrase) {
          calls.push({ key: 'b-first-match', phrase });
          return phrase === '配方示例' ? { type: 'add-floor' } : null;
        },
      });
      ctx.extend(ParserRules, 'a-unmatched', {
        parse(phrase) {
          calls.push({ key: 'a-unmatched', phrase });
          return null;
        },
      });
    },
  };

  const host = await bootstrap([extension, module]);
  try {
    const router = host.read(RouterService);
    assert.equal(router.parseLocal('　！｡\t'), null);
    assert.deepEqual(calls, []);
    assert.deepEqual(router.parseLocal('　配﹐方示例｡'), { type: 'add-floor' });
    assert.deepEqual(calls, [
      { key: 'a-unmatched', phrase: '配方示例' },
      { key: 'b-first-match', phrase: '配方示例' },
    ]);
  } finally {
    host.dispose();
  }
});
