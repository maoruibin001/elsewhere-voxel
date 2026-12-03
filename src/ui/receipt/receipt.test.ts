import assert from 'node:assert/strict';
import test from 'node:test';
import { projectReceiptViewModel } from './internal/view-model.ts';

test('dark receipt view model tracks stages and Esc skip hint', () => {
  const vm = projectReceiptViewModel({
    requestId: 'r-1',
    status: 'growing',
    entities: [],
  });
  assert.equal(vm.theme, 'dark');
  assert.equal(vm.showEscSkipHint, true);
  assert.deepEqual(vm.stagesCompleted, ['received', 'bounds', 'growing']);
});
