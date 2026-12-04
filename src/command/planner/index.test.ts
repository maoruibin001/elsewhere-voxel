import assert from 'node:assert/strict';
import test from 'node:test';
import { PlannerService } from '../../contracts/services/planner.ts';
import { bootstrap } from '../../kernel/index.ts';
import { module } from './index.ts';

test('planner service registers before any HTTP request and validates the eventual route', async t => {
  const expected = {
    ok: true, requestId: 'plan-1',
    route: { kind: 'codex', provider: 'openai', model: 'fixture', threadId: 'thread-1', turnId: 'turn-1' },
    result: { kind: 'command', command: { type: 'build' } },
  };
  const fetchStub = t.mock.method(globalThis, 'fetch', async (resource: string, init?: RequestInit) => {
    if (resource === '/api/model-plan/status') {
      return Response.json({ configured: true, provider: 'openai', model: 'fixture' });
    }
    assert.equal(resource, '/api/model-plan');
    assert.equal(init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(init?.body)), { requestId: 'plan-1', input: '造个小屋' });
    return Response.json(expected);
  });
  const app = await bootstrap([module]);
  t.after(() => app.dispose());
  assert.equal(fetchStub.mock.callCount(), 0);
  const service = app.read(PlannerService);
  assert.deepEqual(await service.status(), { configured: true, provider: 'openai', model: 'fixture' });
  assert.deepEqual(await service.plan('plan-1', '造个小屋'), expected);
});

test('planner service passes its public optional cancellation signal to a legacy-result request', async t => {
  const controller = new AbortController();
  let transportSignal: AbortSignal | null | undefined;
  const fetchStub = t.mock.method(globalThis, 'fetch', async (resource: string, init: RequestInit) => {
    assert.equal(resource, '/api/model-plan');
    assert.deepEqual(JSON.parse(String(init.body)), { requestId: 'cancel-1', input: '造个小屋' });
    transportSignal = init.signal;
    assert.equal(transportSignal?.aborted, false);
    controller.abort();
    transportSignal?.throwIfAborted();
    return Response.json({});
  });
  const app = await bootstrap([module]);
  t.after(() => app.dispose());
  assert.deepEqual(await app.read(PlannerService).plan('cancel-1', '造个小屋', { signal: controller.signal }), {
    ok: false, requestId: 'cancel-1', code: 'MODEL_PLAN_CANCELLED', message: '已取消本次模型规划。',
  });
  assert.equal(transportSignal?.aborted, true);
  assert.equal(fetchStub.mock.callCount(), 1);
});
