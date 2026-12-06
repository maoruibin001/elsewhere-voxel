import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateReadinessGuard, evaluateUiReadiness, isSceneReady, readPublishedWorldScope,
  type SceneReadinessSnapshot,
} from './scene-readiness.ts';

function baseSnapshot(overrides: Partial<SceneReadinessSnapshot> = {}): SceneReadinessSnapshot {
  return {
    running: true,
    hasStore: true,
    hasScene: true,
    hasFirstFrame: true,
    changing: false,
    switchingLevel: false,
    composerPending: false,
    reviewCaptureBusy: false,
    referenceImagesBlocked: false,
    route: 'local',
    modelSelectionNeeded: false,
    ...overrides,
  };
}

test('P0-READY: slow /doorway.meshbin + settings toggle / catalog refresh cannot enable Send before first real frame', () => {
  const heldDoorway = baseSnapshot({
    hasStore: true,
    hasScene: false,
    hasFirstFrame: false,
    route: 'local',
    modelSelectionNeeded: false,
  });

  assert.equal(isSceneReady(heldDoorway), false);
  const ui = evaluateUiReadiness(heldDoorway);
  assert.equal(ui.sceneReady, false);
  assert.equal(ui.fieldDisabled, true, 'input must stay disabled until first real frame');
  assert.equal(ui.sendDisabled, true, 'send must stay disabled even on local lane before first real frame');
  assert.equal(ui.commandRouteDisabled, false, 'legitimate lane toggle stays usable while loading');
  assert.equal(ui.worldActionsDisabled, true);
  assert.equal(ui.startupStatusMessage, '正在进入草原，请稍候…');

  assert.equal(readPublishedWorldScope({
    running: true,
    hasStore: true,
    hasScene: false,
    hasFirstFrame: false,
    slot: 'prairie',
    writerEpoch: 1,
    worldRevision: 0,
  }), null, 'published world scope must remain null before first real frame');

  const beforeFirstFrame = baseSnapshot({ hasScene: true, hasFirstFrame: false });
  assert.equal(evaluateUiReadiness(beforeFirstFrame).sendDisabled, true);

  for (const origin of ['text', 'voice', 'companion'] as const) {
    const guard = evaluateReadinessGuard(heldDoorway, origin);
    assert.equal(guard.ready, false);
    if (!guard.ready) {
      assert.equal(guard.reason, 'ENTERING_SCENE');
      assert.match(guard.message, /正在进入草原/);
      assert.doesNotMatch(guard.message, /buildAnchor|undefined|TypeError/i);
    }
  }
});

test('P0-READY: first real frame unlocks local build/structure submission without being blocked by catalog state', () => {
  const readyLocal = baseSnapshot({
    hasStore: true,
    hasScene: true,
    hasFirstFrame: true,
    route: 'local',
    modelSelectionNeeded: true,
  });
  const ui = evaluateUiReadiness(readyLocal);
  assert.equal(ui.sceneReady, true);
  assert.equal(ui.fieldDisabled, false);
  assert.equal(ui.sendDisabled, false, 'unrelated codex catalog failure must not block local lane');
  assert.equal(ui.worldActionsDisabled, false);
  assert.equal(ui.startupStatusMessage, '');
  assert.deepEqual(evaluateReadinessGuard(readyLocal, 'text'), { ready: true });
  assert.deepEqual(evaluateReadinessGuard(readyLocal, 'companion'), { ready: true });
});

