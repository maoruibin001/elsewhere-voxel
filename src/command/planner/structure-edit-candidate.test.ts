import assert from 'node:assert/strict';
import test from 'node:test';
import { parseModelOutput, readModelWireFormat } from './protocol.ts';

const editContext = {
  objects: [{ ref: 'model-ref-1', label: '石架' }],
  anchors: [{ ref: 'anchor-ref-1', label: '入口' }],
};
const pose = { operation: 'pose', objectRef: 'model-ref-1', quarterTurns: 1, destination: null };
const modelEdit = (edit: unknown) => JSON.stringify({ action: 'edit', color: null, message: null, structure: null, edit });

test('edit parser keeps one opaque target through deletion, a turn and an explicit absolute move', () => {
  const moves = [
    { operation: 'delete', objectRef: 'model-ref-1' },
    pose,
    { ...pose, quarterTurns: 0, destination: { kind: 'absolute', positionMeters: [3.25, 0, -4] } },
  ];
  for (const edit of moves) assert.deepEqual(parseModelOutput(modelEdit(edit), { editContext }), { kind: 'edit', edit });
  assert.equal(parseModelOutput(modelEdit(pose), true), undefined);
});

test('edit parser rejects unknown references, host-owned metadata, empty edits and malformed poses', () => {
  const invalid = [
    { ...pose, objectRef: 'structure-1' },
    { ...pose, expectedRevision: 1 },
    { ...pose, quarterTurns: 0 },
    { ...pose, quarterTurns: 2 },
    { ...pose, destination: { kind: 'absolute', positionMeters: [0, 0] } },
    { ...pose, destination: { kind: 'absolute', positionMeters: [0, 0, 0], pivot: [1, 0, 0] } },
    { ...pose, destination: { kind: 'view-relative', anchorRef: 'model-ref-1', side: 'right', offsetMeters: 2 } },
    { ...pose, destination: { kind: 'view-relative', anchorRef: 'anchor-ref-1', side: 'forward', offsetMeters: 2 } },
    { ...pose, destination: { kind: 'view-relative', anchorRef: 'anchor-ref-1', side: 'right', offsetMeters: 0 } },
    { operation: 'delete', objectRef: 'model-ref-1', selectionToken: 'secret' },
  ];
  for (const edit of invalid) assert.equal(parseModelOutput(modelEdit(edit), { editContext }), undefined, JSON.stringify(edit));
});

test('edit options bind a bounded shortlist and reject data outside the negotiated request shape', () => {
  const accepts = 'structure-edit-v1';
  assert.deepEqual(readModelWireFormat(accepts, editContext), { editContext });
  assert.deepEqual(readModelWireFormat(accepts, undefined), {});
  assert.equal(readModelWireFormat('structure-v1', editContext), undefined);
  assert.equal(readModelWireFormat(accepts, { ...editContext, worldRevision: 2 }), undefined);
  assert.equal(readModelWireFormat(accepts, { ...editContext, objects: [...editContext.objects, ...editContext.objects] }), undefined);
  const oversized = Array.from({ length: 32 }, (_, i) => ({ ref: `ref-${i}`, label: '界'.repeat(40) }));
  assert.equal(readModelWireFormat(accepts, { objects: oversized, anchors: [] }), undefined);
});
