import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { initialWorldState, planWorldCommand, validateWorldState } from './world-state.mjs';

/**
 * EW-1206-LOOP-MOTION 独立合成夹具测试（0 真实游戏模型调用）：
 * 1. 静态契约检查：确认 game.mjs 已将 changing（防重入/面板互斥）与 worldPausedForEdit（世界与输入暂停）解耦，
 *    规划等待与施工等待期间保持玩家移动与世界更新，仅在原子提交/关键写段进入互斥暂停，且不破坏现有 composer。
 * 2. 合成运行态闭环测试：模拟 650ms 按住 W 的 60Hz 固定步循环、水面/火场/动态角色步进、防重复提交、
 *    发令锚点锁定、提交期活体碰撞复验、取消规划与晚回包零写入。
 */
const root = resolve(import.meta.dirname);
const gameJs = await readFile(resolve(root, 'game.mjs'), 'utf8');

// ---------- 1. 静态契约检查 ----------
assert.match(gameJs, /let worldPausedForEdit = false;/, 'must declare worldPausedForEdit');
assert.match(gameJs, /let activePlanningRequestId;/, 'must track activePlanningRequestId for cancel cleanup');
assert.match(
  gameJs,
  /function setChanging\(value, \{ keepWorldRunning = false \} = \{\}\) \{\s*\n\s*changing = value;\s*\n\s*const pauseWorld = value && !keepWorldRunning;\s*\n\s*worldPausedForEdit = pauseWorld;/,
  'setChanging must separate changing from worldPausedForEdit via keepWorldRunning',
);
assert.match(
  gameJs,
  /if \(pauseWorld\) \{\s*\n\s*keys\.clear\(\);\s*\n\s*\}\s*\n\s*playerInput\?\.setPaused\(pauseWorld\);\s*\n\s*scene\?\.setPending\(pauseWorld\);/,
  'setChanging must only clear keys and pause input/scene when pauseWorld is true',
);
assert.match(
  gameJs,
  /setChanging\(true, \{ keepWorldRunning: true \}\);/,
  'model planning must keep world running while pending',
);
assert.match(
  gameJs,
  /const preSubmitAnchor = scene\.buildAnchor\(\);/,
  'must snapshot submit-time anchor before model planning',
);
assert.match(
  gameJs,
  /const initialFireFeet = fireWeatherWire && scene \? scene\.readPlayerFeet\(\) : null;/,
  'must snapshot fire-weather feet support before model planning',
);
assert.match(
  gameJs,
  /resolveEstimatedAnchor\(spatialBasis, structure\.plan, modelEstimatedAnchor\)|const anchor = useModel \? preSubmitAnchor : scene\.buildAnchor\(\);/,
  'model turn must commit with submit-time spatialBasis/model-estimated anchor rather than drifting post-walk anchor',
);
assert.match(
  gameJs,
  /function driveFireWeatherSurface\(\) \{\s*\n\s*if \(!fireWeatherRenderer \|\| worldPausedForEdit \|\|/,
  'driveFireWeatherSurface must gate on worldPausedForEdit',
);
assert.match(
  gameJs,
  /function driveWaterSurface\(\) \{\s*\n\s*if \(capturePreparation \|\| activeCapture \|\| reviewCaptureBusy \|\| worldPausedForEdit\) return false;/,
  'driveWaterSurface must gate on worldPausedForEdit',
);
assert.match(
  gameJs,
  /target\.addEventListener\('pointermove', event => \{\s*\n\s*if \(!drag \|\| !scene \|\| worldPausedForEdit\) return;/,
  'pointermove camera look must gate on worldPausedForEdit',
);
assert.match(
  gameJs,
  /if \(\(moved \|\| waterChanged \|\| fireWeatherChanged\) && !worldPausedForEdit\) \{/,
  'animate loop motion/water/fire-weather branch must gate on worldPausedForEdit',
);
assert.match(
  gameJs,
  /if \(!capturePreparation && !activeCapture && !reviewCaptureBusy && !(?:activeConstruction|constructionTurns\?\.active)\?\.paint\) scene\.presentMotion\(\);/,
  'animate presentMotion must avoid colliding with active construction paint',
);
assert.match(
  gameJs,
  /else if \(scene && !worldPausedForEdit && scene\.move\(keys\)\)/,
  'legacy animate fallback must gate on worldPausedForEdit',
);
assert.match(
  gameJs,
  /scene\.setPending\(worldPausedForEdit\);/,
  'commitWorldPlan catch recovery must restore worldPausedForEdit',
);
assert.match(
  gameJs,
  /if \(plan\.result\.kind === 'surface'\) \{[\s\S]{0,600}setChanging\(true\);/,
  'surface preview mutation must re-acquire exclusive world pause',
);
assert.match(
  gameJs,
  /if \(plan\.result\.kind === 'teleport'\) \{\s*\n\s*setChanging\(true\);/,
  'teleport mutation must re-acquire exclusive world pause',
);
assert.match(
  gameJs,
  /const keepWorldRunning = Boolean\(structure && presenter && scene\.constructionPreview\);\s*\n\s*setChanging\(true, \{ keepWorldRunning \}\);/,
  'construction wait must keep world running',
);
assert.match(
  gameJs,
  /if \(keepWorldRunning\) \{\s*\n\s*if \(scene !== constructionScene \|\| store\.state\.revision !== before\.revision\)/,
  'commit after construction wait must re-check scene and world revision',
);
assert.match(
  gameJs,
  /setChanging\(true\);[\s\S]{0,240}verifyAdmissionClearance\([\s\S]{0,160}playerBounds\(scene\.position\(\)\)/,
  'commit after construction wait must acquire exclusive pause and re-validate live playerBounds without double placement',
);
assert.match(
  gameJs,
  /if \(constructionTurns\?\.active && constructionTurns\.active\.requestId === activePlanningRequestId\) \{\s*\n\s*constructionTurns\.requestCancel\(/,
  'cancelModelPlanning must cancel matching active construction turn through ConstructionTurnController',
);

// ---------- 2. 合成运行态闭环测试（0 真实模型） ----------
function createDeferred() {
  let resolvePromise;
  let rejectPromise;
  const promise = new Promise((res, rej) => {
    resolvePromise = res;
    rejectPromise = rej;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

function createSyntheticRuntime() {
  let simTick = 0;
  let changing = false;
  let worldPausedForEdit = false;
  let composerPending = false;
  let activePlanning = null;
  let activeConstruction = null;
  let worldState = initialWorldState();
  let focusedElement = 'canvas';
  let fieldValue = '';
  let realModelCalls = 0;
  let syntheticPlannerCalls = 0;

  const player = { x: 0.125, y: 0.5, z: 6.4 };
  const keys = new Set();
  const pauseLog = [];
  const commitLog = [];
  const actorTicks = [];
  let waterTicks = 0;
  let fireWeatherTicks = 0;
  let presentMotionCalls = 0;
  let renderCommittedCalls = 0;
  let previewOpen = false;

  const playerInput = {
    paused: false,
    setPaused(v) { this.paused = v; },
    stepTick() {
      if (this.paused) return false;
      if (keys.has('KeyW')) {
        // 3.6 m/s at 60 Hz => 0.06 m/tick (~2.34 m over 650 ms)
        player.z -= 0.06;
        return true;
      }
      return false;
    },
  };

  const scene = {
    pending: false,
    setPending(v) { this.pending = v; },
    position() { return { ...player }; },
    buildAnchor() { return { x: player.x, y: 0, z: player.z - 5.5 }; },
    presentMotion() { presentMotionCalls++; },
    async renderCommitted() {
      renderCommittedCalls++;
      return { frameId: renderCommittedCalls };
    },
  };

  function setChanging(value, { keepWorldRunning = false } = {}) {
    changing = value;
    const pauseWorld = value && !keepWorldRunning;
    worldPausedForEdit = pauseWorld;
    pauseLog.push({ changing, worldPausedForEdit, keepWorldRunning });
    if (pauseWorld) keys.clear();
    playerInput.setPaused(pauseWorld);
    scene.setPending(pauseWorld);
  }

  function advance60HzMs(durationMs) {
    const steps = Math.round((durationMs / 1000) * 60);
    for (let i = 0; i < steps; i++) {
      simTick++;
      const moved = playerInput.stepTick();
      const waterChanged = !worldPausedForEdit && (++waterTicks > 0);
      const fireChanged = !worldPausedForEdit && (++fireWeatherTicks > 0);
      if ((moved || waterChanged || fireChanged) && !worldPausedForEdit) {
        actorTicks.push(simTick);
        if (!activeConstruction?.paint) scene.presentMotion();
      }
    }
    return steps;
  }

  async function submitSyntheticModelTurn(text, deferredPlan, { openPreview = false, checkLiveOverlap = false } = {}) {
    if (changing || composerPending) {
      return { status: 'rejected', reason: 'BUSY' };
    }
    composerPending = true;
    focusedElement = 'canvas';
    fieldValue = '';
    const preSubmitAnchor = scene.buildAnchor();
    const controller = new AbortController();
    activePlanning = controller;
    setChanging(true, { keepWorldRunning: true });
    if (openPreview) {
      previewOpen = true;
      activeConstruction = {
        cancelled: false,
        paint: null,
        requestCancel() { this.cancelled = true; },
      };
    }
    syntheticPlannerCalls++;
    try {
      const planResult = await deferredPlan.promise;
      if (controller.signal.aborted || activeConstruction?.cancelled) {
        return { status: 'cancelled' };
      }
      if (planResult.kind === 'build') {
        // 关键写段：先锁定世界，再以发令时 preSubmitAnchor 做活体碰撞校验与原子提交
        setChanging(true);
        const before = worldState;
        if (checkLiveOverlap) {
          const dx = Math.abs(player.x - preSubmitAnchor.x);
          const dz = Math.abs(player.z - preSubmitAnchor.z);
          if (dx < 2.8 && dz < 3.0) {
            return { status: 'rejected', reason: 'PLAYER_OVERLAP' };
          }
        }
        const planned = planWorldCommand(before, { type: 'build' }, {
          anchor: preSubmitAnchor,
          player: scene.position(),
          houseGeometry: { width: 5, depth: 5.5, floorHeight: 2.25, maxFloors: 2 },
        });
        assert.equal(planned.ok, true, 'synthetic build plan should validate');
        assert.equal(validateWorldState(planned.nextState).ok, true, 'nextState must pass validateWorldState');
        worldState = { ...planned.nextState, revision: before.revision + 1 };
        commitLog.push({
          text,
          anchorUsed: preSubmitAnchor,
          playerAtCommit: scene.position(),
          worldPausedDuringCommit: worldPausedForEdit,
          revision: worldState.revision,
        });
        await scene.renderCommitted();
        return { status: 'committed', revision: worldState.revision, anchor: preSubmitAnchor };
      }
      return { status: 'answered' };
    } finally {
      activePlanning = null;
      if (activeConstruction) {
        activeConstruction = null;
        previewOpen = false;
        await scene.renderCommitted();
      }
      setChanging(false);
      composerPending = false;
    }
  }

  function cancelPlanning() {
    if (!activePlanning || activePlanning.signal.aborted) return;
    if (activeConstruction) activeConstruction.requestCancel();
    activePlanning.abort();
  }

  return {
    keys,
    scene,
    playerInput,
    advance60HzMs,
    submitSyntheticModelTurn,
    cancelPlanning,
    setFieldValue(v) { fieldValue = v; },
    getState() {
      return {
        simTick,
        changing,
        worldPausedForEdit,
        composerPending,
        focusedElement,
        fieldValue,
        previewOpen,
        worldRevision: worldState.revision,
        houseCount: worldState.houses.length,
        waterTicks,
        fireWeatherTicks,
        actorTickCount: actorTicks.length,
        presentMotionCalls,
        renderCommittedCalls,
        realModelCalls,
        syntheticPlannerCalls,
        pauseLog,
        commitLog,
      };
    },
  };
}

// 场景 A & B：模型挂起 650ms 按住 W 正常移动 + 防重入 + 发令锚点一致 + 仅提交期互斥暂停
{
  const rt = createSyntheticRuntime();
  const deferred = createDeferred();
  const beforePos = rt.scene.position();
  const expectedAnchor = rt.scene.buildAnchor();

  const turnPromise = rt.submitSyntheticModelTurn('在前面建一间小屋', deferred);

  // 挂起期间：UI 互斥锁生效但世界未暂停，画布保焦
  let st = rt.getState();
  assert.equal(st.changing, true);
  assert.equal(st.composerPending, true);
  assert.equal(st.worldPausedForEdit, false);
  assert.equal(rt.playerInput.paused, false);
  assert.equal(rt.scene.pending, false);
  assert.equal(st.focusedElement, 'canvas');

  // 防重复提交同一指令
  const dup = await rt.submitSyntheticModelTurn('在前面建一间小屋', createDeferred());
  assert.equal(dup.status, 'rejected');
  assert.equal(dup.reason, 'BUSY');
  assert.equal(rt.getState().syntheticPlannerCalls, 1);

  // 按住 W 650 ms（与 old-wait-readback.json 同口径）
  rt.keys.add('KeyW');
  const steps = rt.advance60HzMs(650);
  rt.keys.delete('KeyW');

  const afterWaitPos = rt.scene.position();
  const pendingMovedM = Math.hypot(afterWaitPos.x - beforePos.x, afterWaitPos.z - beforePos.z);
  st = rt.getState();
  assert.equal(steps, 39);
  assert.ok(pendingMovedM >= 0.15, `expected pendingMovedM >= 0.15, got ${pendingMovedM}`);
  assert.ok(st.waterTicks >= 39, 'water ticks must continue during pending wait');
  assert.ok(st.fireWeatherTicks >= 39, 'fire-weather ticks must continue during pending wait');
  assert.ok(st.actorTickCount >= 39, 'moving actors must continue ticking during pending wait');
  assert.ok(st.presentMotionCalls >= 39, 'scene.presentMotion must run during pending wait');

  // 合成模型回包完成 -> 进入提交期互斥锁，使用发令锚点落盘
  deferred.resolve({ kind: 'build' });
  const receipt = await turnPromise;
  assert.equal(receipt.status, 'committed');
  assert.equal(receipt.revision, 1);
  assert.deepEqual(receipt.anchor, expectedAnchor, 'commit must use preSubmitAnchor');

  st = rt.getState();
  assert.equal(st.realModelCalls, 0);
  assert.equal(st.changing, false);
  assert.equal(st.worldPausedForEdit, false);
  assert.equal(st.commitLog.length, 1);
  assert.equal(st.commitLog[0].worldPausedDuringCommit, true, 'atomic commit must hold worldPausedForEdit=true');
  assert.equal(st.houseCount, 1);
}

// 场景 B2：等待期间玩家走入施工占地 -> 提交期活体碰撞复验拒绝写入，0 世界写入
{
  const rt = createSyntheticRuntime();
  const deferred = createDeferred();
  const turnPromise = rt.submitSyntheticModelTurn('在前面建一间小屋', deferred, {
    openPreview: true,
    checkLiveOverlap: true,
  });

  // 玩家按 W 走 1500ms（约 5.4m），正好走进发令锚点 footprint
  rt.keys.add('KeyW');
  rt.advance60HzMs(1500);
  rt.keys.delete('KeyW');

  deferred.resolve({ kind: 'build' });
  const receipt = await turnPromise;
  assert.equal(receipt.status, 'rejected');
  assert.equal(receipt.reason, 'PLAYER_OVERLAP');
  const st = rt.getState();
  assert.equal(st.worldRevision, 0, 'overlap rejection must not mutate world');
  assert.equal(st.previewOpen, false, 'preview must close cleanly on rejection');
  assert.equal(st.worldPausedForEdit, false);
}

// 场景 C：等待期间移动后取消 + 晚回包到达 -> 预览清除、0 世界写入、不抹新输入
{
  const rt = createSyntheticRuntime();
  const deferred = createDeferred();
  const beforePos = rt.scene.position();
  const turnPromise = rt.submitSyntheticModelTurn('建一座塔', deferred, { openPreview: true });

  rt.keys.add('KeyW');
  rt.advance60HzMs(650);
  rt.keys.delete('KeyW');
  const movedM = Math.hypot(rt.scene.position().x - beforePos.x, rt.scene.position().z - beforePos.z);
  assert.ok(movedM >= 0.15, 'player must move before cancel');

  // 玩家输入新草稿并点击取消
  rt.setFieldValue('新的下一条指令');
  rt.cancelPlanning();

  // 晚回包在取消后到达
  deferred.resolve({ kind: 'build' });
  const receipt = await turnPromise;
  assert.equal(receipt.status, 'cancelled');

  const st = rt.getState();
  assert.equal(st.worldRevision, 0, 'cancelled late response must produce 0 world writes');
  assert.equal(st.houseCount, 0);
  assert.equal(st.previewOpen, false, 'construction preview must disappear after cancel');
  assert.equal(st.fieldValue, '新的下一条指令', 'cancel must not overwrite next draft');
  assert.equal(st.changing, false);
  assert.equal(st.worldPausedForEdit, false);
  assert.equal(st.realModelCalls, 0);
}

console.log('EW-1206-LOOP-MOTION synthetic fixture & static contract checks passed (realModelCalls=0)');