test('P0-READY v2: dual-slot A -> B -> A publishes entityView/companion on new slot while keeping submit gated during switchingLevel', () => {
  // 1. Slot A ready (prairie, epoch 1, rev 1)
  const scopeA = readPublishedWorldScope({
    running: true, hasStore: true, hasScene: true, hasFirstFrame: true,
    slot: 'prairie', writerEpoch: 1, worldRevision: 1,
  });
  assert.deepEqual(scopeA, { slot: 'prairie', writerEpoch: 1, worldRevision: 1 });

  // 2. Switching A -> B: new scene B published (`gravel-A`, epoch 2, rev 0), switchingLevel still true before finally
  const switchingAfterPublish = baseSnapshot({ switchingLevel: true, changing: true });
  const scopeB = readPublishedWorldScope({
    running: true, hasStore: true, hasScene: true, hasFirstFrame: true,
    slot: 'gravel-A', writerEpoch: 2, worldRevision: 0,
  });
  assert.deepEqual(scopeB, { slot: 'gravel-A', writerEpoch: 2, worldRevision: 0 },
    'internal post-publish readback (updateEntityView / companionHost.publish) must observe newly published slot B');

  // Player & companion submissions MUST remain blocked while switchingLevel is true
  assert.equal(evaluateUiReadiness(switchingAfterPublish).sendDisabled, true);
  const textGuard = evaluateReadinessGuard(switchingAfterPublish, 'text');
  const companionGuard = evaluateReadinessGuard(switchingAfterPublish, 'companion');
  assert.equal(textGuard.ready, false);
  assert.equal(companionGuard.ready, false);
  if (!textGuard.ready) assert.equal(textGuard.reason, 'SWITCHING_LEVEL');
  if (!companionGuard.ready) assert.equal(companionGuard.reason, 'SWITCHING_LEVEL');

  // 3. Switch finishes: slot B ready; stale companion request from slot A must be rejected by scope mismatch
  const readyB = baseSnapshot({ switchingLevel: false, changing: false });
  assert.deepEqual(evaluateReadinessGuard(readyB, 'companion'), { ready: true });
  assert.notEqual(scopeB!.slot, scopeA!.slot, 'companion request carrying old slot A scope cannot match slot B');

  // 4. Switch B -> A: new scene A published (`prairie`, epoch 3, rev 1)
  const scopeAReturn = readPublishedWorldScope({
    running: true, hasStore: true, hasScene: true, hasFirstFrame: true,
    slot: 'prairie', writerEpoch: 3, worldRevision: 1,
  });
  assert.deepEqual(scopeAReturn, { slot: 'prairie', writerEpoch: 3, worldRevision: 1 });
  assert.notEqual(scopeAReturn!.writerEpoch, scopeA!.writerEpoch, 'returning to slot A advances writerEpoch');

  // 5. Failed / cancelled switch leaves previous valid scene intact and restores readiness on finally
  const afterCancel = baseSnapshot({ switchingLevel: false, changing: false });
  assert.equal(isSceneReady(afterCancel), true);
  assert.equal(evaluateUiReadiness(afterCancel).sendDisabled, false);
  assert.deepEqual(evaluateReadinessGuard(afterCancel, 'text'), { ready: true });
});

test('D6-READY: OCCUPIED queued lock state surfaces explicit queue prompt instead of entering-prairie hang', () => {
  const queued = baseSnapshot({
    hasStore: false,
    hasScene: false,
    hasFirstFrame: false,
    lockState: 'queued',
  });
  assert.equal(isSceneReady(queued), false);
  const ui = evaluateUiReadiness(queued);
  assert.equal(ui.sceneReady, false);
  assert.equal(ui.sendDisabled, true);
  assert.match(ui.startupStatusMessage, /排队等待/);
  assert.doesNotMatch(ui.startupStatusMessage, /正在进入草原/);
  for (const origin of ['text', 'voice', 'companion'] as const) {
    const guard = evaluateReadinessGuard(queued, origin);
    assert.equal(guard.ready, false);
    if (!guard.ready) {
      assert.equal(guard.reason, 'OCCUPIED');
      assert.match(guard.message, /排队等待/);
    }
  }
});

test('D6-READY: FAILED terminal state surfaces startup error and blocks all submissions cleanly', () => {
  const failed = baseSnapshot({
    hasStore: false,
    hasScene: false,
    hasFirstFrame: false,
    lockState: 'failed',
    startupError: '当前浏览器缺少安全写入世界所需的存储能力。',
  });
  assert.equal(isSceneReady(failed), false);
  const ui = evaluateUiReadiness(failed);
  assert.equal(ui.sceneReady, false);
  assert.equal(ui.sendDisabled, true);
  assert.equal(ui.startupStatusMessage, '当前浏览器缺少安全写入世界所需的存储能力。');
  const guard = evaluateReadinessGuard(failed, 'text');
  assert.equal(guard.ready, false);
  if (!guard.ready) {
    assert.equal(guard.reason, 'FAILED');
    assert.equal(guard.message, '当前浏览器缺少安全写入世界所需的存储能力。');
  }
});
