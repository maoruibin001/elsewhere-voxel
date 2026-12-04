import assert from 'node:assert/strict';
import test from 'node:test';
import { readClientMessage, readDiscovery, readHostMessage, readSnapshot, readTurnRequest } from './internal/protocol.ts';

const scope = { slot: 'level:gravel-court@1:A', writerEpoch: 2, worldRevision: 5 };
const requestId = '5784d111-67cc-48ef-a774-2ea39469888b';
const session = { host: 'db46e351-8f46-4bd9-9182-138ade7ef16c', token: 'c16eaf64-0d3e-4969-a5d5-ad9933f8500b' };

test('shared discovery accepts a reader notification and no command', () => {
  const peer = '909f99b6-b8e2-4697-a91d-c25bc3b7ddec';
  assert.equal(readDiscovery({ v: 1, kind: 'hello', peer }), peer);
  assert.equal(readDiscovery({ v: 1, kind: 'submit', peer, input: '造屋' }), undefined);
  assert.equal(readDiscovery({ v: 2, kind: 'hello', peer }), undefined);
});

test('only a bounded scoped text command is returned from browser inputs', () => {
  const packet = { v: 1, kind: 'submit', session, scope, requestId, input: ' 将小屋加一层 ' };
  assert.deepEqual(readClientMessage({ ...packet, world: { forcedState: true } }), { kind: 'submit', session, scope, requestId, input: '将小屋加一层' });
  assert.equal(readClientMessage({ ...packet, scope: { ...scope, writerEpoch: 0 } }), undefined);
  assert.equal(readClientMessage({ ...packet, scope: { ...scope, worldRevision: Infinity } }), undefined);
  assert.equal(readClientMessage({ ...packet, session: { ...session, token: 'none' } }), undefined);
  assert.equal(readClientMessage({ ...packet, input: '栋'.repeat(141) }), undefined);
  assert.equal(readTurnRequest({ ...packet, requestId: '../../other' }), undefined);
});

test('browser snapshots and replies expose only the allowed read-only projection', () => {
  const messages = [{ kind: 'assistant', text: '已经建好小屋。' }];
  const snapshot = { ...scope, title: '碎石庭院', messages };
  assert.deepEqual(readSnapshot({ ...snapshot, hiddenFields: true }), snapshot);
  assert.equal(readSnapshot({ ...snapshot, messages: new Array(33).fill(messages[0]) }), undefined);
  const receipt = { status: 'committed', worldRevision: 6, entityId: 'house-1', message: '已加层。' };
  assert.deepEqual(readHostMessage({ v: 1, kind: 'receipt', session, requestId, receipt }), {
    kind: 'receipt', session, requestId, receipt,
  });
  assert.equal(readHostMessage({ v: 1, kind: 'receipt', session, requestId, receipt: { ...receipt, status: 'write-raw' } }), undefined);
});
