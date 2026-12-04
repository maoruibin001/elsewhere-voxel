import assert from 'node:assert/strict';
import test from 'node:test';
import { createEntityTagChangeStreamService } from './internal/change-stream.ts';

test('QS-04 synchronizes semantic tags across two clients, detects stale cursors, and rolls back on undo', () => {
  const stream = createEntityTagChangeStreamService();
  stream.openSession('prairie', 2, 0);

  const wallRef = { worldId: 'prairie', entityId: 'wall-north' };
  stream.setTags(wallRef, ['承重墙', '庭院'], 1, 10, '北侧院墙');

  const clientA = stream.poll(null, 10);
  const clientB = stream.poll(null, 10);
  assert.equal(clientA.status, 'ok');
  assert.equal(clientB.status, 'ok');
  if (clientA.status === 'ok' && clientB.status === 'ok') {
    assert.deepEqual(clientA.events, clientB.events);
    assert.equal(stream.findByTag('承重墙').length, 1);

    stream.setTags(wallRef, ['待拆'], 2, 20);
    assert.equal(stream.findByTag('待拆').length, 1);

    // Undo back to revision 1 reverts '待拆' tag and emits undo-reverted event
    stream.recordUndo(1, 3, 30, [wallRef]);
    assert.equal(stream.findByTag('待拆').length, 0);
    assert.equal(stream.findByTag('承重墙').length, 1);

    const deltaA = stream.poll(clientA.nextCursor, 10);
    assert.equal(deltaA.status, 'ok');
    if (deltaA.status === 'ok') {
      assert.equal(deltaA.events.at(-1)?.kind, 'undo-reverted');
    }
  }

  // Reconnect with stale sessionEpoch cursor returns resync-required
  const stale = stream.poll('cur:prairie:1:1', 10);
  assert.equal(stale.status, 'resync-required');
});
