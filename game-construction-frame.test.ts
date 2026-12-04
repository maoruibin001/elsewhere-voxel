import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FrameReceipt, Renderer } from '@forgeax/engine/render';
import { finishConstructionPresentation, trackVisibleConstructionParts } from './game-construction-host.ts';
import { drawReadyFrame } from './runtime/ready-render-frame.ts';

const bounds = { min: [0, 0, 0], max: [2, 8, 2] } as const;

test('only a nonempty clipped solid is eligible for the first construction frame', () => {
  const suspended = { moduleId: 'beam', bounds, progress: 0, startTick: 5, finishTick: 9 };
  const visible = trackVisibleConstructionParts({ modules: [suspended] }, [{
    moduleId: 'beam', occupiedLocalCells: [{ min: [0, 4, 0], max: [2, 8, 2] }],
  }]);
  assert.equal(visible(), false);
  suspended.progress = 0.5;
  assert.equal(visible(), false, 'Touching the bottom plane has zero volume');
  suspended.progress = 0.75;
  assert.equal(visible(), true);
  assert.equal(trackVisibleConstructionParts({ modules: [suspended] }, [])(), false);
});

test('slow pending draw retains a lease until the actual ready receipt', async () => {
  const preparation = Promise.withResolvers<{ ok: true }>();
  const gpu = Promise.withResolvers<{ ok: true }>();
  const receipts = [
    { frameId: 70, presentation: 'pending', completed: Promise.resolve({ ok: true }), preparationCompleted: preparation.promise },
    { frameId: 71, presentation: 'ready', completed: gpu.promise },
  ];
  let submissions = 0;
  const renderer = { draw: () => ({ ok: true, value: receipts[submissions++] as FrameReceipt }) } as unknown as Renderer;
  const construction = { handle: { skipped: false }, firstVisiblePartsFrameId: undefined as number | undefined,
    paint: undefined as Promise<void> | undefined };
  construction.paint = drawReadyFrame(renderer, {} as Parameters<Renderer['draw']>[0]).then(frame => {
    construction.firstVisiblePartsFrameId = frame.frameId;
  }).finally(() => { construction.paint = undefined; });
  let leaseOpen = true;
  const finished = finishConstructionPresentation(construction, () => assert.fail('An in-flight parts frame owns the lease'),
    () => leaseOpen).then(() => { leaseOpen = false; });
  assert.equal(submissions, 1);
  assert.equal(leaseOpen, true);
  preparation.resolve({ ok: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(submissions, 2);
  assert.equal(construction.firstVisiblePartsFrameId, undefined);
  assert.equal(leaseOpen, true);
  gpu.resolve({ ok: true });
  await finished;
  assert.equal(construction.firstVisiblePartsFrameId, 71);
  assert.equal(leaseOpen, false);
});

test('an outline still in flight is followed by one actual catch-up projection', async () => {
  const outline = Promise.withResolvers<void>();
  const parts = Promise.withResolvers<void>();
  const construction = {
    handle: { skipped: false }, firstVisiblePartsFrameId: undefined as number | undefined,
    paint: outline.promise.finally(() => { construction.paint = undefined; }) as Promise<void> | undefined,
  };
  let submissions = 0;
  const finished = finishConstructionPresentation(construction, () => {
    submissions++;
    construction.paint = parts.promise.then(() => { construction.firstVisiblePartsFrameId = 96; });
  }, () => true);
  assert.equal(submissions, 0);
  outline.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(submissions, 1);
  assert.equal(construction.firstVisiblePartsFrameId, undefined);
  parts.resolve();
  await finished;
  assert.equal(construction.firstVisiblePartsFrameId, 96);
});

test('skip and cancellation avoid further draws, and an absent receipt fails closed', async () => {
  await finishConstructionPresentation({ handle: { skipped: true } }, () => assert.fail('skip'), () => true);
  await finishConstructionPresentation({ handle: { skipped: false } }, () => assert.fail('inactive'), () => false);
  await assert.rejects(finishConstructionPresentation({ handle: { skipped: false } }, () => {}, () => true),
    /施工构件未出现在绘制回执/);
});

test('GPU failure propagates without retrying or recording invented elapsed time', async () => {
  const failure = new Error('Renderer did not present a ready frame');
  await assert.rejects(finishConstructionPresentation({ handle: { skipped: false }, error: failure },
    () => assert.fail('draw after an error'), () => true), error => error === failure);
});
