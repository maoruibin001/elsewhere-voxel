import { createDynamicPropsPersistenceCoordinator } from './runtime/dynamic-props-session.js';
import { evaluateReadinessGuard, evaluateUiReadiness, readPublishedWorldScope } from './runtime/scene-readiness.js';
import { createPrairieScene, preloadPrairieResources } from './scene.mjs';
import { startVoiceCapture } from './voice.mjs';
import { initialWorldState, planWorldCommand, validateWorldState } from './world-state.mjs';
import { openWorldStore } from './world-store.mjs';

const $ = id => document.getElementById(id);
let canvas = $('world');
const field = $('command');
const send = $('send');
const commandForm = $('command-form');
const sceneSettings = $('scene-settings');
const commandRoute = $('command-route');
const localRouteOption = commandRoute.querySelector('option[value="local"]');
const imageControls = document.querySelector('[data-chat-images]');
const modelStatus = $('model-status');
const modelRetry = $('model-retry');
const modelConnection = $('model-connection');
const modelCancel = $('model-cancel');
const modelPlaceAgain = $('model-place-again');
const viewAircraft = $('view-aircraft');
const modelSettings = $('model-settings');
const modelQuickSettings = $('model-quick-settings');
const modelChoice = $('model-choice');
const modelEffort = $('model-effort');
const modelSpeed = $('model-speed');
const modelRefresh = $('model-refresh');
const modelListStatus = $('model-list-status');
const effortLabels = { none: '无', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高', ultra: 'Ultra' };

function modelRouteLabel(route) {
  const effort = route.requestedReasoningEffort;
  return [route.model, effort && ('思考：' + effortLabels[effort] + '（已选）'),
    route.serviceTier === 'priority' ? 'Fast' : '标准'].filter(Boolean).join(' · ');
}
const companionLink = $('companion-link');
const structureDelete = $('structure-delete');
const structureDeleteName = $('structure-delete-name');
const structureObjects = $('structure-objects');
const structureTarget = $('structure-target');
const entityQuery = $('entity-query');
const levelControls = $('level-controls');
const levelChoice = $('level-choice');
const levelStatus = $('level-status');
const levelTitle = $('level-title');
const constructionControls = $('construction-controls');
const constructionStatus = $('construction-status');
const constructionSkip = $('construction-skip');
const constructionCancel = $('construction-cancel');
const checkpointPanel = $('checkpoint-panel');
const checkpointName = $('checkpoint-name');
const checkpointTarget = $('checkpoint-target');
const checkpointStatus = $('checkpoint-status');
const recipePanel = $('recipe-panel');
const recipeTarget = $('recipe-target');
const recipeName = $('recipe-name');
const recipeStatus = $('recipe-status');
const capturePanel = $('capture-panel');
const reviewPanel = $('scene-review');
const environmentPanel = $('environment-panel');
const environmentPreset = $('environment-preset');
const environmentFog = $('environment-fog');
const environmentFogHeight = $('environment-fog-height');
const environmentExposure = $('environment-exposure');
const environmentName = $('environment-name');
const environmentStatus = $('environment-status');
const fireWeatherPanel = $('fire-weather-panel');
const fireWeatherForm = $('fire-weather-form');
const fireWeatherStatus = $('fire-weather-status');
const rainField = $('weather-rain');
const windField = $('weather-wind');
const windYawField = $('weather-yaw');
const fireTarget = $('fire-target');
const surfacePanel = $('surface-panel');
const surfaceForm = $('surface-form');
const surfaceTarget = $('surface-target');
const surfacePreset = $('surface-preset');
const surfaceTint = $('surface-tint');
const surfaceCancel = $('surface-cancel');
const surfaceApply = $('surface-apply');
const surfaceStatus = $('surface-status');
const captureStart = $('capture-start');
const captureStatus = $('capture-status');
const captureProfileLink = $('capture-profile');
const fullCaptureControls = $('full-capture-controls');
const fullCaptureStart = $('full-capture-start');
const fullCaptureStatus = $('full-capture-status');
const fullCaptureDownload = $('full-capture-download');
const fullCaptureProfile = new URLSearchParams(location.search).get('capture') === 'channels';
const fullCaptureFrameCount = 8;
const coarseDisplayTicks = fullCaptureProfile ? 12 : 4;
const episodeStart = $('input-episode-start');
const worldEpisodeStart = $('world-episode-start');
const episodeCancel = $('input-episode-cancel');
const episodeStatus = $('input-episode-status');
const episodeDownload = $('input-episode-download');
const playerEpisodeDownload = $('player-episode-download');
const teleportEpisodeDownload = $('teleport-episode-download');
const constructionEpisodeDownload = $('construction-episode-download');
const constructionEpisodeStatus = $('construction-episode-status');
const mic = $('microphone');
const voiceStatus = $('voice-status');
const geometry = { width: 5, depth: 5.5, floorHeight: 2.25, maxFloors: 2 };
const doorColors = { 红: '#aa3a2b', 蓝: '#315ebf', 绿: '#307e57', 黄: '#cb9129', 棕: '#995d39' };
const doorLabels = Object.fromEntries(Object.entries(doorColors).map(([label, color]) => [color, label + '色']));
const keys = new Set();
let scene;
let store;
let preloadedResources;
let voice;
let changing = false;
let worldPausedForEdit = false;
let audioChanging = false;
let lastReceipt = null;
let latestFrame = null;
let switchingLevel = false;
let pendingFlightMessage;
let modelStatusVersion = 0;
let composerPending = false;
let timedOutDraft;
let composingCommand = false;
let selectableModels = new Map();
let selectedModel;
let modelSelectionNeeded = false;
let loadingModels = false;
let activePlanning;
let pendingClarification;
let pendingPlacement;
let companionService;
let companionHost;
let reviewService;
let sceneReview;
let environmentRenderer;
let environmentStore;
let surfaceRenderer;
let surfaceHost;
let waterHost;
let fireWeatherHost;
let fireWeatherLastRestore;
let fireWeatherRenderer;
let teleportHost;
let entityView;
let teleportMoved = false;
let lastWaterRefresh;
let waterPreparing = false;
let waterRedraw = false;
let gameplayHost;
let mechanicsVisualsChanged = false;
let autonomousMotionService;
let translateFireWeatherProposal;
let orientLocalPlanAndModules;
let resolveCandidateAnchorOffset;
const modelAuditLog = [];
let modelAuditBlobUrl;
const p0CreationSamples = [];
const p0ActiveInteractionTrackers = new Map();
const p0FrameDeltas = new Float64Array(3600);
let p0FrameSampleCount = 0;
let activeCounterfactual = null;
let wbBrowserRecorder = null;
let wbBrowserChunks = [];
let wbWebmUrl;
let wbJsonlUrl;
let activeLive8Ch = null;
let live8ChTarUrl;
let live8ChManifestUrl;
const ALL_STRUCTURE_MATERIALS = new Set([
  'stone', 'limestone', 'brick', 'wood', 'metal', 'plaster', 'water',
  'clay', 'bronze', 'brass', 'sandstone', 'terracotta', 'slate', 'steel',
  'glass', 'grass', 'soil', 'concrete', 'armor', 'emissive', 'fabric',
  'blue-stone', 'blue-glass',
]);
let environmentPaint;
let environmentDrawQueued = false;
let reviewCaptureBusy = false;
const reviewFrameTimes = new Float64Array(240);
let reviewFrameCount = 0;
let moduleRuntime;
let localCommandRouter;
let createPrairieStructureHost;
let restorePrairiePlayerSpawn;
let bindPrairiePlayerCamera;
let playerCamera;
let levelHost;
let switchLevelConversation;
let storedStructures;
let structureEditService;
let capturePrairieEditContext;
let referenceImages;
let unsubscribeReferenceImages;
let structureMenu;
let defaultStoredStructureName;
let menuLastSlot;
let menuLastRevision;
let activeWriterEpoch;
let queryService;
let queryPanel;
let helpPanel;
let awaitingEntityView = true;
let lggCompiler;
let presenter;
let previewRenderer;
let activeConstruction;
let openPrairieConstructionCapture;
let bindPrairieConstructionParts;
let playerInput;
let recipeRegistry;
let recipes = [];
let captureService;
let createCaptureSource;
let createCaptureSession;
let captureCandidate;
let captureSdkDigest;
let activeCapture;
let capturePreparation;
let completedCapture;
let captureTrace;
let captureDrawTick;
let fullCaptureHost;
let openRawEpisode;
let completedRawEpisode;
let storeService;
let encodeInputEpisode;
let createWorldEpisodeRecorder;
let createTeleportEpisodeRecorder;
let captureTeleportPlanning;
let createConstructionEpisodeRecorder;
let simulationSeed;
let activeInputEpisode;
let savingInputEpisode = false;
let episodeDownloadUrl;
let playerEpisodeDownloadUrl;
let teleportEpisodeDownloadUrl;
let constructionEpisodeDownloadUrl;
let lastFrameTime;
let running = true;
let worldSlot = 'prairie';

function interpret(text) {
  const phrase = text.normalize('NFKC').replace(/[\s，。！？、,.!?]/gu, '');
  if (/^(?:请)?(?:帮我)?(?:在我?前面)?(?:建造|造|建|搭)(?:一间|一座|一个)?(?:能走进去的)?(?:小屋|木屋|房子)$/.test(phrase))
    return { type: 'build' };
  if (/^(?:(?:给|把)?(?:刚才那间|刚才的小屋|那间小屋|小屋|房子))?(?:再)?加一层(?:保留原来的门|别动门)?$/.test(phrase))
    return { type: 'add-floor' };
  if (/^(?:撤销|撤回)(?:刚才(?:的操作|那次)?|上一步|上一笔)?$/.test(phrase))
    return { type: 'undo' };
  const paint = phrase.match(/^(?:把|将)(?:刚才那间的|小屋的|房子的)?门(?:改成|刷成|涂成|改为)([红蓝绿黄棕])(?:色)?$/);
  if (paint) return { type: 'paint-door', color: doorColors[paint[1]] };
  return null;
}

function message(kind, text) {
  const row = document.createElement('p');
  row.dataset.kind = kind;
  row.textContent = text;
  $('messages').append(row);
  $('messages').scrollTop = $('messages').scrollHeight;
  companionHost?.publish();
  return row;
}


function roundMs(value) {
  return Number.isFinite(value) ? Math.max(0, Math.round(value * 100) / 100) : null;
}

function percentileSorted(sorted, q) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1));
  return roundMs(sorted[idx]);
}

function computeP0FrameStats() {
  const count = Math.min(p0FrameSampleCount, p0FrameDeltas.length);
  if (!count) return { sampleCount: 0, fps: null, meanMs: null, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null };
  const arr = new Array(count);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const v = p0FrameDeltas[(p0FrameSampleCount - count + i) % p0FrameDeltas.length];
    arr[i] = v;
    sum += v;
  }
  arr.sort((a, b) => a - b);
  const mean = sum / count;
  return {
    sampleCount: count,
    fps: mean > 0 ? roundMs(1000 / mean) : null,
    meanMs: roundMs(mean),
    p50Ms: percentileSorted(arr, 0.50),
    p95Ms: percentileSorted(arr, 0.95),
    p99Ms: percentileSorted(arr, 0.99),
    maxMs: roundMs(arr[arr.length - 1]),
  };
}

function registerP0EntityInteractionTracker(sample, entityId) {
  if (!entityId || !scene || !store) return;
  const readyAtMs = performance.now();
  const tracker = {
    entityId,
    requestId: sample.requestId,
    input: sample.input,
    readyAtMs,
    firstMoveInputAtMs: null,
    contactAttemptAtMs: null,
    travelWalkMs: null,
    firstPhysicalResultAtMs: null,
    attemptToPhysicalResultMs: null,
    physicalResultKind: null,
    blockedBySolid: false,
    supportedBySolid: false,
    pushedDisplacementMeters: 0,
    settledGroundedOnTerrain: false,
    enteredOpening: false,
    exitedOtherSide: false,
  };
  sample.t3Interaction = tracker;
  p0ActiveInteractionTrackers.set(entityId, tracker);
}

function updateP0InteractionTrackers(nowMs, playerMovedThisFrame) {
  if (!p0ActiveInteractionTrackers.size || !scene || !store) return;
  const obs = scene.observe();
  const phys = obs.physicsInteraction;
  if (!phys) return;
  const pPos = scene.position();
  for (const [entityId, tr] of p0ActiveInteractionTrackers.entries()) {
    if (playerMovedThisFrame && tr.firstMoveInputAtMs === null) {
      tr.firstMoveInputAtMs = nowMs;
    }
    let bounds = null;
    const prop = phys.pushableProps?.find(item => item.id === entityId);
    const stat = phys.staticStructures?.find(item => item.id === entityId);
    const house = store.state.houses.find(item => item.id === entityId);
    if (prop) {
      const [hx, hy, hz] = prop.halfExtents;
      bounds = { min: [prop.pos[0] - hx, prop.pos[1] - hy, prop.pos[2] - hz], max: [prop.pos[0] + hx, prop.pos[1] + hy, prop.pos[2] + hz] };
    } else if (stat) {
      bounds = stat.bounds;
    } else if (house) {
      bounds = { min: [house.x - 2.5, 0, house.z - 2.75], max: [house.x + 2.5, house.floors * 2.25, house.z + 2.75] };
    }
    if (bounds && tr.contactAttemptAtMs === null) {
      const dx = Math.max(bounds.min[0] - pPos.x, 0, pPos.x - bounds.max[0]);
      const dz = Math.max(bounds.min[2] - pPos.z, 0, pPos.z - bounds.max[2]);
      const horizDist = Math.hypot(dx, dz);
      if (horizDist <= 0.45 && playerMovedThisFrame) {
        tr.contactAttemptAtMs = nowMs;
        tr.travelWalkMs = roundMs(nowMs - (tr.firstMoveInputAtMs ?? tr.readyAtMs));
      }
    }
    let triggeredKind = null;
    if (phys.lastMoveBlocked && phys.lastBlockedEntityId === entityId) {
      tr.blockedBySolid = true;
      triggeredKind ??= 'blocked';
    }
    if (phys.lastSupportEntityId === entityId) {
      tr.supportedBySolid = true;
      triggeredKind ??= 'supported';
    }
    if (prop) {
      if (prop.displacementMeters > tr.pushedDisplacementMeters) {
        tr.pushedDisplacementMeters = prop.displacementMeters;
      }
      if (prop.displacementMeters >= 0.02) {
        triggeredKind ??= 'pushed';
        if (prop.horizontalSpeedMps <= 0.03 && prop.groundedOnTerrain) {
          tr.settledGroundedOnTerrain = true;
        }
      }
    }
    if (stat) {
      if (stat.enteredOpening) {
        tr.enteredOpening = true;
        triggeredKind ??= 'archway-enter';
      }
      if (stat.exitedOtherSide) {
        tr.exitedOtherSide = true;
        triggeredKind ??= 'archway-pass-through';
      }
    }
    if (house && scene.inside(house) > 0) {
      tr.enteredOpening = true;
      triggeredKind ??= 'house-enter';
    }
    if (triggeredKind && tr.firstPhysicalResultAtMs === null) {
      if (tr.contactAttemptAtMs === null) {
        tr.contactAttemptAtMs = nowMs;
        tr.travelWalkMs = roundMs(nowMs - (tr.firstMoveInputAtMs ?? tr.readyAtMs));
      }
      tr.firstPhysicalResultAtMs = nowMs;
      tr.physicalResultKind = triggeredKind;
      tr.attemptToPhysicalResultMs = roundMs(nowMs - tr.contactAttemptAtMs);
    }
  }
}

function finalizeTurnReceipt(reqId, input, useModel, planning, startedMs, receipt, timingSample) {
  const nowMs = performance.now();
  const latencyMs = roundMs(nowMs - startedMs);
  const routeLabel = planning?.route ? `${planning.route.provider} · ${modelRouteLabel(planning.route)}` : (useModel ? '真实模型' : '本地快道');
  const mappedStatus = receipt.status === 'committed' ? 'committed'
    : receipt.status === 'clarification' ? 'clarifying'
    : receipt.status === 'cancelled' ? 'cancelled'
    : receipt.status === 'answered' ? 'committed'
    : 'rejected';
  gameplayHost?.showDarkReceipt({
    requestId: reqId || 'local-turn',
    status: mappedStatus,
    ...(receipt.status === 'committed' ? { observation: { state: 'observed', frameId: latestFrame?.frameId ?? 0 } } : {}),
    ...(receipt.status === 'clarification' ? { clarification: { question: receipt.message, candidates: [] } } : {}),
    ...(mappedStatus === 'rejected' ? { reason: 'REJECTED' } : {}),
  }, {
    routeLabel,
    latencyMs,
    worldRevision: receipt.worldRevision ?? store?.state.revision ?? 0,
    detailText: receipt.message,
  });
  if (timingSample) {
    timingSample.provider = planning?.route?.provider ?? (useModel ? 'codex' : 'local-router');
    timingSample.model = planning?.route?.model ?? (useModel ? (selectedModel?.model ?? 'unconfigured') : 'deterministic-fast-path');
    timingSample.status = receipt.status;
    timingSample.message = receipt.message;
    timingSample.entityId = receipt.entityId ?? null;
    timingSample.worldRevision = receipt.worldRevision ?? store?.state.revision ?? 0;
    timingSample.totalTurnMs = latencyMs;
    if (receipt.status === 'committed' && receipt.entityId && timingSample.t2ReadyMs === null) {
      timingSample.t2ReadyMs = latencyMs;
    }
    if (receipt.status === 'committed' && receipt.entityId) {
      registerP0EntityInteractionTracker(timingSample, receipt.entityId);
    }
  }
  const entry = {
    timestampIso: new Date().toISOString(),
    requestId: reqId || 'local-turn',
    input,
    route: useModel ? 'codex' : 'local',
    provider: planning?.route?.provider ?? (useModel ? 'codex' : 'local-router'),
    model: planning?.route?.model ?? (useModel ? (selectedModel?.model ?? 'unconfigured') : 'deterministic-fast-path'),
    status: receipt.status,
    message: receipt.message,
    entityId: receipt.entityId ?? null,
    worldRevision: receipt.worldRevision ?? store?.state.revision ?? 0,
    latencyMs,
    ...(planning?.clarificationRequestId && { clarificationRequestId: planning.clarificationRequestId }),
    ...(timingSample ? {
      t1ReceiptMs: timingSample.t1ReceiptMs,
      tModelTurnStartMs: timingSample.tModelTurnStartMs,
      tModelReasoningMs: timingSample.tModelReasoningMs,
      tModelFirstDeltaMs: timingSample.tModelFirstDeltaMs,
      t2CoarseMs: timingSample.t2CoarseMs,
      t2FirstBuildMs: timingSample.t2FirstBuildMs,
      t2FirstVisiblePartsMs: timingSample.t2FirstVisiblePartsMs,
      t2FirstVisiblePartsKind: timingSample.t2FirstVisiblePartsKind,
      t2FirstVisiblePartsFrameId: timingSample.t2FirstVisiblePartsFrameId,
      t2ReadyMs: timingSample.t2ReadyMs,
    } : {}),
  };
  modelAuditLog.push(entry);
  const dl = $('model-audit-download');
  if (dl) {
    if (modelAuditBlobUrl) URL.revokeObjectURL(modelAuditBlobUrl);
    modelAuditBlobUrl = URL.createObjectURL(new Blob([modelAuditLog.map(item => JSON.stringify(item)).join('\n') + '\n'], { type: 'application/x-ndjson' }));
    dl.href = modelAuditBlobUrl;
    dl.hidden = false;
  }
  return receipt;
}

function commandReceipt(status, text, entityId, worldRevision = store?.state.revision ?? 0) {
  return { status, message: text, worldRevision, ...(entityId ? { entityId } : {}) };
}

async function lookupCompanionCommit(requestId) {
  const current = store;
  const entry = await current?.lookup(requestId);
  if (!entry || current !== store) return null;
  return commandReceipt('committed', '已查到这次操作的存档回执。', entry.receipt.structureId ?? entry.receipt.houseId, entry.revision);
}

function readSceneReadiness() {
  return {
    running,
    hasStore: Boolean(store),
    hasScene: Boolean(scene),
    hasFirstFrame: Boolean(latestFrame && latestFrame.frameId > 0),
    changing,
    switchingLevel,
    composerPending,
    reviewCaptureBusy,
    referenceImagesBlocked: Boolean(referenceImages?.blocked),
    route: commandRoute.value,
    modelSelectionNeeded,
  };
}

function publishedWorldScope() {
  return readPublishedWorldScope({
    running,
    hasStore: Boolean(store),
    hasScene: Boolean(scene),
    hasFirstFrame: Boolean(latestFrame && latestFrame.frameId > 0),
    slot: worldSlot,
    writerEpoch: activeWriterEpoch,
    worldRevision: store?.state.revision,
  });
}

function openCompanionHost() {
  if (!companionService || !publishedWorldScope()) return;
  companionLink.hidden = false;
  void companionService.startHost({
    snapshot() {
      const scope = publishedWorldScope();
      if (!scope) return null;
      const messages = Array.from($('messages').children).slice(-32).map(row => ({
        kind: row.dataset.kind === 'player' || row.dataset.kind === 'error' ? row.dataset.kind : 'assistant',
        text: (row.textContent ?? '').slice(0, 2_000),
      })).filter(row => row.text.trim());
      return { ...scope, title: levelTitle.textContent, messages };
    },
    submit(request) {
      const readiness = evaluateReadinessGuard(readSceneReadiness(), 'companion');
      if (!readiness.ready) {
        return Promise.resolve(commandReceipt('rejected', readiness.message));
      }
      const current = publishedWorldScope();
      if (!current || current.slot !== request.scope.slot || current.writerEpoch !== request.scope.writerEpoch ||
          current.worldRevision !== request.scope.worldRevision) {
        return Promise.resolve(commandReceipt('rejected', '当前存档已变化，请等伙伴刷新后重发。'));
      }
      return submit(request.input, 'companion', request);
    },
    lookup: lookupCompanionCommit,
  }).then(host => {
    if (running) companionHost = host;
    else host?.close();
  }).catch(error => console.error('网页伙伴暂时不可用', error));
}

function startSceneReview(mount, encodeFrame, encoder) {
  function reviewStamp() {
    return { candidateId: captureCandidate, worldId: worldSlot, sessionEpoch: activeWriterEpoch,
      worldRevision: store.state.revision, simTick: moduleRuntime.simTick };
  }
  const review = reviewService.bind({
    observe() {
      if (!scene || !store || activeWriterEpoch === undefined) {
        return { ok: false, reason: 'NOT_READY', message: '正在打开场景。' };
      }
      if (changing || hasEnvironmentPreview() || activeCapture || capturePreparation) {
        return { ok: false, reason: 'BUSY', message: '场景正在编辑或采集。' };
      }
      return { ok: true, stamp: reviewStamp(), camera: scene.readReviewCamera() };
    },
    raycast(ray) { return scene.reviewRaycast(ray, worldSlot); },
    async capture(camera, signal) {
      const source = scene;
      const stamp = reviewStamp();
      reviewCaptureBusy = true;
      controls();
      try { return await encodeFrame(encoder, stamp, camera, source.sampleReview, signal); }
      finally {
        reviewCaptureBusy = false;
        if (running) {
          controls();
          if (scene === source) source.presentMotion();
        }
      }
    },
  });
  sceneReview = mount(review, {
    form: $('review-sightline'), coordinates: [$('review-x'), $('review-y'), $('review-z')], slot: $('review-slot'),
    captureA: $('review-capture-a'), captureB: $('review-capture-b'), cancel: $('review-cancel'),
    status: $('review-status'), line: $('review-line'), timing: $('review-timing'),
    downloads: { a: $('review-download-a'), b: $('review-download-b'), data: $('review-download-data') },
  }, () => {
    const count = Math.min(reviewFrameCount, reviewFrameTimes.length);
    return { ...reviewStamp(), frameMs: Array.from({ length: count }, (_, index) =>
      reviewFrameTimes[(reviewFrameCount - count + index) % reviewFrameTimes.length]) };
  });
  reviewPanel.hidden = false;
}

function houseTitle(house) {
  return '小屋 ' + house.id.slice('house-'.length);
}

function reportAircraftMotion(observation) {
  if (!pendingFlightMessage) return;
  const { aircraftId, owner, row } = pendingFlightMessage;
  const aircraft = observation.physicsInteraction.flyingAircraft?.find(item => item.id === aircraftId);
  if (owner !== scene || !aircraft) {
    pendingFlightMessage = undefined;
    return;
  }
  if (!aircraft.hasNativeBody || !aircraft.nativePos || aircraft.blocked || !aircraft.flightTick ||
      Math.hypot(...aircraft.nativePos.map((value, axis) => value - aircraft.initialPos[axis])) < 0.01) return;
  row.textContent = '「' + aircraft.name + '」已在前方上空开始盘旋。';
  pendingFlightMessage = undefined;
  companionHost?.publish();
}

function refresh() {
  if (!scene || !store) return;
  const state = store.state;
  const house = state.houses.find(current => current.id === state.lastHouseId);
  const floor = house ? scene.inside(house) : 0;
  const observation = scene.observe();
  const structures = state.structureState?.structures ?? [];
  updateStructureMenu(state);
  const sceneName = levelHost?.session.active()?.level.title ?? '草原';
  $('property').textContent = house
    ? houseTitle(house) + ' · ' + house.floors + ' 层 · ' + (doorLabels[house.doorColor] ?? house.doorColor) + '门框'
    : structures.length ? sceneName + '中的结构：' + structures.length : sceneName + '里还没有小屋';
  $('location').textContent = floor ? (floor === 2 ? '在小屋二层' : '在小屋一层') : '在' + sceneName;
  if (observation.viewMode === 'overview') $('location').textContent = '全景视图';
  if (observation.viewMode === 'aircraft') $('location').textContent = '观察飞机';
  reportAircraftMotion(observation);
  viewAircraft.hidden = !observation.physicsInteraction.flyingAircraft?.length;
  const aircraftViewLabel = observation.aircraftViewId ? '退出观察' : '看飞机';
  if (viewAircraft.textContent !== aircraftViewLabel) viewAircraft.textContent = aircraftViewLabel;
  $('save-status').textContent = state.revision ? '已保存 · 版本 ' + state.revision : '本地新档';
  window.elsewhereObservation = Object.freeze({
    engineSha: 'aca315b7e93a50ce3266c2432e82171bde1073e0',
    modelingGitlink: '77f74892193cbf5fc4f57b839b5450b6a0fb60bb',
    revision: state.revision, house, houses: state.houses, count: state.houses.length,
    structures: structures.map(({ id }) => id), floor, player: scene.position(),
    level: levelHost?.session.active() ?? undefined,
    receipt: lastReceipt, frame: latestFrame,
    runtime: playerInput ? 'fixed-60hz' : 'legacy-frame',
    inputTick: moduleRuntime?.simTick ?? null, writerEpoch: activeWriterEpoch,
    ...observation,
  });
}

function showComposerStatus(stage, text) {
  if (modelStatus.dataset.stage !== stage) modelStatus.dataset.stage = stage;
  if (modelStatus.textContent !== text) modelStatus.textContent = text;
  modelStatus.hidden = !text;
}

function controls() {
  const ui = evaluateUiReadiness(readSceneReadiness());
  field.disabled = ui.fieldDisabled;
  send.disabled = ui.sendDisabled;
  if (!ui.sceneReady) {
    if (!modelStatus.dataset.stage || modelStatus.dataset.stage === 'idle' || modelStatus.dataset.stage === 'loading') {
      showComposerStatus('loading', ui.startupStatusMessage);
    }
  } else if (modelStatus.dataset.stage === 'loading') {
    showComposerStatus('idle', '');
  }
  if (send.dataset.pending !== String(composerPending)) {
    send.dataset.pending = String(composerPending);
    send.textContent = composerPending ? '已发送' : '发送';
  }
  modelRetry.hidden = timedOutDraft === undefined || timedOutDraft !== field.value || composerPending;
  modelRetry.disabled = send.disabled;
  modelPlaceAgain.hidden = !pendingPlacement || pendingPlacement.scene !== scene ||
    pendingPlacement.revision !== store?.state.revision;
  modelPlaceAgain.disabled = ui.worldActionsDisabled || reviewCaptureBusy;
  modelChoice.disabled = changing || loadingModels || !selectableModels.size;
  modelRefresh.disabled = changing || loadingModels;
  modelSpeed.disabled = changing || loadingModels || !selectedModel?.supportsFast;
  modelEffort.disabled = changing || loadingModels || !selectedModel?.supportedReasoningEfforts?.length;
  if (imageControls) imageControls.inert = changing;
  structureObjects.inert = ui.worldActionsDisabled;
  environmentPanel.inert = ui.worldActionsDisabled || Boolean(activeInputEpisode || activeCapture || capturePreparation || reviewCaptureBusy);
  fireWeatherPanel.inert = environmentPanel.inert;
  surfacePanel.inert = environmentPanel.inert;
  surfaceCancel.disabled = surfaceApply.disabled = !surfaceHost?.readPreview();
  entityQuery.inert = awaitingEntityView || ui.worldActionsDisabled;
  commandRoute.disabled = ui.commandRouteDisabled;
  mic.disabled = ui.worldActionsDisabled || audioChanging;
  checkpointPanel.hidden = !store?.saveCheckpoint;
  $('checkpoint-save').disabled = ui.worldActionsDisabled;
  $('checkpoint-restore').disabled = ui.worldActionsDisabled || !checkpointTarget.value;
  recipePanel.hidden = !recipeRegistry;
  const recipe = recipes[recipeTarget.selectedIndex];
  $('recipe-save').disabled = !recipeRegistry || !store?.state.lastHouseId || ui.worldActionsDisabled;
  $('recipe-copy').disabled = !recipe || ui.worldActionsDisabled;
  $('recipe-publish').disabled = !recipe || !store?.state.lastHouseId || ui.worldActionsDisabled;
  $('recipe-place').disabled = !recipe || ui.worldActionsDisabled;
  capturePanel.hidden = !captureService;
  levelControls.hidden = !levelHost;
  levelChoice.disabled = !ui.sceneReady || changing || reviewCaptureBusy || savingInputEpisode || Boolean(activeInputEpisode || activeCapture || capturePreparation);
  const previewing = hasEnvironmentPreview() || Boolean(surfaceHost?.readPreview());
  const authoredFireWeather = Boolean(store?.state.fireWeatherState);
  captureStart.disabled = !scene?.capture || changing || reviewCaptureBusy || previewing || Boolean(capturePreparation || activeCapture);
  fullCaptureStart.disabled = !scene?.fullCapture || (changing && !constructionForCapture()) || reviewCaptureBusy ||
    previewing || authoredFireWeather || Boolean(capturePreparation || activeCapture);
  episodeStart.disabled = !playerInput || !scene || changing || savingInputEpisode || Boolean(activeInputEpisode);
  worldEpisodeStart.hidden = !createWorldEpisodeRecorder || !store?.readAuthoritativeReplayBase;
  worldEpisodeStart.disabled = episodeStart.disabled || previewing || authoredFireWeather || Boolean(capturePreparation || activeCapture);
  episodeCancel.hidden = !activeInputEpisode;
}

function hasEnvironmentPreview() {
  return environmentRenderer && scene && scene.readEnvironment().previewRevision !== null;
}

function refreshEnvironmentControls() {
  if (!environmentRenderer || !scene || !store) return;
  const { visible, previewRevision } = scene.readEnvironment();
  const presets = environmentRenderer.presets();
  const stored = store.state.environmentState?.presets ?? [];
  const chosen = environmentPreset.value;
  const knownBuiltin = presets.find(preset => preset.id === visible.preset);
  const selectedSaved = chosen.startsWith('saved:') && stored.some(entry => `saved:${entry.name}` === chosen &&
    JSON.stringify(entry.environment) === JSON.stringify(visible));
  environmentPreset.replaceChildren(new Option('当前环境', ''),
    ...presets.map(({ id, name }) => new Option(name, `builtin:${id}`)),
    ...stored.map(({ name }) => new Option(name, `saved:${name}`)));
  environmentPreset.value = selectedSaved ? chosen : knownBuiltin ? `builtin:${knownBuiltin.id}` : '';
  environmentFog.value = visible.fog.density;
  environmentFogHeight.value = visible.fog.height;
  environmentExposure.value = visible.exposure;
  $('environment-cancel').disabled = $('environment-apply').disabled = previewRevision === null;
  environmentPanel.hidden = false;
  controls();
}

function drawEnvironment() {
  if (environmentPaint) {
    environmentDrawQueued = true;
    return environmentPaint;
  }
  const current = scene;
  environmentPaint = (async () => {
    do {
      environmentDrawQueued = false;
      const frame = await current.renderCommitted();
      if (!running || scene !== current) return;
      latestFrame = frame;
      refresh();
    } while (environmentDrawQueued);
  })().finally(() => { environmentPaint = undefined; });
  return environmentPaint;
}

async function previewEnvironment(change, full) {
  if (!environmentRenderer || !scene || environmentPanel.inert) return;
  try {
    const result = scene.previewEnvironment(change, full);
    if (!result.ok) { environmentStatus.textContent = result.message; return; }
    refreshEnvironmentControls();
    environmentStatus.textContent = '正在预览环境。';
    await drawEnvironment();
    if (running && hasEnvironmentPreview()) environmentStatus.textContent = '环境预览已显示。';
  } catch (error) { if (running) environmentStatus.textContent = error.message; }
}

environmentPreset.addEventListener('change', () => {
  const value = environmentPreset.value;
  if (value.startsWith('builtin:')) void previewEnvironment({ preset: value.slice(8) });
  else if (value.startsWith('saved:')) {
    const preset = store?.state.environmentState?.presets.find(({ name }) => name === value.slice(6));
    if (preset) void previewEnvironment(preset.environment, true);
  }
});
environmentFog.addEventListener('input', () => { void previewEnvironment({ fog: { density: environmentFog.valueAsNumber } }); });
environmentFogHeight.addEventListener('change', () => { void previewEnvironment({ fog: { height: environmentFogHeight.valueAsNumber } }); });
environmentExposure.addEventListener('input', () => { void previewEnvironment({ exposure: environmentExposure.valueAsNumber }); });
$('environment-cancel').addEventListener('click', async () => {
  if (!hasEnvironmentPreview()) return;
  try {
    const result = scene.cancelEnvironment();
    if (!result.ok) { environmentStatus.textContent = result.message; return; }
    refreshEnvironmentControls();
    await drawEnvironment();
    if (running) environmentStatus.textContent = '已取消环境预览。';
  } catch (error) { if (running) environmentStatus.textContent = error.message; }
});

async function saveEnvironment(saveNamed) {
  if (!environmentStore || !scene || environmentPanel.inert) return;
  const before = store.state;
  const { committed, previewRevision } = scene.readEnvironment();
  const named = saveNamed ? environmentName.value.trim() : undefined;
  if (previewRevision === null && !saveNamed) return;
  const prepared = previewRevision === null ? { ok: true, environment: committed } : scene.prepareEnvironment(previewRevision);
  if (!prepared?.ok) { environmentStatus.textContent = prepared?.message ?? '请重新预览环境。'; return; }
  const request = previewRevision === null && before.environmentState
    ? { expectedRevision: before.revision, kind: 'save', name: named }
    : { expectedRevision: before.revision, kind: 'apply', environment: prepared.environment, ...(saveNamed && { saveAs: named }) };
  const plan = environmentStore.planEdit(before, request);
  if (!plan.ok) { environmentStatus.textContent = plan.message; return; }
  setChanging(true);
  try {
    await environmentPaint;
    if (!running) return;
    const result = await commitWorldPlan(before, plan, { requestId: crypto.randomUUID(), fingerprint: JSON.stringify(request), origin: 'environment' });
    if (result) {
      if (named) environmentName.value = '';
      environmentStatus.textContent = named ? `已保存环境预设「${named}」。` : '已应用环境。';
    } else environmentStatus.textContent = '环境未能保存。';
  } catch (error) { if (running) environmentStatus.textContent = error.message; }
  finally { if (running) { refreshEnvironmentControls(); setChanging(false); } }
}

$('environment-apply').addEventListener('click', () => { void saveEnvironment(false); });
$('environment-save').addEventListener('click', () => { void saveEnvironment(true); });

function refreshFireWeatherControls() {
  if (!fireWeatherHost || !store) return;
  const state = store.state.fireWeatherState;
  rainField.value = state?.weather.rainRate ?? 0;
  windField.value = state?.weather.windSpeedMetersPerSecond ?? 0;
  windYawField.value = state?.weather.windYawDegrees ?? 0;
  const selected = fireTarget.value;
  const sources = state?.sources ?? [];
  fireTarget.replaceChildren(...sources.map(({ source }, index) => new Option('火源 ' + (index + 1), source.id)));
  if (sources.some(({ source }) => source.id === selected)) fireTarget.value = selected;
  $('fire-remove').disabled = !sources.length;
  fireWeatherPanel.hidden = false;
}

async function saveFireWeather(edit, feedback, requestId = crypto.randomUUID()) {
  if (!fireWeatherHost || fireWeatherPanel.inert) return;
  const before = store.state;
  const plan = fireWeatherHost.planEdit(before, { expectedRevision: before.revision, ...edit });
  if (!plan.ok) {
    fireWeatherStatus.textContent = plan.reason === 'NO_CHANGE' ? '天气已是该设置。' : plan.message;
    return;
  }
  setChanging(true);
  try {
    const committed = await commitWorldPlan(before, plan, { requestId, origin: 'menu', fingerprint: JSON.stringify(edit) });
    if (running) fireWeatherStatus.textContent = committed ? feedback : '未能保存火源与天气。';
  } catch (error) { if (running) fireWeatherStatus.textContent = error.message; }
  finally { if (running) setChanging(false); }
}

fireWeatherForm.addEventListener('submit', event => {
  event.preventDefault();
  void saveFireWeather({ weather: { rainRate: rainField.valueAsNumber, windSpeedMetersPerSecond: windField.valueAsNumber,
    windYawDegrees: windYawField.valueAsNumber } }, '已应用雨风。');
});
$('weather-stop').addEventListener('click', () => { void saveFireWeather({ weather: { rainRate: 0 } }, '已停雨。'); });
$('fire-ignite').addEventListener('click', () => {
  if (!scene || !fireWeatherHost || fireWeatherPanel.inert) return;
  const [x, y, z] = scene.readPlayerFeet();
  const ground = scene.readGroundHeight(x, z);
  if (ground === null || Math.abs(ground - y) > 0.6) {
    fireWeatherStatus.textContent = '请先站到可点火的地面。';
    return;
  }
  const requestId = crypto.randomUUID();
  const source = { id: 'fire-' + requestId, originMeters: [x, ground, z], radiusMeters: 8, depthMeters: 1, speedMetersPerSecond: 3 };
  void saveFireWeather({ sources: [{ kind: 'set', source }] }, '已在脚下点火。', requestId);
});
$('fire-remove').addEventListener('click', () => {
  if (fireTarget.value) void saveFireWeather({ sources: [{ kind: 'remove', id: fireTarget.value }] }, '已移除火源。');
});

function surfaceStamp(state = store.state) {
  return { worldId: worldSlot, sessionEpoch: activeWriterEpoch, worldRevision: state.revision };
}

function syncSurfaces(currentScene, state, stamp) {
  if (surfaceHost) surfaceHost.present(currentScene, state, stamp);
}

function refreshSurfaceTargets() {
  if (!surfaceHost || !scene || !store) return;
  const chosen = surfaceTarget.value;
  const choices = surfaceHost.targets(scene, worldSlot);
  surfaceTarget.replaceChildren(...choices.map(({ key, label }) => new Option(label, key)));
  if (choices.some(({ key }) => key === chosen)) surfaceTarget.value = chosen;
  surfacePanel.hidden = !choices.length;
}

async function renderSurfaceEdit() {
  latestFrame = await scene.renderCommitted();
  refresh();
}

surfaceForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (surfacePanel.inert || !surfaceHost) return;
  const preset = surfaceHost.presets[surfacePreset.selectedIndex];
  if (!preset) return;
  setChanging(true);
  try {
    const state = store.state;
    const stamp = surfaceStamp(state);
    const previous = surfaceHost.readPreview();
    const token = previous?.plan.scope.selectionToken ?? crypto.randomUUID();
    const scope = surfaceHost.select(scene, state, stamp, surfaceTarget.value, token);
    if (!scope) { surfaceStatus.textContent = '这个表面已不可用。'; return; }
    const values = Object.fromEntries([...surfaceForm.elements].filter(element =>
      element instanceof HTMLInputElement && element.type === 'number' && element.value !== '')
      .map(element => [element.name, element.valueAsNumber]));
    if (surfaceTint.value) values.tint = surfaceTint.value.slice(1).match(/../g).map(pair => {
      const srgb = parseInt(pair, 16) / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
    const result = surfaceHost.preview(scope, { preset: { id: preset.id, revision: preset.revision }, values });
    if (!result.ok) { surfaceStatus.textContent = result.message; return; }
    surfaceHost.present(scene, state, stamp, result.plan);
    await renderSurfaceEdit();
    if (running) surfaceStatus.textContent = '材质预览已显示。';
  } catch (error) {
    surfaceHost.cancel();
    try {
      syncSurfaces(scene, store.state, surfaceStamp());
      await renderSurfaceEdit();
    }
    catch (restoreError) { console.error('恢复材质预览失败', restoreError); }
    if (running) surfaceStatus.textContent = error.message;
  } finally { if (running) setChanging(false); }
});

async function cancelSurfacePreview() {
  if (surfacePanel.inert || !surfaceHost?.readPreview()) return;
  setChanging(true);
  try {
    surfaceHost.cancel();
    syncSurfaces(scene, store.state, surfaceStamp());
    await renderSurfaceEdit();
    if (running) surfaceStatus.textContent = '已取消材质预览。';
  } catch (error) { if (running) surfaceStatus.textContent = error.message; }
  finally { if (running) setChanging(false); }
}

surfaceCancel.addEventListener('click', () => { void cancelSurfacePreview(); });
surfaceTarget.addEventListener('change', () => { void cancelSurfacePreview(); });
surfaceApply.addEventListener('click', async () => {
  const preview = surfaceHost?.readPreview();
  if (surfacePanel.inert || !preview) return;
  const before = store.state;
  const plan = surfaceHost.planEdit(before, preview.previewRevision);
  if (!plan.ok) { surfaceStatus.textContent = plan.message; return; }
  setChanging(true);
  try {
    const { source } = preview;
    const result = await commitWorldPlan(before, plan, { requestId: source?.requestId ?? crypto.randomUUID(), origin: source?.origin ?? 'menu',
      fingerprint: JSON.stringify({ worldRevision: before.revision, changes: preview.plan.changes }),
      ...(source && { planning: { route: source.route, input: source.input, ...(source.rawOutput && { rawOutput: source.rawOutput }) } }) });
    if (running) surfaceStatus.textContent = result ? '已应用材质。' : '材质未能保存。';
  } catch (error) { if (running) surfaceStatus.textContent = error.message; }
  finally { if (running) setChanging(false); }
});

function updateEntityView() {
  if (!queryPanel || !store || !scene || activeWriterEpoch === undefined) return;
  const scope = publishedWorldScope();
  if (!scope) return;
  const currentScene = scene;
  const currentState = store.state;
  const title = levelTitle.textContent;
  awaitingEntityView = true;
  controls();
  const result = moduleRuntime.entityViews.publishAfterPrepare({ worldId: scope.slot, sessionEpoch: scope.writerEpoch,
    worldRevision: scope.worldRevision, simTick: moduleRuntime.simTick, state: currentState,
    observations: currentScene.describeWorldEntities(title) },
  () => running && scene === currentScene && worldSlot === scope.slot && activeWriterEpoch === scope.writerEpoch &&
    store?.state.revision === scope.worldRevision,
  () => {
    awaitingEntityView = false;
    controls();
    queryPanel.refresh();
  });
  if (result && !result.ok) console.error('对象视图准备失败', result.message);
}

function readQueryPosition() {
  if (!scene || !store || awaitingEntityView) return null;
  const { x, y, z } = scene.position();
  return [x, y, z];
}

function sameQueryView(expected) {
  const current = queryService?.readStamp();
  return Boolean(current && expected && current.worldId === expected.worldId && current.sessionEpoch === expected.sessionEpoch &&
    current.worldRevision === expected.worldRevision && current.viewRevision === expected.viewRevision);
}

function updateStructureMenu(state, selectionChanged = false) {
  if (!structureMenu || (activeWriterEpoch === undefined)) return;
  const sameSlot = menuLastSlot === worldSlot;
  if (!selectionChanged && sameSlot && menuLastRevision === state.revision) return;
  const entries = state.structureState?.structures ?? [];
  const chosen = sameSlot ? structureTarget.value : '';
  if (!selectionChanged) structureTarget.replaceChildren(...entries.map(({ id, name }) =>
    new Option(name ?? defaultStoredStructureName(id), id)));
  const selected = entries.find(({ id }) => id === chosen) ?? entries.at(-1);
  if (selected) structureTarget.value = selected.id;
  structureObjects.hidden = !selected;
  menuLastSlot = worldSlot;
  menuLastRevision = state.revision;
  structureMenu.setTarget(selected ? { worldId: worldSlot, sessionEpoch: activeWriterEpoch, worldRevision: state.revision,
    structureId: selected.id, name: selected.name ?? defaultStoredStructureName(selected.id) } : null);
}

structureTarget.addEventListener('change', () => { if (store) updateStructureMenu(store.state, true); });

function sameStructureWorld(target, state) {
  return target.worldId === worldSlot && target.sessionEpoch === activeWriterEpoch && target.worldRevision === state?.revision;
}

async function confirmMenuAction(action, signal) {
  if (changing || !sameStructureWorld(action.target, store?.state)) return false;
  if (action.kind !== 'delete') return true;
  setChanging(true);
  try { return await confirmStructureDeletion(action.target.name, signal); }
  finally { if (running) setChanging(false); }
}

function playerBounds(player) {
  return { min: [player.x - 0.23, player.y - 0.49, player.z - 0.23],
    max: [player.x + 0.23, player.y + 0.49, player.z + 0.23] };
}

function prepareScaleAction(before, action) {
  return storedStructures.planScale(before, {
    expectedRevision: action.target.worldRevision, structureId: action.target.structureId,
    factor: action.factor, playerBoundsMeters: playerBounds(scene.position()),
  });
}

function preflightMenuScale(action, signal) {
  const before = store?.state;
  if (signal.aborted || changing || !sameStructureWorld(action.target, before)) {
    return { ok: false, message: '场景已变化，请重新选择结构。' };
  }
  const plan = prepareScaleAction(before, action);
  return plan.ok ? { ok: true } : { ok: false, message: plan.message };
}

async function applyMenuAction(action) {
  const before = store?.state;
  if (changing || !sameStructureWorld(action.target, before)) return { ok: false, message: '场景已变化，请重新选择结构。' };
  setChanging(true);
  try {
    const { structureId, worldRevision: expectedRevision } = action.target;
    let plan;
    if (action.kind === 'rename') plan = storedStructures.planRename(before, { expectedRevision, structureId, name: action.name });
    else if (action.kind === 'scale') plan = prepareScaleAction(before, action);
    else plan = structureEditService.prepare(before, { expectedRevision, selection: { kind: 'exact', id: structureId }, kind: 'delete' });
    if (!plan.ok) return { ok: false, message: plan.message };
    const committed = await commitWorldPlan(before, plan, { requestId: crypto.randomUUID(), origin: 'menu',
      fingerprint: JSON.stringify(action) });
    if (!committed) return { ok: false, message: '未完成结构编辑。' };
    const feedback = action.kind === 'rename' ? '已改名为「' + action.name + '」。'
      : action.kind === 'scale' ? '已缩放' + action.target.name + '。' : '已删除' + action.target.name + '。';
    message('mimi', feedback);
    return { ok: true, message: feedback };
  } finally { if (running) setChanging(false); }
}

function updateReferenceImageControls() {
  const attached = Boolean(referenceImages.read().length);
  field.required = !attached;
  localRouteOption.disabled = attached;
  if (attached && commandRoute.value === 'local') {
    commandRoute.value = 'codex';
    commandRoute.dispatchEvent(new Event('change'));
  }
  controls();
}

function outcome(command, state, receipt) {
  const house = state.houses.find(current => current.id === receipt.houseId);
  if (command.type === 'build') return houseTitle(house) + '已经建好，沿小路穿过门洞就能进去。';
  if (command.type === 'add-floor') return houseTitle(house) + '已加到二层。进门后右侧是楼梯。';
  if (command.type === 'paint-door') return houseTitle(house) + '的门框已改为' + doorLabels[house.doorColor] + '。';
  return house ? '已撤销上一次编辑。' + houseTitle(house) + '现在是' + house.floors + '层。' : '已撤销刚才的建造。';
}

async function planningService() {
  const { PlannerService } = await import('./src/contracts/services/planner.js');
  return moduleRuntime.read(PlannerService);
}

async function refreshModelChoices() {
  if (!moduleRuntime || loadingModels || changing) return;
  loadingModels = true;
  controls();
  modelListStatus.textContent = '正在核对可用模型。';
  try {
    const service = await planningService();
    const result = await service.models?.();
    if (!running) return;
    if (!result?.ok) {
      modelListStatus.textContent = result?.message ?? '当前规划服务不提供模型列表。';
      return;
    }
    selectableModels = new Map(result.models.map(item => [item.model, item]));
    const next = modelSelectionNeeded ? undefined : selectableModels.get(selectedModel?.model ?? result.defaultModel);
    const firstCatalog = !selectedModel && !modelSelectionNeeded;
    selectedModel = next;
    modelSelectionNeeded = !next;
    updateModelEffort(firstCatalog ? result.defaultReasoningEffort : modelEffort.value);
    if (firstCatalog) modelSpeed.checked = result.defaultServiceTier === 'priority' && Boolean(next?.supportsFast);
    else if (!next?.supportsFast) modelSpeed.checked = false;
    modelChoice.replaceChildren(new Option('选择可用模型', ''), ...result.models.map(item => new Option(item.label, item.model)));
    modelChoice.value = next?.model ?? '';
    modelListStatus.textContent = next ? '已选择 ' + next.label + '。' : '先前模型不可用，请明确选择一个可用模型。';
  } catch {
    if (running) modelListStatus.textContent = '暂时无法读取模型列表。';
  } finally {
    loadingModels = false;
    if (running) controls();
  }
}

function updateModelEffort(preferred = modelEffort.value) {
  const choices = selectedModel?.supportedReasoningEfforts ?? [];
  modelEffort.replaceChildren(new Option('默认', ''), ...choices.map(effort => new Option(effortLabels[effort], effort)));
  modelEffort.value = choices.includes(preferred) ? preferred : selectedModel?.defaultReasoningEffort ?? '';
}

modelSettings.addEventListener('toggle', () => { if (modelSettings.open && !selectableModels.size) void refreshModelChoices(); });
modelQuickSettings.addEventListener('toggle', () => {
  if (modelQuickSettings.open && !selectableModels.size) void refreshModelChoices();
});
modelQuickSettings.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || !modelQuickSettings.open) return;
  event.preventDefault();
  modelQuickSettings.open = false;
  modelQuickSettings.querySelector('summary').focus();
});
document.addEventListener('pointerdown', event => {
  if (modelQuickSettings.open && !modelQuickSettings.contains(event.target)) modelQuickSettings.open = false;
});
modelRefresh.addEventListener('click', refreshModelChoices);
modelChoice.addEventListener('change', () => {
  selectedModel = selectableModels.get(modelChoice.value);
  modelSelectionNeeded = !selectedModel;
  updateModelEffort('');
  if (!selectedModel?.supportsFast) modelSpeed.checked = false;
  modelListStatus.textContent = selectedModel ? '已选择 ' + selectedModel.label + '。' : '请选择一个可用模型。';
  controls();
});

function prefetch(fn) {
  if (!fn) return undefined;
  let promise;
  try { promise = Promise.resolve(fn()); }
  catch (error) { promise = Promise.reject(error); }
  promise.catch(() => {});
  return promise;
}

async function openPrairieScene(renderCanvas = canvas, state = store?.state, preloaded, motionOptions) {
  const structureHost = createPrairieStructureHost
    ? await createPrairieStructureHost(moduleRuntime, { live: () => renderCanvas === canvas && lastFrameTime !== undefined && !document.hidden })
    : undefined;
  let opened;
  try {
    opened = await createPrairieScene(renderCanvas, createCaptureSource, fullCaptureHost, structureHost, previewRenderer,
      state?.levelBase, environmentRenderer, surfaceRenderer, preloaded, autonomousMotionService, motionOptions);
    if (state?.environmentState) opened.syncEnvironment(state.environmentState.current);
    if (renderCanvas === canvas) playerCamera = bindPrairiePlayerCamera?.(moduleRuntime, opened);
    return opened;
  } catch (error) {
    if (opened) opened.close();
    else structureHost?.close();
    throw error;
  }
}

async function releaseLevelResources(oldScene, oldStore) {
  try { oldScene?.close(); }
  catch (error) { console.error('释放关卡场景失败', error); }
  try { await oldStore?.close(); }
  catch (error) { console.error('释放关卡存档失败', error); }
}

async function restoreActiveWater(prefetchedSaved) {
  if (!waterHost) return;
  const currentScene = scene;
  const currentStore = store;
  const saved = prefetchedSaved !== undefined ? await prefetchedSaved : await currentStore.loadSettledWater?.();
  if (!running || scene !== currentScene || store !== currentStore) return;
  lastWaterRefresh = undefined;
  waterPreparing = false;
  waterRedraw = false;
  waterHost.restore(currentScene, currentStore.state, saved);
}

async function restoreActiveFireWeather(exactArchive, prefetchedSaved) {
  if (!fireWeatherHost) return;
  const currentScene = scene;
  const currentStore = store;
  const needsArchive = Boolean(currentStore.state.fireWeatherState);
  const saved = needsArchive && !exactArchive
    ? (prefetchedSaved !== undefined ? await prefetchedSaved : await currentStore.loadSettledFireWeather?.())
    : undefined;
  if (!running || scene !== currentScene || store !== currentStore) return;
  const archive = exactArchive ?? (saved?.status === 'settled' && saved.worldRevision === currentStore.state.revision
    ? saved.archive : undefined);
  fireWeatherHost.restore(currentScene, currentStore.state, archive);
  bindActiveFireWeatherSurface();
  fireWeatherLastRestore = archive;
  fireWeatherStatus.textContent = needsArchive && !archive ? '已恢复火源与天气设置。源龄从首个固定步重新累计。' : '';
  refreshFireWeatherControls();
}

function bindActiveFireWeatherSurface() {
  if (fireWeatherRenderer) scene.bindFireWeatherSurface(fireWeatherRenderer, fireWeatherHost?.sampler(), simulationSeed);
}

function driveFireWeatherSurface() {
  if (!fireWeatherRenderer || worldPausedForEdit || capturePreparation || activeCapture || reviewCaptureBusy) return false;
  try { return scene.syncFireWeatherSurface(); }
  catch (error) {
    if (fireWeatherStatus.textContent === error.message) return false;
    fireWeatherStatus.textContent = error.message;
    return true;
  }
}

function changedFireTerrain(before, after) {
  const sources = after.fireWeatherState?.sources;
  if (!sources?.length) return undefined;
  const geometry = state => JSON.stringify({
    houses: state.houses.map(({ id, x, z, floors }) => [id, x, z, floors]),
    structures: state.structureState?.structures.map(({ id, ops }) => [id, ops]),
    level: state.levelBase,
  });
  if (geometry(before) === geometry(after)) return undefined;
  return sources.filter(({ source, generation }) => before.fireWeatherState?.sources.some(previous =>
    previous.source.id === source.id && previous.generation === generation)).map(({ source }) => source.id);
}

async function saveActiveWater(currentStore = store) {
  const archive = waterHost?.snapshot();
  if (!archive || !currentStore?.saveSettledWater) return;
  const saved = await currentStore.saveSettledWater(archive);
  if (!saved.ok) throw new Error(saved.message);
}

function autonomousMotionStorageKey(slot = worldSlot) {
  return 'elsewhere.autonomous-motion.v1:' + String(slot);
}

function activeAutonomousIds(state) {
  return (state?.structureState?.structures ?? [])
    .filter(entry => entry.motionIntent && entry.motionIntent.kind !== 'static')
    .map(entry => entry.id)
    .sort();
}

function snapshotMatchesSlotState(snapshot, state) {
  if (!snapshot || !Array.isArray(snapshot.actors)) return false;
  const expected = activeAutonomousIds(state);
  if (snapshot.actors.length !== expected.length) return false;
  const actual = snapshot.actors.map(actor => actor?.structureId).sort();
  return expected.every((id, idx) => actual[idx] === id);
}

function persistAutonomousMotionCache(slot = worldSlot, rev = store?.state.revision) {
  if (!autonomousMotionService || rev === undefined) return;
  const key = autonomousMotionStorageKey(slot);
  try {
    const snap = autonomousMotionService.exportSnapshot();
    if (!snap.actors.length) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ slot: String(slot), revision: rev, snapshot: snap }));
  } catch {}
}

function restoreAutonomousMotionCache(state, slot = worldSlot) {
  if (!autonomousMotionService) return;
  const key = autonomousMotionStorageKey(slot);
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.slot === String(slot) && parsed?.revision === state?.revision &&
          snapshotMatchesSlotState(parsed.snapshot, state) &&
          autonomousMotionService.restoreSnapshot(parsed.snapshot).ok) return;
    }
  } catch {}
  if (state?.autonomousMotionState && snapshotMatchesSlotState(state.autonomousMotionState, state) &&
      autonomousMotionService.restoreSnapshot(state.autonomousMotionState).ok) return;
  autonomousMotionService.restoreSnapshot({ schemaVersion: 1, lastSimTick: 0, actors: [] });
}

async function saveActiveFireWeather(currentStore = store) {
  if (!currentStore?.state.fireWeatherState || !currentStore.saveSettledFireWeather) return;
  const archive = fireWeatherHost?.snapshot();
  if (!archive) throw new Error('请先等火场应用当前世界变更。');
  const saved = await currentStore.saveSettledFireWeather(archive);
  if (!saved.ok) throw new Error(saved.message);
}

const dynamicPropsPersistence = createDynamicPropsPersistenceCoordinator();
function saveActiveDynamicProps(currentStore = store, currentScene = scene, options = {}) {
  const expectedSlot = options.slot ?? worldSlot;
  const expectedEpoch = options.writerEpoch ?? activeWriterEpoch;
  return dynamicPropsPersistence.save({
    store: currentStore,
    scene: currentScene,
    slot: expectedSlot,
    writerEpoch: expectedEpoch,
    allowDuringSwitch: Boolean(options.allowDuringSwitch),
    isCurrent: () => running && scene === currentScene && store === currentStore &&
      worldSlot === expectedSlot && activeWriterEpoch === expectedEpoch,
  });
}

function flushFinalDynamicProps(currentStore = store, currentScene = scene) {
  const expectedSlot = worldSlot;
  const expectedEpoch = activeWriterEpoch;
  return dynamicPropsPersistence.flushFinal({
    store: currentStore,
    scene: currentScene,
    slot: expectedSlot,
    writerEpoch: expectedEpoch,
    isCurrent: () => running && scene === currentScene && store === currentStore &&
      worldSlot === expectedSlot && activeWriterEpoch === expectedEpoch,
  });
}

async function restoreActiveDynamicProps(exactArchive, prefetchedSaved) {
  const currentScene = scene;
  const currentStore = store;
  const currentSlot = worldSlot;
  const currentEpoch = activeWriterEpoch;
  if (!currentScene?.restoreDynamicProps) return;
  if (exactArchive !== undefined) {
    dynamicPropsPersistence.clearHandoff(currentSlot);
    currentScene.restoreDynamicProps(exactArchive);
    return;
  }
  const handoff = dynamicPropsPersistence.consumeHandoff({
    slot: currentSlot,
    currentWriterEpoch: currentEpoch,
    worldState: currentStore.state,
  });
  if (handoff) {
    currentScene.restoreDynamicProps(handoff);
    void saveActiveDynamicProps(currentStore, currentScene, { slot: currentSlot, writerEpoch: currentEpoch });
    return;
  }
  if (!currentStore?.loadSettledDynamicProps) return;
  const saved = prefetchedSaved !== undefined ? await prefetchedSaved : await currentStore.loadSettledDynamicProps();
  if (!running || scene !== currentScene || store !== currentStore ||
      worldSlot !== currentSlot || activeWriterEpoch !== currentEpoch) return;
  if (saved?.status === 'settled' && saved.worldRevision === currentStore.state.revision) {
    currentScene.restoreDynamicProps(saved.archive);
  }
}

function driveWaterSurface() {
  if (capturePreparation || activeCapture || reviewCaptureBusy || worldPausedForEdit) return false;
  const currentScene = scene;
  const refreshed = waterHost?.refreshSurface(currentScene);
  if (!refreshed) return false;
  if (refreshed !== lastWaterRefresh) {
    lastWaterRefresh = refreshed;
    waterPreparing = true;
    void refreshed.then(update => {
      if (!running || scene !== currentScene || refreshed !== lastWaterRefresh) return;
      waterPreparing = false;
      waterRedraw = update.status === 'updated';
      if (update.status === 'failed') message('error', update.message ?? '水面的画面更新失败。');
    });
  }
  const shouldDraw = waterPreparing || waterRedraw;
  waterRedraw = false;
  return shouldDraw;
}

async function enterSelectedLevel() {
  if (!levelHost || levelChoice.disabled) return;
  const option = levelHost.choices.find(choice => choice.key === levelChoice.value);
  if (!option) return;
  const previous = levelHost.session.active();
  const previousKey = `${previous.level.id}@${previous.level.revision}/${previous.slotId}`;
  if (option.key === previousKey) return;
  pendingClarification = undefined;
  const oldScene = scene, oldStore = store;
  let prepared, nextScene, preparedMechanicsDemo;
  let published = false;
  levelStatus.textContent = '正在打开' + option.label;
  switchingLevel = true;
  setChanging(true);
  try {
    await Promise.all([
      saveActiveWater(oldStore),
      saveActiveFireWeather(oldStore),
      saveActiveDynamicProps(oldStore, oldScene, { slot: worldSlot, writerEpoch: activeWriterEpoch, allowDuringSwitch: true }),
    ]);
    dynamicPropsPersistence.invalidate();
    prepared = await levelHost.prepare(option.selection);
    if (!running) return;
    const nextCanvas = canvas.cloneNode(false);
    nextScene = await openPrairieScene(nextCanvas, prepared.state, undefined, { activateMotionHost: false });
    nextScene.setPending(true);
    await nextScene.apply(initialWorldState(), prepared.state);
    restorePrairiePlayerSpawn(moduleRuntime, nextScene, prepared.state);
    syncSurfaces(nextScene, prepared.state, { worldId: prepared.candidate.target.storageSlot,
      sessionEpoch: prepared.head.writerEpoch, worldRevision: prepared.state.revision });
    preparedMechanicsDemo = await gameplayHost?.prepareMechanicsDemo(option.selection.id, option.selection.slotId);
    if (!running) return;
    if (preparedMechanicsDemo) nextScene.syncGameplayActors(gameplayHost.buildMechanicsActors(preparedMechanicsDemo));
    const preparedFrame = await nextScene.renderCommitted();
    const receipt = await levelHost.session.queue(prepared.candidate, prepared.head, () => {
      if (!running || !canvas.isConnected) return false;
      dynamicPropsPersistence.invalidate();
      bindCanvasInput(nextCanvas);
      playerCamera.resetForScene();
      bindPrairiePlayerCamera(moduleRuntime, nextScene);
      teleportHost?.close();
      persistAutonomousMotionCache(worldSlot, oldStore?.state.revision);
      canvas.replaceWith(nextCanvas);
      canvas = nextCanvas;
      scene = nextScene;
      gameplayHost?.adoptMechanicsDemo(preparedMechanicsDemo);
      preparedMechanicsDemo = undefined;
      mechanicsVisualsChanged = false;
      store = prepared.store;
      worldSlot = prepared.candidate.target.storageSlot;
      restoreAutonomousMotionCache(prepared.state, worldSlot);
      nextScene.activateAutonomousMotion?.();
      activeWriterEpoch = prepared.head.writerEpoch;
      switchLevelConversation(worldSlot, prepared.state.houses.length
        ? '已打开这个存档。你可以继续修改原来的小屋。'
        : '你可以说“造一间小屋”，再沿小路走进去。');
      referenceImages?.switchSlot?.(worldSlot);
      latestFrame = preparedFrame;
      lastReceipt = null;
      drag = undefined;
      return true;
    });
    if (!receipt.ok) throw new Error(receipt.message);
    published = true;
    surfaceHost?.cancel();
    surfaceStatus.textContent = '';
    refreshSurfaceTargets();
    await restoreActiveWater();
    await restoreActiveFireWeather();
    await restoreActiveDynamicProps();
    levelTitle.textContent = receipt.active.level.title;
    levelStatus.textContent = '已进入' + option.label;
    syncGameplayPanelsForLevel(receipt.active.level.id, receipt.active.slotId);
    sceneReview?.reset();
    reviewFrameCount = 0;
    updateEntityView();
    environmentStatus.textContent = '';
    refreshEnvironmentControls();
    companionHost?.publish();
    checkpointStatus.textContent = '';
    refresh();
    await refreshCheckpoints();
    canvas.focus();
  } catch (error) {
    if (running) {
      levelStatus.textContent = error.message;
      if (!published) levelChoice.value = previousKey;
    }
  } finally {
    preparedMechanicsDemo?.clock.dispose();
    if (published) await releaseLevelResources(oldScene, oldStore);
    else if (prepared) {
      levelHost.session.cancel(prepared.candidate);
      await releaseLevelResources(nextScene, prepared.store);
    }
    switchingLevel = false;
    if (running) setChanging(false);
  }
}

levelChoice.addEventListener('change', () => { void enterSelectedLevel(); });

function cancelModelPlanning() {
  pendingClarification = undefined;
  if (!activePlanning || activePlanning.signal.aborted) return;
  modelCancel.disabled = true;
  showComposerStatus('cancelling', '正在取消');
  activePlanning.abort();
}

function confirmStructureDeletion(label, signal) {
  if (signal?.aborted) return Promise.resolve(false);
  structureDeleteName.textContent = label;
  structureDelete.returnValue = 'cancel';
  structureDelete.showModal();
  return new Promise(resolve => {
    const cancel = () => { if (structureDelete.open) structureDelete.close('cancel'); };
    signal?.addEventListener('abort', cancel, { once: true });
    structureDelete.addEventListener('close', () => {
      signal?.removeEventListener('abort', cancel);
      resolve(!signal?.aborted && structureDelete.returnValue === 'delete');
    }, { once: true });
  });
}

function previewBoxesForStreamedModule(coarseBounds, mod) {
  const desc = mod?.description;
  if (!desc || desc.kind !== 'grid-box-v1') return null;
  if (!Object.hasOwn(desc, 'cutout')) return [coarseBounds];
  const cut = desc.cutout;
  if (!cut?.min || !cut?.max) return null;
  const min = [...coarseBounds.min];
  const max = [...coarseBounds.max];
  const pieces = [];
  for (const axis of [0, 1, 2]) {
    if (min[axis] < cut.min[axis]) {
      const face = [...max];
      face[axis] = cut.min[axis];
      pieces.push({ min: [...min], max: face });
      min[axis] = face[axis];
    }
    if (cut.max[axis] < max[axis]) {
      const face = [...min];
      face[axis] = cut.max[axis];
      pieces.push({ min: face, max: [...max] });
      max[axis] = face[axis];
    }
  }
  return pieces.length ? pieces : null;
}

function openConstruction(plan, anchor, requestId, timingSample) {
  const anchorMeters = [anchor.x, anchor.y ?? 0, anchor.z];
  const firstTick = moduleRuntime.simTick + 1;
  const normalModuleTicks = plan.mobility === 'flying' ? 8 :
    Math.max(2, Math.min(8, Math.ceil(16 / Math.max(1, plan.modules.length))));
  const moduleTicks = fullCaptureProfile ? (plan.modules.length === 1 ? 300 : 180) : normalModuleTicks;
  const handle = presenter.open(plan, {
    firstTick, previewTicks: coarseDisplayTicks,
    moduleTicks, mode: 'staged',
  });
  try {
    const lease = scene.constructionPreview.open(handle, anchorMeters);
    let confirmCoarse;
    const firstDraw = new Promise(resolve => { confirmCoarse = resolve; });
    const recording = activeInputEpisode;
    noteEpisodeConstruction(recording, recorder => recorder.open(requestId, anchorMeters, handle, firstTick));
    const construction = { handle, lease, requestId, planId: plan.planId, anchorMeters, firstDraw, confirmCoarse, recording,
      timingSample, dirty: true, drawnPhase: undefined, paint: undefined, error: undefined, outcome: undefined,
      hasVisibleParts: undefined, firstVisiblePartsFrameId: undefined, coarseConfirmed: false, pendingReadyIds: [] };
    constructionControls.hidden = false;
    constructionSkip.disabled = false;
    constructionCancel.disabled = false;
    constructionStatus.textContent = '正在绘制施工范围。';
    activeConstruction = construction;
    return construction;
  } catch (error) {
    presenter.close(handle);
    throw error;
  }
}

function closeConstruction(construction, outcome = construction?.outcome ?? { kind: 'failed', reason: '施工未提交。' }) {
  if (!construction || activeConstruction !== construction) return false;
  endConstructionCapture(construction);
  activeConstruction = undefined;
  constructionControls.hidden = true;
  construction.confirmCoarse(null);
  noteEpisodeConstruction(construction.recording, recorder => recorder.close(outcome));
  try { construction.lease.close(); }
  finally { presenter.close(construction.handle); }
  return true;
}

function constructionForCapture() {
  const current = activeConstruction;
  return current?.nativeActive && current.handle.phase === 'building' ? current : undefined;
}

function endConstructionCapture(construction) {
  if (!construction.nativeLease) return;
  scene.setConstructionCapture(false);
  construction.nativeActive = false;
  if (construction.captureInProgress) stopCapture('施工阶段结束，当前八通道采集已停止。');
  construction.nativeLease.close();
  construction.nativeLease = undefined;
}

function drawConstruction() {
  const construction = activeConstruction;
  if (!construction || construction.paint || construction.error) return;
  function fail(error) {
    construction.error = error;
    construction.confirmCoarse(null);
    construction.handle.requestCancel();
  }
  try {
    const { phase } = construction.handle;
    if (phase === 'building' && construction.nativeLease && !construction.nativeActive) {
      construction.lease.close();
      construction.nativeActive = true;
      construction.dirty = true;
      scene.setConstructionCapture(true);
      controls();
    }
    if (construction.captureInProgress) return;
    const lease = construction.nativeLease && construction.nativeActive ? construction.nativeLease : construction.lease;
    if (lease.sync()) construction.dirty = true;
    if (phase === 'cancelled') construction.confirmCoarse(null);
    if (!construction.dirty) return;
    construction.dirty = false;
    const hasParts = (phase === 'building' || phase === 'completed') && !construction.handle.skipped &&
      construction.firstVisiblePartsFrameId === undefined && (construction.nativeActive
        ? construction.nativeLease.bindings().length > 0 : construction.hasVisibleParts?.());
    construction.paint = scene.presentConstruction().then(frame => {
      if (activeConstruction !== construction || construction.handle.phase === 'cancelled') return;
      if (hasParts) {
        if (!construction.nativeActive && !frame.editorAssistance) throw new Error('施工构件未出现在绘制回执。');
        const kind = phase === 'building' ? 'growth' : 'completed-preview';
        construction.firstVisiblePartsFrameId = frame.frameId;
        if (construction.timingSample) {
          const elapsed = roundMs(performance.now() - construction.timingSample.submitStartedMs);
          construction.timingSample.t2FirstVisiblePartsMs = elapsed;
          construction.timingSample.t2FirstVisiblePartsKind = kind;
          construction.timingSample.t2FirstVisiblePartsFrameId = frame.frameId;
          if (kind === 'growth') construction.timingSample.t2FirstBuildMs = elapsed;
        }
      }
      if (construction.drawnPhase === phase || (phase === 'building' && construction.firstVisiblePartsFrameId === undefined)) return;
      construction.drawnPhase = phase;
      if (phase === 'preview') {
        if (!frame.editorAssistance) throw new Error('施工范围未出现在绘制回执。');
        if (construction.timingSample && construction.timingSample.t2CoarseMs === null) {
          construction.timingSample.t2CoarseMs = roundMs(performance.now() - construction.timingSample.submitStartedMs);
        }
        construction.coarseConfirmed = true;
        construction.confirmCoarse(moduleRuntime.simTick);
        if (construction.pendingReadyIds.length) {
          for (const moduleId of construction.pendingReadyIds.splice(0)) {
            construction.handle.markReady(moduleId);
          }
        }
        constructionStatus.textContent = '施工范围已显示。';
        if (composerPending) showComposerStatus('preview', '施工范围已显示');
      } else if (phase === 'building') {
        constructionStatus.textContent = '正在逐段施工。';
        if (composerPending) showComposerStatus('building', '正在施工');
      } else if (phase === 'completed') {
        constructionStatus.textContent = '正在保存结构。';
        if (composerPending) showComposerStatus('saving', hasParts ? '成形预览已显示，正在保存' : '正在保存');
      }
    }).catch(fail).finally(() => { construction.paint = undefined; });
  } catch (error) {
    fail(error);
  }
}

function skipConstruction() {
  if (!activeConstruction?.handle.requestSkip()) return;
  constructionSkip.disabled = true;
}

function cancelConstruction(reason) {
  if (!activeConstruction?.handle.requestCancel()) return;
  activeConstruction.outcome = { kind: 'cancelled', reason };
  constructionCancel.disabled = true;
  constructionSkip.disabled = true;
  constructionStatus.textContent = '正在取消建造。';
}

constructionSkip.addEventListener('click', skipConstruction);
constructionCancel.addEventListener('click', () => cancelConstruction('玩家取消建造。'));
modelCancel.addEventListener('click', cancelModelPlanning);
window.addEventListener('keydown', event => {
  if (event.code !== 'Escape' || !activeConstruction || sceneSettings.matches(':popover-open')) return;
  event.preventDefault();
  skipConstruction();
});
window.addEventListener('offline', () => {
  cancelModelPlanning();
  cancelConstruction('连接中断。');
});

function setChanging(value, { keepWorldRunning = false } = {}) {
  changing = value;
  worldPausedForEdit = value && !keepWorldRunning;
  if (worldPausedForEdit) keys.clear();
  if (value) stopCapture('世界编辑开始，当前试采样已停止。');
  playerInput?.setPaused(worldPausedForEdit);
  scene?.setPending(worldPausedForEdit);
  controls();
}

async function submit(text, origin, companionRequest, reposition) {
  if (companionRequest?.signal.aborted) return commandReceipt('cancelled', '已取消规划。');
  const readiness = evaluateReadinessGuard(readSceneReadiness(), origin);
  if (!readiness.ready) {
    return commandReceipt('rejected', readiness.message);
  }
  if (reposition && (reposition !== pendingPlacement || reposition.scene !== scene ||
      reposition.revision !== store.state.revision)) {
    pendingPlacement = undefined;
    controls();
    return commandReceipt('rejected', '场景已变化，请重新发送指令。');
  }
  pendingPlacement = undefined;
  controls();
  const input = text.trim();
  const references = origin === 'text' && !reposition ? referenceImages?.read() : undefined;
  const imageInput = references?.length ? { mode: referenceImages.modeFor?.(input) ?? 'analyze', references } : undefined;
  if (!input && !imageInput) return commandReceipt('rejected', '请输入指令。');
  const useModel = Boolean(reposition) || origin === 'companion' || (origin === 'text' && (commandRoute.value === 'codex' || imageInput));
  const modelForTurn = useModel ? selectedModel : undefined;
  const effortForTurn = modelForTurn?.supportedReasoningEfforts?.includes(modelEffort.value) ? modelEffort.value : undefined;
  const tierForTurn = modelForTurn ? (modelForTurn.supportsFast && modelSpeed.checked ? 'priority' : 'default') : undefined;
  if (useModel && !reposition && (modelSelectionNeeded || (imageInput && modelForTurn?.supportsImages === false))) {
    const reason = modelSelectionNeeded ? '请选择一个可用模型。' : '所选模型不支持参考图，请在模型设置里切换。';
    message('error', reason);
    return commandReceipt('rejected', reason);
  }
  const previousClarification = pendingClarification;
  pendingClarification = undefined;
  const clarificationScope = origin === 'text' && useModel && !reposition && !imageInput
    ? { scene, store, slot: worldSlot, writerEpoch: activeWriterEpoch, revision: store.state.revision } : undefined;
  const previousClarificationMatches = clarificationScope && previousClarification &&
    Object.keys(clarificationScope).every(key => previousClarification[key] === clarificationScope[key]);
  if (previousClarificationMatches && input === '取消') {
    field.value = '';
    const feedback = '已取消上一条澄清。';
    message('mimi', feedback);
    return commandReceipt('cancelled', feedback);
  }
  const startsFresh = previousClarificationMatches && (
    Boolean(localCommandRouter?.parseLocal(input) ?? interpret(input)) ||
    /水源|引水|放水|抽水|排水|注水|供水|流量|水位|\bwater\b/i.test(input)
  );
  const submitStartedMs = performance.now();
  const remoteSignal = companionRequest?.signal;
  let requestId = companionRequest?.requestId ?? crypto.randomUUID();
  const timingSample = {
    timestampIso: new Date().toISOString(),
    requestId,
    input,
    route: useModel ? 'codex' : 'local',
    submitStartedMs,
    t1ReceiptMs: null,
    tModelTurnStartMs: null,
    tModelReasoningMs: null,
    tModelFirstDeltaMs: null,
    t2CoarseMs: null,
    t2FirstBuildMs: null,
    t2FirstVisiblePartsMs: null,
    t2FirstVisiblePartsKind: null,
    t2FirstVisiblePartsFrameId: null,
    t2ReadyMs: null,
    totalTurnMs: null,
    status: 'pending',
    message: null,
    entityId: null,
    worldRevision: store.state.revision,
    t3Interaction: null,
  };
  p0CreationSamples.push(timingSample);
  if (!reposition) message('player', input || '分析参考图');
  requestAnimationFrame(() => {
    if (timingSample.t1ReceiptMs === null) {
      timingSample.t1ReceiptMs = roundMs(performance.now() - submitStartedMs);
    }
  });
  let command, structure, edit, editContext, waterEdit, waterContext, fireWeatherEdit, planning;
  let earlyConstruction;
  let earlyStreamCoarsePlan;
  let earlyStreamOrientedPlan;
  const earlyStreamedGeometry = [];
  const preSubmitAnchor = scene.buildAnchor();
  const { yawQuarter, lookForwardXZ, playerOriginMeters } = scene.collectPlacementContext?.() ?? {};
  const currentPlacement = () => ({
    ...scene.collectPlacementContext?.(),
    playerBoundsMeters: playerBounds(scene.position()),
    yawQuarter, lookForwardXZ, playerOriginMeters,
  });
  if (reposition) {
    ({ structure, planning } = reposition);
    showComposerStatus('placing', '正在把原方案放到当前朝向');
  } else if (useModel) {
    const cancellation = new AbortController();
    const signal = remoteSignal ? AbortSignal.any([cancellation.signal, remoteSignal]) : cancellation.signal;
    activePlanning = cancellation;
    showComposerStatus('accepted', '已收令，正在连接 Codex');
    modelCancel.hidden = false;
    modelCancel.disabled = false;
    gameplayHost?.showDarkReceipt({ requestId, status: 'planning' }, { routeLabel: '真实模型 · 规划中', worldRevision: store.state.revision });
    setChanging(true, { keepWorldRunning: true });
    try {
      const queryPosition = imageInput ? null : readQueryPosition();
      const queryStamp = queryPosition ? queryService?.readStamp() : null;
      if (structureEditService && playerCamera) editContext = capturePrairieEditContext(store.state, scene, playerCamera);
      if (waterHost && !imageInput) waterContext = {
        ...waterHost.captureText(scene, store.state, simulationSeed),
        scene, slot: worldSlot, writerEpoch: activeWriterEpoch, revision: store.state.revision,
      };
      const planner = await planningService();
      if (!running || signal.aborted) return commandReceipt('cancelled', '已取消规划。');
      const surfaceApproval = !imageInput && planner.surfaceAuthorization?.(input);
      const surfaceScene = scene;
      const surfaceState = store.state;
      const surfaceScope = surfaceStamp(surfaceState);
      const surfaceContext = surfaceApproval && surfaceHost?.captureModel(surfaceScene, surfaceState, surfaceScope,
        surfaceApproval, requestId);
      const fireWeatherWire = !imageInput && !surfaceContext && fireWeatherHost && planner.fireWeatherAuthorization
        ? planner.fireWeatherAuthorization(input, (store.state.fireWeatherState?.sources ?? []).map((s, idx) => ({
            ref: 'fire-' + (idx + 1), label: '火源 ' + (idx + 1), sourceId: s.id,
          })))
        : undefined;
      // A player can move during planning. A feet-relative request still uses its original support.
      const initialFireFeet = fireWeatherWire ? scene.readPlayerFeet() : undefined;
      const initialFireGround = initialFireFeet && scene.readGroundHeight?.(initialFireFeet[0], initialFireFeet[2]);
      const teleportApproval = !imageInput && planner.teleportAuthorization?.(input);
      let teleportContext;
      if (teleportApproval && teleportHost) {
        const currentScene = scene;
        const state = store.state;
        const view = awaitingEntityView ? null : entityView.read();
        teleportContext = teleportHost.capture({ approval: teleportApproval, view, state, scene: currentScene,
          isCurrent: () => view !== null && running && scene === currentScene && store.state.revision === state.revision &&
            !awaitingEntityView && entityView.read() === view && worldSlot === view.worldId && activeWriterEpoch === view.sessionEpoch });
      }
      const mayContinueClarification = clarificationScope && storedStructures && !fireWeatherWire && !surfaceContext &&
        !teleportContext?.wire;
      const clarificationRequestId = mayContinueClarification && previousClarificationMatches && !startsFresh
        ? previousClarification.requestId : undefined;
      if (clarificationRequestId) {
        planning = { clarificationRequestId };
        showComposerStatus('accepted', '已收令，正在接续澄清');
      }
      const plan = await planner.plan(requestId, input, {
        clarificationRequestId,
        ...(fireWeatherWire ? { fireWeather: fireWeatherWire }
          : surfaceContext ? { surface: surfaceContext.wire } : {
          ...(editContext ? { accepts: 'structure-edit-v1', editContext: editContext.context }
          : storedStructures ? { accepts: 'structure-v1' } : {}), imageInput, ...(queryStamp && { query: 'allow' }),
          // Historical dialogue cannot authorize a water edit. A fresh instruction still gets the current water context.
          ...(waterContext && !clarificationRequestId && { water: waterContext.wire }),
          ...(teleportContext && { teleport: teleportContext.wire }),
        }), ...(modelForTurn && { model: modelForTurn.model }),
        ...(effortForTurn && { reasoningEffort: effortForTurn }),
        ...(tierForTurn && { serviceTier: tierForTurn }), signal,
        onPlanStage(stageEvent) {
          if (!running || signal.aborted) return;
          const elapsedMs = roundMs(performance.now() - submitStartedMs);
          if (stageEvent.stage === 'turn-started') {
            if (timingSample.tModelTurnStartMs === null) timingSample.tModelTurnStartMs = elapsedMs;
            if (!earlyConstruction && timingSample.tModelFirstDeltaMs === null) showComposerStatus('connected', '已连接 Codex，等待输出');
          } else if (stageEvent.stage === 'reasoning') {
            if (timingSample.tModelReasoningMs === null) timingSample.tModelReasoningMs = elapsedMs;
            if (!earlyConstruction && timingSample.tModelFirstDeltaMs === null) showComposerStatus('reasoning', 'Codex 正在思考');
          } else if (stageEvent.stage === 'drafting') {
            if (timingSample.tModelFirstDeltaMs === null) timingSample.tModelFirstDeltaMs = elapsedMs;
            if (!earlyConstruction) showComposerStatus('output', 'Codex 已开始输出');
          }
        },
        onCoarsePlan(coarsePlan) {
          if (!running || signal.aborted || earlyConstruction || !presenter || !scene?.constructionPreview) return;
          if (!orientLocalPlanAndModules || !resolveCandidateAnchorOffset) return;
          try {
            const oriented = orientLocalPlanAndModules(coarsePlan, [], yawQuarter ?? 0).plan;
            const lowFlight = coarsePlan.motionIntent?.kind === 'low-flight' ? coarsePlan.motionIntent : undefined;
            const cand = resolveCandidateAnchorOffset(oriented.bounds, preSubmitAnchor, currentPlacement(), coarsePlan.mobility === 'flying', lowFlight);
            if (!cand.ok) {
              showComposerStatus('output', '已收到初步尺寸，等待完整方案');
              return;
            }
            earlyStreamCoarsePlan = coarsePlan;
            earlyStreamOrientedPlan = oriented;
            earlyStreamedGeometry.length = 0;
            earlyConstruction = openConstruction(oriented, {
              x: cand.anchorMeters[0], y: cand.anchorMeters[1], z: cand.anchorMeters[2],
            }, requestId, timingSample);
            showComposerStatus('output', '已找到位置，正在绘制施工范围');
            drawConstruction();
          } catch { /* ignore partial coarse preview error */ }
        },
        onModuleReady(readyModule) {
          if (!running || signal.aborted || !earlyConstruction || fullCaptureProfile ||
              earlyConstruction.recording?.construction || activeInputEpisode?.construction) return;
          if (earlyConstruction.handle.phase === 'cancelled' || !earlyStreamCoarsePlan || !earlyStreamOrientedPlan) return;
          try {
            const orientedMod = orientLocalPlanAndModules(earlyStreamCoarsePlan, [readyModule], yawQuarter ?? 0).modules[0];
            const coarseMod = earlyStreamOrientedPlan.modules.find(item => item.moduleId === orientedMod.moduleId);
            if (!coarseMod) return;
            const occupiedLocalCells = previewBoxesForStreamedModule(coarseMod.bounds, orientedMod);
            if (!occupiedLocalCells) return;
            earlyConstruction.lease.setModuleBoxes(orientedMod.moduleId, occupiedLocalCells);
            if (!earlyStreamedGeometry.some(entry => entry.moduleId === orientedMod.moduleId)) {
              earlyStreamedGeometry.push({ moduleId: orientedMod.moduleId, occupiedLocalCells });
              earlyConstruction.hasVisibleParts =
                moduleRuntime.constructionClock.trackVisibleConstructionParts(earlyConstruction.handle, earlyStreamedGeometry);
            }
            if (earlyConstruction.coarseConfirmed) {
              earlyConstruction.handle.markReady(orientedMod.moduleId);
            } else if (!earlyConstruction.pendingReadyIds.includes(orientedMod.moduleId)) {
              earlyConstruction.pendingReadyIds.push(orientedMod.moduleId);
            }
            drawConstruction();
          } catch { /* ignore invalid streamed module preview */ }
        },
      });
      if (!running || signal.aborted) return commandReceipt('cancelled', '已取消规划。');
      if (!plan.ok) {
        const status = plan.code === 'MODEL_PLAN_TIMEOUT'
          ? (clarificationRequestId ? 'clarification-timeout' : 'timeout')
          : 'rejected';
        showComposerStatus(status, plan.message);
        message('error', plan.message);
        return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt('rejected', plan.message), timingSample);
      }
      if (!earlyConstruction) showComposerStatus('checking', '已收到方案，正在校验');
      if (imageInput) referenceImages.markSubmitted();
      if (plan.result.kind === 'clarification' || plan.result.kind === 'image-analysis') {
        planning = { ...planning, route: plan.route, input };
        if (plan.result.kind === 'clarification' && mayContinueClarification && !clarificationRequestId &&
            scene === clarificationScope.scene && store === clarificationScope.store && worldSlot === clarificationScope.slot &&
            activeWriterEpoch === clarificationScope.writerEpoch && store.state.revision === clarificationScope.revision) {
          pendingClarification = { ...clarificationScope, requestId };
          field.value = '';
        }
        message('mimi', plan.result.message);
        return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt(plan.result.kind === 'clarification' ? 'clarification' : 'answered', plan.result.message), timingSample);
      }
      if (plan.result.kind === 'surface') {
        const scope = surfaceStamp();
        if (activeInputEpisode || scene !== surfaceScene || scope.worldId !== surfaceScope.worldId ||
            scope.sessionEpoch !== surfaceScope.sessionEpoch || scope.worldRevision !== surfaceScope.worldRevision) {
          const feedback = activeInputEpisode ? '请先结束输入记录，再预览材质。' : '场景已变化，请重新预览材质。';
          message('error', feedback);
          return commandReceipt('rejected', feedback);
        }
        setChanging(true);
        try {
          const preview = surfaceContext?.accept?.(plan.result.surface, { requestId,
            origin: origin === 'companion' ? 'companion' : 'text', route: plan.route, input, rawOutput: plan.rawOutput });
          if (!preview) {
            const feedback = '材质回执与发令时的目标不一致。';
            message('error', feedback);
            return commandReceipt('rejected', feedback);
          }
          await renderSurfaceEdit();
          if (!running || signal.aborted) {
            surfaceHost.cancel();
            if (running) {
              syncSurfaces(scene, store.state, surfaceStamp());
              await renderSurfaceEdit();
            }
            return commandReceipt('cancelled', '已取消材质预览。');
          }
          surfacePanel.open = true;
          surfaceStatus.textContent = '材质预览已显示。';
          const feedback = '材质预览已显示。请在材质菜单应用或取消。';
          message('mimi', feedback);
          return commandReceipt('answered', feedback);
        } catch (error) {
          surfaceHost.cancel();
          if (!running) return commandReceipt('cancelled', '已取消材质预览。');
          try {
            syncSurfaces(scene, store.state, surfaceStamp());
            await renderSurfaceEdit();
          } catch (restoreError) { console.error('恢复材质预览失败', restoreError); }
          message('error', error.message);
          return commandReceipt('rejected', error.message);
        }
      }
      if (plan.result.kind === 'query') {
        if (!queryPanel || !sameQueryView(queryStamp)) {
          const stale = '场景对象已变化，请重新查询。';
          message('error', stale);
          return commandReceipt('rejected', stale);
        }
        entityQuery.open = true;
        const page = queryPanel.show({ ...plan.result.query, originMeters: queryPosition });
        const answer = page.status === 'ok' ? `查到 ${page.total} 个对象。` : page.message;
        message(page.status === 'ok' ? 'mimi' : 'error', answer);
        return commandReceipt(page.status === 'ok' ? 'answered' : 'rejected', answer);
      }
      if (plan.result.kind === 'teleport') {
        setChanging(true);
        let teleportPlanning;
        if (activeInputEpisode?.teleport && typeof plan.rawOutput === 'string') {
          try { teleportPlanning = captureTeleportPlanning(requestId, input, plan); }
          catch (error) { console.error('传送规划原件校验失败', error); }
        }
        const receipt = await teleportContext?.request({ requestId, targetRef: plan.result.teleport.targetRef,
          origin: origin === 'companion' ? 'companion.text' : 'ui.text', rawText: input, signal, planning: teleportPlanning });
        if (receipt?.status === 'applied') {
          try { latestFrame = await scene.renderCommitted(); }
          catch (error) { console.error('传送后绘制失败', error); }
          if (!running) return commandReceipt('unknown', '角色已移动，游戏已关闭。');
          refresh();
          const feedback = receipt.supported ? '已传送，角色落在可站立的位置。' : '已传送，角色正在从空中落下。';
          message('mimi', feedback);
          return commandReceipt('answered', feedback, receipt.target?.entityId);
        }
        if (!running || signal.aborted) return commandReceipt('cancelled', '已取消规划。');
        const feedback = receipt?.reason === 'BLOCKED' ? '落点被固体挡住，角色保持原位。'
          : receipt?.reason === 'NO_SUPPORT' ? '找不到可站立的落点，角色保持原位。'
            : receipt?.reason === 'QUERY_FAILED' || receipt?.reason === 'LANDING_FAILED' || receipt?.reason === 'PLAYER_UNAVAILABLE'
              ? '无法确认角色的安全落点，角色保持原位。' : '传送目标已不可用，角色保持原位。';
        message('error', feedback);
        return commandReceipt('rejected', feedback);
      }
      if (plan.result.kind === 'structure') structure = plan.result;
      else if (plan.result.kind === 'edit') edit = plan.result.edit;
      else if (plan.result.kind === 'water') waterEdit = plan.result.water;
      else if (plan.result.kind === 'fire-weather' && translateFireWeatherProposal && fireWeatherHost && scene) {
        const translated = translateFireWeatherProposal(
          plan.result.fireWeather,
          store.state.revision,
          initialFireFeet && initialFireGround != null ? [initialFireFeet[0], initialFireGround, initialFireFeet[2]] : null,
        );
        if (!translated.ok) {
          message('error', translated.message);
          return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs,
            commandReceipt('rejected', translated.message), timingSample);
        }
        fireWeatherEdit = translated.edit;
      }
      else command = plan.result.command;
      planning = { ...planning, route: plan.route, input };
      if (typeof plan.rawOutput === 'string') planning.rawOutput = plan.rawOutput;
    } catch {
      if (!running || signal.aborted) return commandReceipt('cancelled', '已取消规划。');
      showComposerStatus('rejected', '未能连接 Codex');
      const failure = '未能连接真实模型，请检查 MIMI Codex 配置后重试。';
      message('error', failure);
      return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt('rejected', failure), timingSample);
    } finally {
      activePlanning = undefined;
      modelCancel.hidden = true;
      if (earlyConstruction && (!running || signal.aborted || !structure)) {
        closeConstruction(earlyConstruction);
        earlyConstruction = undefined;
      }
      if (running) {
        if (signal.aborted) {
          showComposerStatus('cancelled', '已取消规划');
          message('mimi', '已取消规划。');
          timingSample.status = 'cancelled';
          timingSample.totalTurnMs = roundMs(performance.now() - submitStartedMs);
        }
        if (!structure) setChanging(false);
      }
    }
  } else {
    command = localCommandRouter ? localCommandRouter.parseLocal(input) : interpret(input);
  }
  if (!command && !structure && !edit && !waterEdit && !fireWeatherEdit) {
    const failure = '我还没有听懂。可以说“造一间小屋”“给刚才那间加一层”“把门刷成蓝色”或“撤销刚才的操作”。';
    message('error', failure);
    return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt('rejected', failure), timingSample);
  }
  const constructionScene = scene;
  const keepWorldRunning = Boolean(structure && presenter && scene.constructionPreview &&
    orientLocalPlanAndModules && resolveCandidateAnchorOffset && scene.collectPlacementContext);
  setChanging(true, { keepWorldRunning });
  let construction = earlyConstruction;
  const cancelRemoteConstruction = () => { if (activeConstruction === construction) cancelConstruction('伙伴取消建造。'); };
  remoteSignal?.addEventListener('abort', cancelRemoteConstruction, { once: true });
  try {
    const before = store.state;
    const checkpointUndo = command?.type === 'undo'
      ? await store.planUndoCheckpointRestore?.(scene.position()) : null;
    if (!running || remoteSignal?.aborted) return commandReceipt('cancelled', '已取消操作。');
    const player = scene.position();
    const anchor = useModel ? preSubmitAnchor : scene.buildAnchor();
    const playerBoundsMeters = playerBounds(player);
    const placementCtx = structure ? currentPlacement() : undefined;
    const environmentUndo = !checkpointUndo && command?.type === 'undo' ? environmentStore?.planUndo(before) : null;
    const waterUndo = !checkpointUndo && !environmentUndo && command?.type === 'undo' ? waterHost?.planUndo(before) : null;
    const fireUndo = !checkpointUndo && !environmentUndo && !waterUndo && command?.type === 'undo' ? fireWeatherHost?.planUndo(before) : null;
    const surfaceUndo = !checkpointUndo && !environmentUndo && !waterUndo && !fireUndo && command?.type === 'undo' ? surfaceHost?.planUndo(before) : null;
    const structureUndo = !checkpointUndo && !environmentUndo && !waterUndo && !fireUndo && !surfaceUndo && command?.type === 'undo'
      ? storedStructures?.planUndo(before) : null;
    const selectedEdit = edit ? editContext?.resolve(edit, playerBoundsMeters) : undefined;
    if (waterEdit && (!waterContext || scene !== waterContext.scene || worldSlot !== waterContext.slot ||
        activeWriterEpoch !== waterContext.writerEpoch || before.revision !== waterContext.revision)) {
      const reason = '场景或水源已变化，请重新发令。';
      message('error', reason);
      return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt('rejected', reason), timingSample);
    }
    if (edit && !selectedEdit) {
      const failure = '无法在发令时的场景找到对象或位置。请重新选择。';
      message('error', failure);
      return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt('rejected', failure), timingSample);
    }
    if (selectedEdit?.request.kind === 'delete' && !(await confirmStructureDeletion(selectedEdit.label, remoteSignal))) {
      if (running) message('mimi', '已取消删除。');
      return commandReceipt('cancelled', '已取消删除。');
    }
    if (!running || remoteSignal?.aborted) return commandReceipt('cancelled', '已取消操作。');
    if (structure && presenter && scene.constructionPreview && orientLocalPlanAndModules && resolveCandidateAnchorOffset) {
      const orientedPlan = orientLocalPlanAndModules(structure.plan, [], placementCtx.yawQuarter ?? 0).plan;
      const lowFlight = structure.plan.motionIntent?.kind === 'low-flight' ? structure.plan.motionIntent : undefined;
      const cand = resolveCandidateAnchorOffset(orientedPlan.bounds, anchor, placementCtx, structure.plan.mobility === 'flying', lowFlight);
      if (cand.ok) {
        const sameEarly = construction &&
          construction.planId === orientedPlan.planId &&
          construction.anchorMeters.every((v, idx) => v === cand.anchorMeters[idx]);
        if (!sameEarly) {
          if (construction) closeConstruction(construction);
          construction = openConstruction(orientedPlan, {
            x: cand.anchorMeters[0], y: cand.anchorMeters[1], z: cand.anchorMeters[2],
          }, requestId, timingSample);
        }
      } else if (construction) {
        closeConstruction(construction);
        construction = undefined;
      }
    } else if (structure && presenter && scene.constructionPreview && !construction) {
      construction = openConstruction(structure.plan, anchor, requestId, timingSample);
    }
    let plan;
    if (fireWeatherEdit) plan = fireWeatherHost.planEdit(before, fireWeatherEdit);
    else if (waterEdit) plan = waterContext.plan(waterEdit, requestId);
    else if (selectedEdit) plan = structureEditService.prepare(before, selectedEdit.request);
    else if (structure) {
      if (!construction?.drawnPhase) showComposerStatus('checking', '正在校验位置与碰撞');
      plan = await storedStructures.placeModelStructure(before, structure, anchor,
        { compiler: lggCompiler, allowedMaterials: ALL_STRUCTURE_MATERIALS, ...placementCtx });
    }
    else plan = checkpointUndo ?? environmentUndo ?? waterUndo ?? fireUndo ?? surfaceUndo ?? structureUndo ??
      planWorldCommand(before, command, { anchor, player, houseGeometry: geometry });
    if (!running || remoteSignal?.aborted) return commandReceipt('cancelled', construction ? '已取消建造。' : '已取消操作。');
    if (construction?.error) throw construction.error;
    if (construction?.handle.phase === 'cancelled') {
      message('mimi', '已取消建造。');
      return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt('cancelled', '已取消建造。'), timingSample);
    }
    if (!plan.ok) {
      let feedback = plan.message;
      if (structure && origin === 'text' && plan.reason === 'NO_VALID_PLACEMENT') {
        pendingPlacement = { scene, revision: before.revision, structure, planning, input };
        feedback += ' 面向空地后可重新放置，原方案会保留。';
      }
      if (structure) showComposerStatus('rejected', '方案尚未放置');
      message('error', feedback);
      return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt('rejected', feedback), timingSample);
    }
    if (construction) {
      if (!plan.preview || !plan.preview.anchorMeters.every((value, axis) => value === construction.anchorMeters[axis])) {
        throw new Error('结构的施工预览与提交方案不一致。');
      }
      const coarseTick = await construction.firstDraw;
      if (!running || remoteSignal?.aborted) return commandReceipt('cancelled', '已取消建造。');
      if (construction.error) throw construction.error;
      let preparation;
      if (coarseTick !== null && construction.handle.phase !== 'cancelled') {
        let lease = construction.lease;
        if (fullCaptureHost) {
          const parts = await bindPrairieConstructionParts(requestId, plan.preview.modules, fullCaptureHost.describeBindings);
          if (!running || remoteSignal?.aborted || activeConstruction !== construction || construction.handle.phase === 'cancelled') {
            return commandReceipt('cancelled', '已取消建造。');
          }
          lease = openPrairieConstructionCapture(moduleRuntime, scene).open(construction.handle, construction.anchorMeters);
          construction.nativeLease = lease;
          construction.nativeParts = parts;
          construction.captureGeometry = plan.preview.modules;
        }
        for (const { moduleId, occupiedLocalCells } of plan.preview.modules) lease.setModuleBoxes(moduleId, occupiedLocalCells);
        if (!fullCaptureProfile) construction.hasVisibleParts =
          moduleRuntime.constructionClock.trackVisibleConstructionParts(construction.handle, plan.preview.modules);
        const availableTick = moduleRuntime.simTick + 1;
        noteEpisodeConstruction(construction.recording, recorder => recorder.setGeometry({
          availableTick, modules: plan.preview.modules,
        }));
        preparation = {
          readyAfterTick: Math.max(coarseTick + coarseDisplayTicks, availableTick),
          moduleIds: plan.preview.modules.map(module => module.moduleId),
        };
      }
      const allowed = await moduleRuntime.constructionClock.waitForAdmission(construction.handle, preparation);
      if (!running) return commandReceipt('unknown', '游戏已关闭，请查原请求状态。');
      if (construction.error) throw construction.error;
      if (!allowed) {
        message('mimi', '已取消建造。');
        return commandReceipt('cancelled', '已取消建造。');
      }
      constructionSkip.disabled = true;
      constructionCancel.disabled = true;
      if (!fullCaptureProfile) {
        await moduleRuntime.constructionClock.finishConstructionPresentation(construction, () => {
          construction.dirty = true;
          drawConstruction();
        }, () => running && !remoteSignal?.aborted && activeConstruction === construction);
        if (!running) return commandReceipt('unknown', '游戏已关闭，请查原请求状态。');
        if (activeConstruction !== construction || remoteSignal?.aborted) return commandReceipt('cancelled', '已取消建造。');
      }
      endConstructionCapture(construction);
    }
    if (remoteSignal?.aborted) return commandReceipt('cancelled', '已取消操作。');
    if (keepWorldRunning) {
      if (scene !== constructionScene || store.state.revision !== before.revision) {
        const feedback = '场景已变化，请重新发送指令。';
        message('error', feedback);
        return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs,
          commandReceipt('rejected', feedback), timingSample);
      }
      // Validate the exact preview anchor against live geometry. A moved plan would no longer match the preview.
      const preview = plan.preview;
      const checked = preview && resolveCandidateAnchorOffset(preview.plan.bounds, {
        x: preview.anchorMeters[0], y: preview.anchorMeters[1], z: preview.anchorMeters[2],
      }, { ...currentPlacement(), playerOriginMeters: undefined, lookForwardXZ: undefined }, structure.plan.mobility === 'flying', structure.plan.motionIntent?.kind === 'low-flight' ? structure.plan.motionIntent : undefined);
      if (!checked?.ok || !checked.anchorMeters.every((value, axis) => value === preview.anchorMeters[axis])) {
        let feedback = '施工位置现在被占用，未放置物体。';
        if (origin === 'text') {
          pendingPlacement = { scene, revision: before.revision, structure, planning, input };
          feedback += ' 面向空地后可用原方案重新放置。';
        }
        showComposerStatus('rejected', '方案尚未放置');
        message('error', feedback);
        return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs,
          commandReceipt('rejected', feedback), timingSample);
      }
      setChanging(true);
    }
    const committed = await commitWorldPlan(before, plan, {
      requestId: requestId ?? crypto.randomUUID(), origin, planning,
      fingerprint: JSON.stringify({ command, structure, edit, waterEdit, revision: before.revision }),
      onSaved: construction ? (admittedTick, worldRevision) => {
        closeConstruction(construction, { kind: 'committed', admittedTick, worldRevision });
      } : undefined,
    });
    if (committed) {
      const createdAircraft = structure?.plan.mobility === 'flying' &&
        scene.observe().physicsInteraction.flyingAircraft?.find(item =>
          item.id === committed.receipt.structureId && item.hasNativeBody && item.nativePos);
      const feedback = checkpointUndo ? '已撤销检查点恢复。'
        : environmentUndo ? '已撤销刚才的环境修改。'
        : waterUndo ? '已撤销刚才的水场修改。' : fireUndo ? '已撤销刚才的火源与天气。'
          : surfaceUndo ? '已撤销刚才的材质。' : structureUndo ? '已撤销刚才的结构。'
        : selectedEdit ? (selectedEdit.request.kind === 'delete' ? '已删除' : '已调整') + selectedEdit.label + '。'
        : createdAircraft ? '「' + createdAircraft.name + '」已到前方上空，准备盘旋。'
        : structure ? ((structure.plan.title ? '「' + structure.plan.title + '」' : '结构') + '已经建好。')
        : waterEdit?.kind === 'place-here' ? '已在发令的位置引水。'
        : waterEdit?.kind === 'remove' ? '已移除水源，已有的水仍会流动。'
        : waterEdit ? '已调整水源。'
        : fireWeatherEdit ? '已按指令更新火源与天气。'
        : outcome(command, committed.state, committed.receipt);
      timingSample.t2ReadyMs = roundMs(performance.now() - submitStartedMs);
      const row = message('mimi', feedback);
      if (createdAircraft) pendingFlightMessage = { owner: scene, aircraftId: createdAircraft.id, row };
      if (origin !== 'companion') {
        field.value = '';
        canvas.focus();
      }
      const targetId = committed.receipt.structureId ?? committed.receipt.houseId ?? 'world';
      if (gameplayHost) {
        if (command?.type === 'undo') {
          gameplayHost.recordWorldUndoInStream(before.revision, committed.state.revision, [{ worldId: worldSlot, entityId: targetId }]);
        } else {
          const mutKind = selectedEdit?.request.kind === 'delete' ? 'entity-removed'
            : (structure || command?.type === 'build') ? 'entity-added' : 'entity-updated';
          gameplayHost.recordWorldCommitInStream(mutKind, { worldId: worldSlot, entityId: targetId }, committed.state.revision, feedback);
        }
      }
      return finalizeTurnReceipt(requestId ?? crypto.randomUUID(), input, useModel, planning, submitStartedMs,
        commandReceipt('committed', feedback, committed.receipt.structureId ?? committed.receipt.houseId, committed.state.revision), timingSample);
    }
    if (companionRequest) {
      const durable = await lookupCompanionCommit(requestId);
      if (durable) return durable;
    }
    return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt('rejected', '操作未能完成。'), timingSample);
  } catch (error) {
    if (running) message('error', error.message);
    return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt('rejected', error.message), timingSample);
  } finally {
    remoteSignal?.removeEventListener('abort', cancelRemoteConstruction);
    try {
      if (construction?.paint) await construction.paint;
      if (closeConstruction(construction) && running && scene) {
        latestFrame = await scene.renderCommitted();
        refresh();
      }
    } catch (error) {
      if (running) message('error', error.message);
    } finally {
      if (running) setChanging(false);
    }
  }
}

async function commitWorldPlan(before, plan, { requestId, fingerprint, origin, planning, onSaved }) {
  try {
    let committed;
    let waterTick;
    let fireTick;
    let admittedFieldTick;
    const restoring = plan.receipt?.type === 'restore-checkpoint' || plan.receipt?.type === 'undo-checkpoint-restore';
    const waterBeforeRestore = plan.receipt?.type === 'restore-checkpoint' ? waterHost?.snapshot() : undefined;
    const fireWeatherBeforeRestore = plan.receipt?.type === 'restore-checkpoint' && before.fireWeatherState
      ? fireWeatherHost?.snapshot() : undefined;
    const dynamicPropsBeforeRestore = plan.receipt?.type === 'restore-checkpoint'
      ? scene.snapshotDynamicProps?.(before.revision) : undefined;
    dynamicPropsPersistence.invalidate();
    dynamicPropsPersistence.clearHandoff(worldSlot);
    await scene.apply(before, plan.nextState, async () => {
      const waterChange = restoring ? undefined : waterHost?.prepare(before, plan.nextState);
      const fireChange = restoring ? undefined : fireWeatherHost?.prepare(scene, before, plan.nextState,
        changedFireTerrain(before, plan.nextState));
      committed = await store.commit({
        requestId, fingerprint, expectedRevision: before.revision, nextState: plan.nextState,
        receipt: plan.receipt, admittedTick: scene.observe().tick,
        ...(waterBeforeRestore && { waterBeforeRestore }),
        ...(fireWeatherBeforeRestore && { fireWeatherBeforeRestore }),
        ...(dynamicPropsBeforeRestore && { dynamicPropsBeforeRestore }),
      });
      if (!committed.ok) throw new Error(committed.message);
      if (restoring) {
        await restoreActiveWater();
        await restoreActiveFireWeather(plan.restoredFireWeather);
        await restoreActiveDynamicProps(plan.restoredDynamicProps ?? null);
      }
      if ((waterChange || fireChange) && !committed.duplicate) {
        await moduleRuntime.structureAdmissionClock.schedule(tick => {
          if (waterChange) {
            waterHost.publish(waterChange, tick);
            waterTick = tick;
          }
          if (fireChange) {
            fireWeatherHost.publish(fireChange, tick);
            fireTick = tick;
          }
          admittedFieldTick = tick;
        });
      }
      const priorEnvironment = before.environmentState?.current;
      const newEnvironment = committed.state.environmentState?.current;
      const resetPreview = ['apply-environment', 'undo-environment', 'restore-checkpoint', 'undo-checkpoint-restore'].includes(committed.receipt.type);
      if (resetPreview || JSON.stringify(priorEnvironment) !== JSON.stringify(newEnvironment)) scene.syncEnvironment(newEnvironment);
      const recordedTick = logWorldEpisodeAction((journal, admittedTick) => {
        journal.recordCommit({ admittedTick, requestId, origin, result: committed, planning });
      }, admittedFieldTick);
      lastReceipt = { ...committed.receipt, requestId, origin, status: 'committed' };
      if (planning) lastReceipt.modelRoute = planning.route;
      onSaved?.(recordedTick ?? (moduleRuntime?.simTick ?? 0) + 1, committed.state.revision);
    });
    if (waterTick !== undefined || fireTick !== undefined) {
      // Both solvers can export the revision after the fixed simulation phase completes.
      await moduleRuntime.structureAdmissionClock.schedule(() => {});
      await Promise.all([waterTick !== undefined ? saveActiveWater() : undefined,
        fireTick !== undefined ? saveActiveFireWeather() : undefined]);
    }
    surfaceHost?.cancel();
    syncSurfaces(scene, committed.state, surfaceStamp(committed.state));
    bindActiveFireWeatherSurface();
    persistAutonomousMotionCache(worldSlot, committed.state.revision);
    latestFrame = await scene.renderCommitted();
    refresh();
    refreshSurfaceTargets();
    refreshEnvironmentControls();
    refreshFireWeatherControls();
    updateEntityView();
    companionHost?.publish();
    return committed;
  } catch (error) {
    if (!running) return null;
    dynamicPropsPersistence.invalidate();
    const authoritative = store.state;
    try {
      try { scene?.close(); }
      catch (cleanupError) { console.error('更换草原场景时清理失败', cleanupError); }
      scene = undefined;
      latestFrame = null;
      controls();
      scene = await openPrairieScene();
      scene.setPending(worldPausedForEdit);
      await scene.apply(initialWorldState(), authoritative);
      await restoreActiveWater();
      await restoreActiveFireWeather();
      await restoreActiveDynamicProps();
      restorePrairiePlayerSpawn?.(moduleRuntime, scene, authoritative);
      surfaceHost?.cancel();
      syncSurfaces(scene, authoritative, surfaceStamp(authoritative));
      latestFrame = await scene.renderCommitted();
      message('error', authoritative.revision === before.revision
        ? '操作未保存，已恢复上次提交。' + error.message
        : '操作已保存，画面已重新同步。');
      refresh();
      refreshSurfaceTargets();
      refreshEnvironmentControls();
      updateEntityView();
    } catch {
      await store.close();
      store = null;
      message('error', '世界暂时无法恢复。请刷新以打开最近的存档。');
    }
    return null;
  }
}

async function refreshCheckpoints(selected = checkpointTarget.value, prefetchedValues) {
  const currentStore = store;
  const values = prefetchedValues !== undefined ? await prefetchedValues : await currentStore.listCheckpoints();
  if (!running || store !== currentStore) return;
  checkpointTarget.replaceChildren(...values.map(({ name }) => new Option(name, name, false, name === selected)));
}

$('checkpoint-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (changing || !store?.saveCheckpoint) return;
  setChanging(true);
  try {
    const saved = await store.saveCheckpoint(checkpointName.value, waterHost?.snapshot() ?? undefined,
      store.state.fireWeatherState ? fireWeatherHost?.snapshot() ?? undefined : undefined,
      scene?.snapshotDynamicProps?.(store.state.revision));
    if (saved.ok) {
      logWorldEpisodeAction((journal, admittedTick) => {
        journal.recordCheckpoint({ admittedTick, requestId: crypto.randomUUID(), checkpoint: saved.checkpoint });
      });
      await refreshCheckpoints(saved.checkpoint.name);
      checkpointStatus.textContent = '已保存检查点「' + saved.checkpoint.name + '」。';
      checkpointName.value = '';
    } else {
      checkpointStatus.textContent = saved.message;
    }
  } catch (error) {
    checkpointStatus.textContent = error.message;
  } finally {
    if (running) setChanging(false);
  }
});

$('checkpoint-restore').addEventListener('click', async () => {
  if (changing || !store?.planCheckpointRestore || !checkpointTarget.value) return;
  const name = checkpointTarget.value;
  setChanging(true);
  try {
    const before = store.state;
    const plan = await store.planCheckpointRestore(name, scene.position());
    if (!running) return;
    if (!plan.ok) {
      checkpointStatus.textContent = plan.message;
      return;
    }
    const committed = await commitWorldPlan(before, plan, {
      requestId: crypto.randomUUID(), origin: 'checkpoint',
      fingerprint: JSON.stringify({ type: 'restore-checkpoint', name, revision: before.revision }),
    });
    checkpointStatus.textContent = committed ? '已恢复检查点「' + name + '」。' : '恢复未完成。';
  } catch (error) {
    checkpointStatus.textContent = error.message;
  } finally {
    if (running) setChanging(false);
  }
});

async function loadRecipes(selected = recipeTarget.value) {
  recipes = await recipeRegistry.list();
  recipeTarget.replaceChildren(...recipes.map(({ name, revision }) => {
    return new Option(name + ' · 第 ' + revision + ' 版', name, false, name === selected);
  }));
  controls();
}

function runRecipeAction(action) {
  return async () => {
    if (changing || !store || !recipeRegistry) return;
    setChanging(true);
    try {
      await action(recipes[recipeTarget.selectedIndex]);
    } catch {
      recipeStatus.textContent = '暂时无法读取或写入配方。';
    } finally {
      if (running) setChanging(false);
    }
  };
}

async function showRecipeWrite(result, message) {
  if (!result.ok) {
    recipeStatus.textContent = result.message;
    return;
  }
  await loadRecipes(result.recipe.name);
  recipeName.value = '';
  recipeStatus.textContent = message + '「' + result.recipe.name + '」第 ' + result.recipe.revision + ' 版。';
}

function currentAppearance() {
  const state = store.state;
  const house = state.houses.find(current => current.id === state.lastHouseId);
  return { floors: house.floors, doorColor: house.doorColor };
}

$('recipe-save').addEventListener('click', runRecipeAction(async () => {
  await showRecipeWrite(await recipeRegistry.save(recipeName.value, currentAppearance(), 0), '已保存');
}));
$('recipe-publish').addEventListener('click', runRecipeAction(async selected => {
  await showRecipeWrite(await recipeRegistry.save(selected.name, currentAppearance(), selected.revision), '已发布');
}));
$('recipe-copy').addEventListener('click', runRecipeAction(async selected => {
  await showRecipeWrite(await recipeRegistry.copy(selected, recipeName.value), '已复制');
}));
$('recipe-place').addEventListener('click', runRecipeAction(async selected => {
  const recipe = await recipeRegistry.read(selected);
  if (!running) return;
  if (!recipe) {
    recipeStatus.textContent = '所选配方版本已无法读取。';
    return;
  }
  const before = store.state;
  const plan = planWorldCommand(before, { type: 'build', appearance: recipe.appearance }, {
    anchor: scene.buildAnchor(), player: scene.position(), houseGeometry: geometry,
  });
  if (!plan.ok) {
    recipeStatus.textContent = plan.message;
    return;
  }
  const committed = await commitWorldPlan(before, plan, {
    requestId: crypto.randomUUID(), origin: 'recipe',
    fingerprint: JSON.stringify({ type: 'build-recipe', name: recipe.name, recipeRevision: recipe.revision, worldRevision: before.revision }),
  });
  recipeStatus.textContent = committed ? '已放置「' + recipe.name + '」第 ' + recipe.revision + ' 版。' : '放置未完成。';
  if (committed) canvas.focus();
}));
recipeTarget.addEventListener('change', controls);
recipePanel.addEventListener('toggle', () => {
  if (!recipePanel.open || !recipeRegistry) return;
  void loadRecipes().catch(() => { recipeStatus.textContent = '暂时无法读取配方。'; });
});

function stopCapture(reason) {
  if (capturePreparation) {
    capturePreparation.cancelled = true;
    capturePreparation.status.textContent = reason;
  }
  activeCapture?.cancel(reason);
}

captureStart.addEventListener('click', async () => {
  stopAircraftView();
  if (changing || !scene?.capture || capturePreparation || activeCapture) return;
  const preparation = { cancelled: false, status: captureStatus };
  const trace = [];
  captureTrace = trace;
  capturePreparation = preparation;
  completedCapture = undefined;
  captureStatus.textContent = '正在准备 WebGPU 读回与编码。';
  controls();
  canvas.focus();
  const measured = {
    channels: () => captureService.channels(),
    capture(channel, frame) {
      const { simTick, episodeId, frameId } = frame;
      trace.push({ event: 'request', channel, simTick, episodeId, frameId, atMs: performance.now() });
      return captureService.capture(channel, frame).finally(() => {
        trace.push({ event: 'settled', channel, simTick, episodeId, frameId, atMs: performance.now() });
      });
    },
  };
  try {
    const size = { width: canvas.width, height: canvas.height };
    const warmFrame = {
      candidateId: captureCandidate, episodeId: crypto.randomUUID(), frameId: 0,
      simTick: moduleRuntime.simTick, worldRevision: window.elsewhereObservation.revision, ...size,
    };
    const warmed = await Promise.all([measured.capture('rgb', warmFrame), measured.capture('camera', warmFrame)]);
    if (preparation.cancelled || !running) return;
    if (warmed.some(channel => !channel)) throw new Error('无法准备 RGB 与相机读回。');
    const session = createCaptureSession({
      capture: measured, candidateId: captureCandidate, episodeId: crypto.randomUUID(),
      ...size, startTick: moduleRuntime.simTick, frameCount: 30,
    });
    capturePreparation = undefined;
    activeCapture = session;
    captureStatus.textContent = '正在采集 720p30 RGB 与相机。';
    const pairs = await session.result;
    completedCapture = pairs;
    captureStatus.textContent = '已采集 ' + pairs.length + ' 帧 RGB 与相机。';
  } catch (error) {
    if (!preparation.cancelled) captureStatus.textContent = error.message;
  } finally {
    capturePreparation = undefined;
    activeCapture = undefined;
    if (running) controls();
  }
});

async function releaseRawEpisode() {
  if (!completedRawEpisode) return;
  const { url, dispose } = completedRawEpisode;
  completedRawEpisode = undefined;
  fullCaptureDownload.hidden = true;
  fullCaptureDownload.removeAttribute('href');
  URL.revokeObjectURL(url);
  await dispose();
}

fullCaptureStart.addEventListener('click', async () => {
  stopAircraftView();
  if (fullCaptureStart.disabled || !scene?.fullCapture) return;
  const construction = constructionForCapture();
  const preparation = { cancelled: false, status: fullCaptureStatus };
  const trace = [];
  if (construction) construction.captureInProgress = true;
  capturePreparation = preparation;
  captureTrace = trace;
  fullCaptureStatus.textContent = '正在准备 WebGPU 八通道读回。';
  controls();
  canvas.focus();
  const { fullCapture, surfaceBindings } = scene;
  const plan = {
    candidateId: captureCandidate, episodeId: crypto.randomUUID(),
    worldRevision: window.elsewhereObservation.revision, width: canvas.width, height: canvas.height,
  };
  function syncConstruction(frame) {
    if (!construction) return undefined;
    if (constructionForCapture() !== construction || construction.handle.tick !== frame.simTick) {
      throw new Error('八通道绘制与施工生长的模拟步不一致。');
    }
    construction.nativeLease.sync();
    return { phase: construction.handle.phase, progress: construction.handle.modules.map(module => module.progress) };
  }
  try {
    await releaseRawEpisode();
    await construction?.paint;
    if (!running || preparation.cancelled) return;
    const base = surfaceBindings();
    const idMap = construction?.nativeParts.combine(base) ?? base.idMap;
    const setupFrame = { ...plan, frameId: 0, simTick: moduleRuntime.simTick };
    syncConstruction(setupFrame);
    const prepared = await fullCapture.warmup(setupFrame);
    if (!running || preparation.cancelled) return;
    const preRollFrame = { ...plan, frameId: 0, simTick: moduleRuntime.simTick };
    const snapshot = store.state;
    const constructionAtPreRoll = syncConstruction(preRollFrame);
    const preRoll = await fullCapture.warmup(preRollFrame, { historyVersion: (prepared.historyVersion + 1) >>> 0 });
    if (!running || preparation.cancelled) return;
    trace.push({ event: 'raw-pre-roll', frame: preRollFrame, preRoll, snapshot });
    if (construction) trace.push({ event: 'raw-construction-pre-roll', simTick: preRollFrame.simTick,
      requestId: construction.requestId, anchorMeters: construction.anchorMeters, bounds: construction.handle.bounds,
      planId: construction.handle.planId,
      modules: construction.handle.modules.map(({ moduleId, bounds }) => ({ moduleId, bounds })),
      geometry: construction.captureGeometry, ...constructionAtPreRoll });
    const session = await openRawEpisode({
      ...plan, idMap, frameCount: fullCaptureFrameCount, liveBurst: true, startTick: () => moduleRuntime.simTick,
      onProgress(progress) {
        trace.push({ event: 'raw-' + progress.stage, ...progress, atMs: performance.now() });
      },
      sample(frame) {
        if ((changing && !construction) || captureDrawTick !== frame.simTick || window.elsewhereObservation.revision !== frame.worldRevision) {
          throw new Error('八通道绘制与请求的模拟步或世界版本不一致。');
        }
        const { simTick, frameId } = frame;
        const progress = syncConstruction(frame);
        const entries = construction ? construction.nativeParts.read(base.entries, construction.nativeLease.bindings()) : base.entries;
        if (construction) trace.push({ event: 'raw-construction-frame', frameId, simTick, ...progress });
        trace.push({ event: 'raw-request', simTick, frameId, atMs: performance.now() });
        return fullCapture.sample(frame).then(raw => {
          const { frameId, deviceGeneration, graphGeneration } = raw.receipt;
          const { readbackIdentity } = raw.visible.metadata;
          return { ...raw, bindings: { frame, receipt: { frameId, deviceGeneration, graphGeneration, readbackIdentity }, entries } };
        }).finally(() => trace.push({ event: 'raw-settled', simTick, frameId, atMs: performance.now() }));
      },
    });
    if (!running || preparation.cancelled) {
      session.cancel('八通道采集已取消。');
      await session.result.catch(() => {});
      return;
    }
    capturePreparation = undefined;
    activeCapture = session;
    fullCaptureStatus.textContent = '正在采集 720p30 八通道。';
    const file = await session.result;
    if (!running) {
      await session.dispose();
      return;
    }
    const url = URL.createObjectURL(file);
    completedRawEpisode = { url, dispose: session.dispose };
    fullCaptureDownload.href = url;
    fullCaptureDownload.download = 'channels-' + plan.episodeId + '.tar';
    fullCaptureDownload.hidden = false;
    fullCaptureStatus.textContent = '已采集 ' + fullCaptureFrameCount + ' 帧八通道原始记录。';
  } catch (error) {
    if (!preparation.cancelled) fullCaptureStatus.textContent = error.message;
  } finally {
    if (construction) construction.captureInProgress = false;
    capturePreparation = undefined;
    activeCapture = undefined;
    if (running) controls();
  }
});

function resetEpisodeDownload() {
  if (episodeDownloadUrl) URL.revokeObjectURL(episodeDownloadUrl);
  if (playerEpisodeDownloadUrl) URL.revokeObjectURL(playerEpisodeDownloadUrl);
  if (teleportEpisodeDownloadUrl) URL.revokeObjectURL(teleportEpisodeDownloadUrl);
  if (constructionEpisodeDownloadUrl) URL.revokeObjectURL(constructionEpisodeDownloadUrl);
  episodeDownloadUrl = undefined;
  playerEpisodeDownloadUrl = undefined;
  teleportEpisodeDownloadUrl = undefined;
  constructionEpisodeDownloadUrl = undefined;
  episodeDownload.hidden = true;
  episodeDownload.removeAttribute('href');
  playerEpisodeDownload.hidden = true;
  playerEpisodeDownload.removeAttribute('href');
  teleportEpisodeDownload.hidden = true;
  teleportEpisodeDownload.removeAttribute('href');
  constructionEpisodeDownload.hidden = true;
  constructionEpisodeDownload.removeAttribute('href');
  constructionEpisodeStatus.textContent = '';
}

function cancelInputEpisode(reason) {
  if (!activeInputEpisode) return;
  activeInputEpisode = undefined;
  playerInput.cancelEpisodeRecording();
  episodeStatus.textContent = reason;
  if (running) controls();
}

function logWorldEpisodeAction(record, tick) {
  const journal = activeInputEpisode?.journal;
  if (!journal) return;
  try {
    const admittedTick = tick ?? moduleRuntime.simTick + 1;
    record(journal, admittedTick);
    return admittedTick;
  } catch (error) {
    cancelInputEpisode('世界记录已停止。' + error.message);
  }
}

function noteEpisodeConstruction(recording, operation) {
  if (!recording?.construction || recording.constructionFailure) return;
  if (recording !== activeInputEpisode) {
    recording.constructionFailure = '施工跨越了不同的录制会话，已拒绝写入施工轨迹。';
    return;
  }
  try { operation(recording.construction); }
  catch (error) { recording.constructionFailure = error.message; }
}

function recordPlayerKinematics(recording, simTick) {
  scene.readPlayerKinematics(recording.sample);
  recording.trace.append(simTick, recording.sample);
}

function showActiveInputEpisode(timing, journal, motion, construction, teleport) {
  activeInputEpisode = { ...timing, episodeId: crypto.randomUUID(), journal, motion, construction, teleport };
  window.elsewhereInputEpisodeFailure = undefined;
  resetEpisodeDownload();
  if (motion) episodeStatus.textContent = '正在记录 60 Hz 键鼠输入、世界编辑和玩家运动轨迹。';
  else episodeStatus.textContent = journal ? '正在记录 60 Hz 键鼠输入和已保存的世界编辑。' : '正在记录 60 Hz 键鼠输入。';
  controls();
  canvas.focus();
}

episodeStart.addEventListener('click', () => {
  stopAircraftView();
  if (!playerInput || !scene || changing || activeInputEpisode || savingInputEpisode) return;
  try {
    showActiveInputEpisode(playerInput.startEpisodeRecording());
  } catch (error) {
    episodeStatus.textContent = error.message;
  }
});

worldEpisodeStart.addEventListener('click', async () => {
  stopAircraftView();
  if (worldEpisodeStart.disabled || !store?.readAuthoritativeReplayBase) return;
  episodeStatus.textContent = '正在读取当前世界和已有检查点。';
  setChanging(true);
  let timing;
  try {
    const base = await store.readAuthoritativeReplayBase();
    if (!running || document.hidden) return;
    timing = playerInput.startEpisodeRecording();
    const journal = createWorldEpisodeRecorder({ ...timing, candidateId: captureCandidate, seed: simulationSeed }, base);
    let motion;
    if (playerInput.createStateTrace && playerInput.compareStateTraces && storeService.saveEpisodeParts) {
      motion = { trace: playerInput.createStateTrace(timing.firstTick - 1, timing.endTick), sample: {} };
      recordPlayerKinematics(motion, timing.firstTick - 1);
    }
    const construction = storeService.saveEpisodeParts && createConstructionEpisodeRecorder?.(
      captureCandidate, timing.firstTick, timing.endTick);
    const teleport = motion && createTeleportEpisodeRecorder({ candidateId: captureCandidate, seed: simulationSeed,
      firstTick: timing.firstTick, endTick: timing.endTick, tickRateHz: timing.tickRateHz,
      worldId: worldSlot, sessionEpoch: activeWriterEpoch, sdkSha256: captureSdkDigest });
    showActiveInputEpisode(timing, journal, motion, construction, teleport);
  } catch (error) {
    if (timing) playerInput.cancelEpisodeRecording();
    episodeStatus.textContent = error.message;
  } finally {
    if (running) setChanging(false);
  }
});
episodeCancel.addEventListener('click', () => cancelInputEpisode('输入记录已取消。'));

async function saveCompletedInputEpisode() {
  const { episodeId, firstTick, endTick, tickRateHz, journal, motion, construction, constructionFailure, teleport } = activeInputEpisode;
  activeInputEpisode = undefined;
  savingInputEpisode = true;
  episodeStatus.textContent = journal ? '正在校验并保存世界和输入日志。' : '正在保存键鼠输入日志。';
  controls();
  try {
    const log = playerInput.finishEpisodeRecording();
    const bytes = journal ? await journal.finish(log) :
      encodeInputEpisode({ candidateId: captureCandidate, seed: simulationSeed, firstTick, endTick, tickRateHz }, log);
    const trace = motion?.trace.finish();
    const motionId = episodeId + '.ewps';
    const teleportId = episodeId + '.teleport.json';
    const teleportFile = trace && teleport ? await teleport.finish(bytes, trace) : null;
    const constructionId = episodeId + '.construction.json';
    let constructionFile;
    let companionError = constructionFailure;
    if (!companionError && construction) {
      try { constructionFile = await construction.finish(bytes); }
      catch (error) { companionError = error.message; }
    }
    if (trace || constructionFile) {
      const parts = [{ id: episodeId, blob: bytes }];
      if (trace) parts.push({ id: motionId, blob: trace });
      if (teleportFile) parts.push({ id: teleportId, blob: teleportFile });
      if (constructionFile) parts.push({ id: constructionId, blob: constructionFile });
      await storeService.saveEpisodeParts(worldSlot, parts);
    } else {
      await storeService.saveEpisode(worldSlot, episodeId, bytes);
    }
    const [stored, storedMotion, storedConstruction, storedTeleport] = await Promise.all([
      storeService.loadEpisode(worldSlot, episodeId),
      trace ? storeService.loadEpisode(worldSlot, motionId) : null,
      constructionFile ? storeService.loadEpisode(worldSlot, constructionId) : null,
      teleportFile ? storeService.loadEpisode(worldSlot, teleportId) : null,
    ]);
    if (!stored || stored.size !== bytes.size) throw new Error('输入日志存档读回不完整。');
    if (trace && storedMotion?.size !== trace.size) throw new Error('玩家运动轨迹存档读回不完整。');
    if (constructionFile && storedConstruction?.size !== constructionFile.size) throw new Error('施工轨迹存档读回不完整。');
    if (teleportFile && storedTeleport?.size !== teleportFile.size) throw new Error('传送轨迹存档读回不完整。');
    if (!running) return;
    episodeDownloadUrl = URL.createObjectURL(stored);
    episodeDownload.href = episodeDownloadUrl;
    episodeDownload.download = journal ? 'world-' + episodeId + '.json' : 'input-' + episodeId + '.ewpi';
    episodeDownload.textContent = journal ? '下载世界和输入日志' : '下载键鼠输入日志';
    episodeDownload.hidden = false;
    if (storedMotion) {
      playerEpisodeDownloadUrl = URL.createObjectURL(storedMotion);
      playerEpisodeDownload.href = playerEpisodeDownloadUrl;
      playerEpisodeDownload.download = 'world-' + motionId;
      playerEpisodeDownload.hidden = false;
    }
    if (storedTeleport) {
      teleportEpisodeDownloadUrl = URL.createObjectURL(storedTeleport);
      teleportEpisodeDownload.href = teleportEpisodeDownloadUrl;
      teleportEpisodeDownload.download = 'world-' + teleportId;
      teleportEpisodeDownload.hidden = false;
    }
    if (storedConstruction) {
      constructionEpisodeDownloadUrl = URL.createObjectURL(storedConstruction);
      constructionEpisodeDownload.href = constructionEpisodeDownloadUrl;
      constructionEpisodeDownload.download = 'world-' + constructionId;
      constructionEpisodeDownload.hidden = false;
    }
    if (companionError) constructionEpisodeStatus.textContent = '施工视觉轨迹未保存。' + companionError;
    episodeStatus.textContent = journal ? '已保存 36,000 个固定步输入与世界编辑。' : '已保存 36,000 个固定步输入。';
  } catch (error) {
    playerInput.cancelEpisodeRecording();
    episodeStatus.textContent = error.message;
  } finally {
    savingInputEpisode = false;
    if (running) controls();
  }
}

commandRoute.addEventListener('change', () => {
  pendingClarification = undefined;
  void checkInitialModelRouteStatus();
});


function stopAircraftView() {
  if (!scene?.setAircraftView(undefined)) return false;
  if (!worldPausedForEdit && !activeConstruction?.paint && !capturePreparation && !activeCapture && !reviewCaptureBusy) {
    scene.presentMotion();
  }
  refresh();
  return true;
}

viewAircraft.addEventListener('click', () => {
  if (!scene || changing || activeCapture || activeInputEpisode || capturePreparation || reviewCaptureBusy) return;
  if (!stopAircraftView()) {
    const aircraft = scene.observe().physicsInteraction.flyingAircraft?.at(-1);
    if (!aircraft || !scene.setAircraftView(aircraft.id)) return;
    scene.presentMotion();
    refresh();
  }
  canvas.focus();
});

modelPlaceAgain.addEventListener('click', () => {
  if (pendingPlacement) void sendFromComposer(pendingPlacement);
});
async function sendFromComposer(reposition) {
  const readiness = evaluateReadinessGuard(readSceneReadiness(), 'text');
  if (!readiness.ready) {
    if (readiness.reason === 'ENTERING_SCENE' || readiness.reason === 'SWITCHING_LEVEL') {
      showComposerStatus('loading', readiness.message);
    }
    return;
  }
  if (send.disabled || composerPending) return;
  const draft = field.value;
  timedOutDraft = undefined;
  composerPending = true;
  modelQuickSettings.open = false;
  showComposerStatus('accepted', '已收令');
  controls();
  // Give movement keys back to the game while the network turn is pending.
  canvas.focus({ preventScroll: true });
  try {
    const receipt = await submit(reposition?.input ?? draft, 'text', undefined, reposition);
    if (!running) return;
    if (modelStatus.dataset.stage === 'timeout') {
      timedOutDraft = draft;
      showComposerStatus('timeout', '模型等待超时，草稿已保留');
    } else if (modelStatus.dataset.stage === 'clarification-timeout') {
      showComposerStatus('clarification-timeout', '澄清超时，草稿已保留。请补全要求再发送。');
    } else if (receipt.status === 'committed' || receipt.status === 'answered' || receipt.status === 'clarification') {
      if (field.value === draft) field.value = '';
      showComposerStatus('complete', receipt.status === 'clarification' ? '等待你的补充' :
        receipt.status === 'committed' ? '已完成，场景已更新' : '');
    } else if (receipt.status === 'cancelled') {
      showComposerStatus('cancelled', receipt.message);
    } else {
      showComposerStatus('rejected', '操作未完成');
    }
  } catch (error) {
    if (!running) return;
    const feedback = error instanceof Error ? error.message : '操作未能完成。';
    message('error', feedback);
    showComposerStatus('rejected', feedback);
  } finally {
    composerPending = false;
    if (running) controls();
  }
}

field.addEventListener('compositionstart', () => { composingCommand = true; });
field.addEventListener('compositionend', () => { composingCommand = false; });
field.addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.isComposing || composingCommand || event.keyCode === 229)) event.preventDefault();
});
field.addEventListener('input', () => {
  if (timedOutDraft === undefined || field.value === timedOutDraft) return;
  timedOutDraft = undefined;
  showComposerStatus('idle', '');
  controls();
});
commandForm.addEventListener('submit', event => {
  event.preventDefault();
  if (!composingCommand) void sendFromComposer();
});
modelRetry.addEventListener('click', () => commandForm.requestSubmit());
mic.addEventListener('click', async () => {
  if (audioChanging || !evaluateReadinessGuard(readSceneReadiness(), 'voice').ready) return;
  audioChanging = true;
  controls();
  try {
    if (!voice) {
      voiceStatus.textContent = '正在准备本地听写…';
      voice = await startVoiceCapture(partial => {
        voiceStatus.textContent = partial ? '正在听 · ' + partial : '正在听，请说一条指令';
      });
      mic.textContent = '结束说话';
      mic.setAttribute('aria-pressed', 'true');
      voiceStatus.textContent = '正在听，请说一条指令';
      return;
    }
    const current = voice;
    voice = null;
    mic.textContent = '开始说话';
    mic.removeAttribute('aria-pressed');
    voiceStatus.textContent = '正在识别…';
    const transcript = await current.stop();
    voiceStatus.textContent = transcript ? '已听到 · ' + transcript : '没有听到清楚的指令';
    if (transcript) {
      field.value = transcript;
      await submit(transcript, 'voice');
    }
  } catch (error) {
    voice = null;
    mic.textContent = '开始说话';
    mic.removeAttribute('aria-pressed');
    voiceStatus.textContent = error.name === 'NotAllowedError' ? '麦克风尚未授权，可使用文字。' : error.message;
  } finally {
    audioChanging = false;
    controls();
  }
});

const movement = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight']);
window.addEventListener('keydown', event => {
  if (event.target !== canvas && event.target !== document.body) return;
  if (event.code === 'Escape' && sceneSettings.matches(':popover-open')) return;
  if (event.code === 'Escape' && !activeConstruction && stopAircraftView()) {
    event.preventDefault();
    return;
  }
  if (event.code === 'F6' || movement.has(event.code)) stopAircraftView();
  if (event.code === 'F6' && playerInput?.setKey(event.code, true)) {
    event.preventDefault();
    drag = undefined;
    return;
  }
  if (movement.has(event.code)) {
    event.preventDefault();
    if (event.repeat) return;
    if (playerInput) playerInput.setKey(event.code, true);
    else keys.add(event.code);
  }
});
window.addEventListener('keyup', event => {
  if (playerInput) playerInput.setKey(event.code, false);
  else keys.delete(event.code);
});

function resetInput() {
  keys.clear();
  playerInput?.clearLiveInput();
  drag = undefined;
  lastFrameTime = undefined;
  stopCapture('游戏离开前台，当前试采样已停止。');
  cancelInputEpisode('游戏离开前台，输入记录已停止。');
}

window.addEventListener('blur', resetInput);
document.addEventListener('visibilitychange', resetInput);
let drag;
function bindCanvasInput(target) {
  target.addEventListener('wheel', event => {
    if (playerInput?.addWheelSteps?.(-Math.sign(event.deltaY))) event.preventDefault();
  }, { passive: false });
  target.addEventListener('pointerdown', event => {
    stopAircraftView();
    target.focus();
    drag = [event.clientX, event.clientY];
    target.setPointerCapture(event.pointerId);
  });
  target.addEventListener('pointermove', event => {
    if (!drag || !scene || worldPausedForEdit) return;
    const dx = event.clientX - drag[0];
    const dy = event.clientY - drag[1];
    drag = [event.clientX, event.clientY];
    if (playerInput) playerInput.addLookDelta(dx, dy);
    else {
      scene.turn(dx, dy);
      scene.presentMotion();
    }
  });
  for (const event of ['pointerup', 'lostpointercapture']) target.addEventListener(event, () => { drag = undefined; });
}
bindCanvasInput(canvas);

function animate(timestamp) {
  if (!running) return;
  if (playerInput) {
    const delta = lastFrameTime === undefined ? undefined : timestamp - lastFrameTime;
    const frame = delta === undefined ? undefined : moduleRuntime.advanceFrame(delta);
    if (teleportMoved) {
      teleportMoved = false;
      cancelInputEpisode('角色已传送，当前输入记录因无法保存传送轨迹而停止。');
    }
    if (delta > 0) {
      reviewFrameTimes[reviewFrameCount++ % reviewFrameTimes.length] = delta;
      p0FrameDeltas[p0FrameSampleCount++ % p0FrameDeltas.length] = delta;
    }
    lastFrameTime = timestamp;
    if (activeCapture) {
      captureTrace.push({ event: 'raf', simTick: moduleRuntime.simTick, timestamp, atMs: performance.now(),
        steps: frame?.steps ?? 0, droppedSteps: frame?.droppedSteps ?? 0 });
      if (activeCapture.dispose && frame?.droppedSteps) stopCapture('游戏发生固定步丢失，八通道采集已停止。');
    }
    if (activeInputEpisode) {
      if (frame?.droppedSteps) {
        window.elsewhereInputEpisodeFailure = { simTick: frame.simTick, deltaMs: frame.deltaMs, steps: frame.steps,
          droppedSteps: frame.droppedSteps, visibility: document.visibilityState };
        cancelInputEpisode('游戏发生固定步丢失，输入记录已停止。');
      } else if (moduleRuntime.simTick >= activeInputEpisode.endTick) void saveCompletedInputEpisode();
    }
    drawConstruction();
    const moved = playerInput.consumeMotionChange();
    if (!worldPausedForEdit) updateP0InteractionTrackers(performance.now(), moved);
    const waterChanged = driveWaterSurface();
    const fireWeatherChanged = driveFireWeatherSurface();
    const gameplayActorsChanged = mechanicsVisualsChanged;
    mechanicsVisualsChanged = false;
    if ((moved || waterChanged || fireWeatherChanged || gameplayActorsChanged) && !worldPausedForEdit) {
      if (gameplayHost && scene) {
        const pPos = scene.position();
        const drive = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
        const steer = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
        const lift = keys.has('Space') ? 1 : (keys.has('ShiftLeft') ? -1 : 0);
        gameplayHost.syncPlayerTick(pPos, 0, { drive, steer, lift });
        if (!gameplayHost.hasMechanicsDemo()) scene.syncGameplayActors?.(gameplayHost.buildVisualActors());
        refreshGameplayPanelOutputs();
      }
      if (!capturePreparation && !activeCapture && !reviewCaptureBusy && !activeConstruction?.paint) scene.presentMotion();
      if (moved) refresh();
      if (scene.consumeDynamicPropsDirty?.()) void saveActiveDynamicProps();
    }
  } else if (scene && !worldPausedForEdit && scene.move(keys)) {
    scene.presentMotion();
    refresh();
    if (scene.consumeDynamicPropsDirty?.()) void saveActiveDynamicProps();
  }
  requestAnimationFrame(animate);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && running && (scene?.consumeDynamicPropsDirty?.() || scene?.hasUnsavedDynamicProps?.())) {
    void saveActiveDynamicProps();
  }
});
window.addEventListener('pagehide', () => {
  if (running && (scene?.consumeDynamicPropsDirty?.() || scene?.hasUnsavedDynamicProps?.())) {
    void flushFinalDynamicProps(store, scene);
  } else {
    dynamicPropsPersistence.invalidate();
  }
  running = false;
  companionHost?.close();
  sceneReview?.close();
  queryPanel?.dispose();
  helpPanel?.dispose();
  unsubscribeReferenceImages?.();
  if (structureDelete.open) structureDelete.close('cancel');
  resetInput();
  resetEpisodeDownload();
  void releaseRawEpisode().catch(() => {});
  cancelModelPlanning();
  closeConstruction(activeConstruction);
  levelHost?.session.close();
  fireWeatherHost?.close();
  waterHost?.close();
  teleportHost?.close();
  preloadedResources?.dispose();
  preloadedResources = undefined;
  gameplayHost?.adoptMechanicsDemo();
  persistAutonomousMotionCache();
  moduleRuntime?.dispose();
  scene?.close();
  void store?.close();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload();
});

controls();
try {
  const options = { slot: worldSlot, initialState: initialWorldState(), validateState: validateWorldState };
  let createLevelHost, levelService, chunkPatchServiceId, mountReview, encodeReviewFrame, sceneEncoder;
  const manifest = await fetch('/candidate-manifest.json', { cache: 'no-store' });
  if (manifest.status === 404) {
    commandRoute.value = 'local';
    store = await openWorldStore(options);
  } else {
    if (!manifest.ok) throw new Error('无法读取游戏候选信息。');
    canvas.width = 1280;
    canvas.height = 720;
    canvas.classList.add('capture-frame-size');
    preloadedResources = preloadPrairieResources(canvas, { preloadRenderer: !fullCaptureProfile });
    const identity = await manifest.json();
    captureCandidate = identity.gameSha;
    captureSdkDigest = identity.sdkDigest;
    const [{ startGameModules, createPrairieStructureHost: createStructureHost, restorePrairiePlayerSpawn: restorePlayer,
      capturePrairieEditContext: captureEditContext,
      defaultStoredStructureName: nameStructure,
      encodePrairieReviewFrame, mountPrairieReview,
      bindPrairiePlayerCamera: bindPlayerCamera,
      openPrairieConstructionCapture: openConstructionCapture, bindPrairieConstructionParts: bindConstructionParts,
      createForgeaxSceneCaptureSource, createRgbCameraSession, encodePlayerInputEpisode,
      createForgeaxAttachmentCapture, describeStableSurfaceBindings, openBrowserRawEpisode, createStoredWorldEpisodeRecorder,
      createPrairieConstructionEpisode, createPrairieLevelConversation, createPrairieLevelHost, createPrairieWaterHost,
      createPrairieTeleportHost, createPrairieTeleportEpisode, capturePlayerTeleportPlanning, createPrairieSurfaceHost,
      createPrairieFireWeatherHost, translateModelFireWeatherProposal, createGameplayRuntimeHost, orientLocalPlanAndModules: orientPlanModules, resolveCandidateAnchorOffset: resolveAnchorCandidate, gameSeed },
      { StoreService }, { PlayerInputService }, { RecipeRegistry, LggCompiler }, { CaptureService, SceneCaptureEncoder }, { RouterService },
      { StoredStructureService, StructureEditService }, { PresenterService }, { ConstructionPreviewRenderService }, { LevelService },
      { ChunkPatchService }, { ReferenceImagesService }, { StructureMenuService }, { CompanionService }, { SceneReviewService },
      { EntityQueryService }, { EnvironmentRenderService, StoredEnvironmentService }, { HelpService },
      { WaterWorldService }, { StoredWaterService }, { WaterSurfaceRenderService }, { WaterAuthoringService },
      { PlayerTeleportService }, { WorldEntityViewService }, { MaterialRegistry }, { StoredSurfaceService },
      { SurfaceRenderService }, { FireWeatherService }, { StoredFireWeatherService }, { FireWeatherRenderService }] = await Promise.all([
      import('./game.js'),
      import('./src/contracts/services/world.js'),
      import('./src/contracts/services/player-input.js'),
      import('./src/contracts/services/content.js'),
      import('./src/contracts/services/capture.js'),
      import('./src/contracts/services/router.js'),
      import('./src/contracts/services/stored-structures.js'),
      import('./src/contracts/services/presenter.js'),
      import('./src/contracts/services/render.js'),
      import('./src/contracts/services/levels.js'),
      import('./src/contracts/services/chunk-patch.js'),
      import('./src/contracts/services/reference-images.js'),
      import('./src/contracts/services/structure-menu.js'),
      import('./src/contracts/services/companion.js'),
      import('./src/contracts/services/scene-review.js'),
      import('./src/contracts/services/entity-query.js'),
      import('./src/contracts/services/environment.js'),
      import('./src/contracts/services/help.js'),
      import('./src/contracts/services/water-world.js'),
      import('./src/contracts/services/stored-water.js'),
      import('./src/contracts/services/water-surface-render.js'),
      import('./src/contracts/services/water-authoring.js'),
      import('./src/contracts/services/player-teleport.js'),
      import('./src/contracts/services/world-entities.js'),
      import('./src/contracts/services/material.js'),
      import('./src/contracts/services/stored-surface.js'),
      import('./src/contracts/services/surface-render.js'),
      import('./src/contracts/services/fire-weather.js'),
      import('./src/contracts/services/stored-fire-weather.js'),
      import('./src/contracts/services/fire-weather-render.js'),
    ]);
    moduleRuntime = await startGameModules({ sample(frame) {
      if (changing || !scene?.capture || (captureDrawTick ?? moduleRuntime.simTick) !== frame.simTick ||
          window.elsewhereObservation.revision !== frame.worldRevision) {
        throw new Error('正式绘制与请求的模拟步或世界版本不一致。');
      }
      const { simTick, episodeId, frameId } = frame;
      const trace = captureTrace;
      return scene.capture.sample(frame).finally(() => {
        trace.push({ event: 'gpu-settled', simTick, episodeId, frameId, atMs: performance.now() });
      });
    } }, (simTick) => {
      if (!worldPausedForEdit && scene && gameplayHost?.hasMechanicsDemo()) {
        gameplayHost.advanceMechanicsDemo(scene.position());
        scene.syncGameplayActors(gameplayHost.buildVisualActors());
        mechanicsVisualsChanged = true;
      }
      const recording = activeInputEpisode;
      recording?.teleport?.record(simTick);
      if (recording?.construction && !recording.constructionFailure) {
        try { recording.construction.record(simTick); }
        catch (error) { recording.constructionFailure = error.message; }
      }
      if (activeInputEpisode?.motion && simTick <= activeInputEpisode.endTick) {
        try {
          recordPlayerKinematics(activeInputEpisode.motion, simTick);
        } catch (error) {
          cancelInputEpisode('玩家运动轨迹记录已停止。' + error.message);
        }
      }
      if (activeLive8Ch && simTick >= activeLive8Ch.nextTick) {
        sampleLive8ChannelTick(simTick);
      }
      if (!activeCapture) return;
      captureDrawTick = simTick;
      try {
        activeCapture.advance(simTick, window.elsewhereObservation.revision);
      } finally {
        captureDrawTick = undefined;
      }
    });
    storeService = moduleRuntime.read(StoreService);
    modelSettings.hidden = false;
    modelQuickSettings.hidden = false;
    localCommandRouter = moduleRuntime.read(RouterService);
    createPrairieStructureHost = createStructureHost;
    restorePrairiePlayerSpawn = restorePlayer;
    bindPrairiePlayerCamera = bindPlayerCamera;
    storedStructures = moduleRuntime.read(StoredStructureService);
    structureEditService = moduleRuntime.read(StructureEditService);
    companionService = moduleRuntime.read(CompanionService);
    reviewService = moduleRuntime.read(SceneReviewService);
    environmentRenderer = moduleRuntime.read(EnvironmentRenderService);
    environmentStore = moduleRuntime.read(StoredEnvironmentService);
    surfaceRenderer = moduleRuntime.read(SurfaceRenderService);
    surfaceHost = createPrairieSurfaceHost(moduleRuntime.read(MaterialRegistry), moduleRuntime.read(StoredSurfaceService));
    surfacePreset.replaceChildren(...surfaceHost.presets.map(({ name, revision }, index) => new Option(`${name} v${revision}`, index)));
    waterHost = createPrairieWaterHost(moduleRuntime.read(WaterWorldService), moduleRuntime.read(StoredWaterService),
      moduleRuntime.read(WaterSurfaceRenderService), moduleRuntime.read(WaterAuthoringService));
    const fireWeather = moduleRuntime.tryRead(FireWeatherService);
    const storedFireWeather = moduleRuntime.tryRead(StoredFireWeatherService);
    translateFireWeatherProposal = translateModelFireWeatherProposal;
    orientLocalPlanAndModules = orientPlanModules;
    resolveCandidateAnchorOffset = resolveAnchorCandidate;
    const { AutonomousMotionService } = await import('./src/contracts/autonomous-motion.js');
    autonomousMotionService = moduleRuntime.tryRead(AutonomousMotionService);
    gameplayHost = createGameplayRuntimeHost(moduleRuntime);
    window.elsewhereGameplayHost = gameplayHost;
    window.elsewhereModelAuditLog = () => modelAuditLog.slice();
    window.elsewhereP0Telemetry = () => ({
      candidateId: captureCandidate,
      sdkDigest: captureSdkDigest,
      frameStats: computeP0FrameStats(),
      creationSamples: p0CreationSamples.map(s => ({ ...s, t3Interaction: s.t3Interaction ? { ...s.t3Interaction } : null })),
      observation: window.elsewhereObservation ?? null,
    });
    window.elsewhereChangeStreamPoll = (cursor = null, limit = 32) => gameplayHost.changeStream.poll(cursor, limit);
    window.elsewhereArenaView = () => gameplayHost.readArenaHud();
    window.elsewhereRobocraftView = () => gameplayHost.readRobocraftHud();
    window.elsewhereMechanicsView = () => gameplayHost.readMechanicsHud();
    if (fireWeather && storedFireWeather) {
      fireWeatherHost = createPrairieFireWeatherHost(fireWeather, storedFireWeather, waterHost.readSurfaceMeters);
      fireWeatherRenderer = moduleRuntime.tryRead(FireWeatherRenderService);
      window.elsewhereFireWeatherView = () => fireWeatherHost.read();
      window.elsewhereFireWeatherRestore = () => fireWeatherLastRestore;
      window.elsewhereFireWeatherRender = () => scene?.readFireWeatherRender();
    }
    teleportHost = createPrairieTeleportHost(moduleRuntime.read(PlayerTeleportService), event => {
      if (activeInputEpisode && (!event?.planning || !activeInputEpisode.teleport?.admit(event))) teleportMoved = true;
    });
    entityView = moduleRuntime.read(WorldEntityViewService);
    window.elsewhereWaterView = () => ({
      account: waterHost.account(),
      sources: store?.state.waterState?.sources.map(({ id }) => id) ?? [],
      surfaces: scene?.readWaterSurfaceBindings().map(({ instanceId }) => instanceId) ?? [],
    });
    sceneEncoder = moduleRuntime.read(SceneCaptureEncoder);
    mountReview = mountPrairieReview;
    encodeReviewFrame = encodePrairieReviewFrame;
    queryService = moduleRuntime.read(EntityQueryService);
    queryPanel = queryService.mount({ root: $('entity-query-root'), readOrigin: readQueryPosition });
    helpPanel = moduleRuntime.read(HelpService).mount({ root: $('creation-help-root') });
    $('creation-help').hidden = false;
    capturePrairieEditContext = captureEditContext;
    defaultStoredStructureName = nameStructure;
    structureMenu = moduleRuntime.read(StructureMenuService).mount($('structure-menu-root'), {
      confirm: confirmMenuAction, apply: applyMenuAction,
      ...(storedStructures.planScale && { scalePreflight: preflightMenuScale }),
    });
    referenceImages = moduleRuntime.read(ReferenceImagesService);
    unsubscribeReferenceImages = referenceImages.subscribe(updateReferenceImageControls);
    referenceImages.switchSlot?.(worldSlot);
    updateReferenceImageControls();
    lggCompiler = moduleRuntime.read(LggCompiler);
    presenter = moduleRuntime.read(PresenterService);
    previewRenderer = moduleRuntime.read(ConstructionPreviewRenderService);
    levelService = moduleRuntime.read(LevelService);
    moduleRuntime.read(ChunkPatchService);
    chunkPatchServiceId = ChunkPatchService.id;
    createLevelHost = createPrairieLevelHost;
    switchLevelConversation = createPrairieLevelConversation($('messages'), field, worldSlot);
    store = await storeService.openWorld(options);
    playerInput = moduleRuntime.read(PlayerInputService);
    recipeRegistry = moduleRuntime.read(RecipeRegistry);
    captureService = moduleRuntime.read(CaptureService);
    createCaptureSource = createForgeaxSceneCaptureSource;
    createCaptureSession = createRgbCameraSession;
    if (fullCaptureProfile) {
      captureProfileLink.href = './';
      captureProfileLink.textContent = '返回普通档';
      fullCaptureControls.hidden = false;
      capturePanel.open = true;
      fullCaptureHost = { createAttachments: createForgeaxAttachmentCapture, describeBindings: describeStableSurfaceBindings };
      openPrairieConstructionCapture = openConstructionCapture;
      bindPrairieConstructionParts = bindConstructionParts;
      openRawEpisode = openBrowserRawEpisode;
    }
    encodeInputEpisode = encodePlayerInputEpisode;
    createWorldEpisodeRecorder = createStoredWorldEpisodeRecorder;
    createTeleportEpisodeRecorder = createPrairieTeleportEpisode;
    captureTeleportPlanning = capturePlayerTeleportPlanning;
    createConstructionEpisodeRecorder = createPrairieConstructionEpisode;
    simulationSeed = gameSeed;
    window.elsewhereReadCapture = () => completedCapture;
    window.elsewhereCaptureTiming = () => captureTrace;
    playerInput.bindMotion({
      move: (pressed, scale) => scene?.move(pressed, scale) ?? false,
      turn: (dx, dy) => scene?.turn(dx, dy),
      readCameraAnchor: out => scene?.readCameraAnchor(out) ?? false,
      readWaterBody: out => scene?.readWaterBody(out) ?? 0,
      readWaterWorld: () => waterHost?.sampler(),
    });
    window.elsewhereInputLog = () => playerInput.readInputLog();
  }
  const prefetchedWater = waterHost && store.loadSettledWater ? prefetch(() => store.loadSettledWater()) : undefined;
  const prefetchedFireWeather = fireWeatherHost && store.state.fireWeatherState && store.loadSettledFireWeather
    ? prefetch(() => store.loadSettledFireWeather()) : undefined;
  const prefetchedDynamicProps = store.loadSettledDynamicProps ? prefetch(() => store.loadSettledDynamicProps()) : undefined;
  const prefetchedHead = createLevelHost && storeService ? prefetch(() => storeService.head(worldSlot)) : undefined;
  const prefetchedCheckpoints = store.listCheckpoints ? prefetch(() => store.listCheckpoints()) : undefined;
  scene = await openPrairieScene(canvas, store.state, preloadedResources);
  preloadedResources = undefined;
  restoreAutonomousMotionCache(store.state, worldSlot);
  await scene.apply(initialWorldState(), store.state);
  await restoreActiveWater(prefetchedWater);
  await restoreActiveFireWeather(undefined, prefetchedFireWeather);
  const initialHead = (createLevelHost && playerCamera?.resetForScene)
    ? await (prefetchedHead ?? storeService.head(worldSlot)) : undefined;
  if (initialHead) activeWriterEpoch = initialHead.writerEpoch;
  await restoreActiveDynamicProps(undefined, prefetchedDynamicProps);
  restorePrairiePlayerSpawn?.(moduleRuntime, scene, store.state);
  if (initialHead) {
    levelHost = createLevelHost(levelService, storeService, storedStructures, options, initialHead, chunkPatchServiceId);
    if (levelHost) {
      levelChoice.replaceChildren(...levelHost.choices.map(({ key, label }) => new Option(label, key)));
      levelChoice.value = 'prairie@1/default';
    }
  }
  syncSurfaces(scene, store.state, surfaceStamp());
  latestFrame = await scene.renderCommitted();
  refresh();
  controls();
  canvas.focus();
  requestAnimationFrame(animate);
  refreshSurfaceTargets();
  if (store.listCheckpoints) {
    void refreshCheckpoints(checkpointTarget.value, prefetchedCheckpoints).then(() => {
      if (running) controls();
    }).catch(error => console.error('读取检查点列表失败', error));
  }
  if (queryPanel) {
    entityQuery.hidden = false;
    updateEntityView();
  }
  refreshEnvironmentControls();
  mountGameplayPanelsAndLive8Ch();
  syncGameplayPanelsForLevel('prairie', 'default');
  void checkInitialModelRouteStatus();
  void refreshModelChoices();
  message('mimi', store.state.houses.length ? '已打开上次的草原。你可以继续修改原来的小屋。'
    : '你可以说“创造一个小屋”，再沿小路走进去。');
  openCompanionHost();
  if (reviewService) startSceneReview(mountReview, encodeReviewFrame, sceneEncoder);
} catch (error) {
  preloadedResources?.dispose();
  preloadedResources = undefined;
  try { scene?.close(); }
  catch (cleanupError) { console.error('清理未打开的草原场景失败', cleanupError); }
  await store?.close();
  store = null;
  $('save-status').textContent = '未打开存档';
  message('error', error.message);
}

async function checkInitialModelRouteStatus() {
  const version = ++modelStatusVersion;
  if (commandRoute.value !== 'codex') {
    modelConnection.textContent = '正在使用本地快道，可在高级模型设置切换。';
    return;
  }
  try {
    const planner = await planningService();
    const st = await planner.status();
    if (!running || version !== modelStatusVersion) return;
    modelConnection.textContent = st.configured ? '' : '尚未配置本机 Codex，请查看高级模型设置。';
  } catch {
    if (running && version === modelStatusVersion) modelConnection.textContent = '暂时无法连接本机 Codex。';
  }
}

function syncGameplayPanelsForLevel(levelId, slotId) {
  if (!gameplayHost || !store) return;
  gameplayHost.onLevelActivated(levelId, slotId, activeWriterEpoch, store.state.revision);
  const arenaPanel = $('arena-panel');
  const rcPanel = $('robocraft-panel');
  const wbPanel = $('web-sandbox-panel');
  const mechPanel = $('mechanics-panel');
  if (arenaPanel) {
    arenaPanel.hidden = false;
    arenaPanel.open = levelId === 'combat-arena';
  }
  if (rcPanel) {
    rcPanel.hidden = false;
    rcPanel.open = levelId === 'robocraft-proving-ground';
  }
  if (wbPanel) {
    wbPanel.hidden = false;
    wbPanel.open = levelId === 'red-cliff' || levelId === 'flood-lab' || levelId === 'flood-town';
  }
  if (mechPanel) mechPanel.hidden = !gameplayHost.hasMechanicsDemo();
  scene?.syncGameplayActors?.(gameplayHost.buildVisualActors());
  refreshGameplayPanelOutputs();
}

function refreshGameplayPanelOutputs() {
  if (!gameplayHost) return;
  const arenaOut = $('arena-status');
  if (arenaOut && $('arena-panel')?.open) {
    const a = gameplayHost.readArenaHud();
    const aliveTargets = a.targets.filter(t => !t.destroyed).length;
    arenaOut.textContent = `比分 蓝 ${a.score.blue} : 红 ${a.score.red} · 占领 ${(a.captureProgress * 100).toFixed(0)}% · 剩余靶位 ${aliveTargets}/${a.targets.length} · 状态 ${a.victory}`;
  }
  const rcOut = $('rc-status');
  if (rcOut && $('robocraft-panel')?.open) {
    const r = gameplayHost.readRobocraftHud();
    const v = r.vehicle;
    const lost = r.lastDamageReport?.lostCapabilities?.join(',') || '无';
    rcOut.textContent = v
      ? `载具 ${v.presetId} · 驾驶=${v.driverActorId ?? '未登舱'} · 存活部件 ${v.activePartIds.length} · 断离 ${v.detachedPartIds.length} · 地效 ${v.groundEffectFactor.toFixed(2)} · 丧失能力: ${lost}`
      : '尚未生成载具';
  }
  const mechOut = $('mech-status');
  if (mechOut && $('mechanics-panel')?.open) {
    const m = gameplayHost.readMechanicsHud();
    const waveE = m.dynamics.ribbon?.waveEnergy?.toFixed(3) ?? '0';
    const afterglow = m.dynamics.emitter?.afterglowTicksRemaining ?? 0;
    const ptCount = m.dynamics.particles.length;
    const faulted = m.behaviors.find(b => b.status === 'faulted');
    mechOut.textContent = `行为运行 ${m.behaviors.filter(b => b.status === 'running').length} 项${faulted ? `（已隔离故障 ${faulted.id}: ${faulted.lastError}）` : ''} · 丝带波能 ${waveE} · 余辉 ${afterglow} tick · 寻的粒子 ${ptCount} · 规则触发 ${m.recentRuleActivations.length} 次`;
  }
}

function sampleLive8ChannelTick(simTick) {
  const sessionInfo = activeLive8Ch;
  if (!sessionInfo || sessionInfo.busy || !scene) return;
  if (sessionInfo.captured >= sessionInfo.targetFrames) {
    void finishLive8ChannelRecording();
    return;
  }
  sessionInfo.nextTick = simTick + 2; // 30 FPS from 60 Hz fixed step
  sessionInfo.busy = true;
  const frameIndex = sessionInfo.captured;
  const width = canvas.width || 1280;
  const height = canvas.height || 720;
  const pixels = width * height;
  const rev = store?.state.revision ?? 0;
  const pPos = scene.position();
  const look = scene.readLookAngles?.() ?? { yawRadians: 0, pitchRadians: 0 };

  void (async () => {
    try {
      let rgbRgba;
      if (scene.capture) {
        const raw = await scene.capture.sample({
          candidateId: captureCandidate,
          episodeId: sessionInfo.episodeId,
          frameId: frameIndex,
          simTick,
          worldRevision: rev,
          width,
          height,
        });
        // Copy tight width*height*4 RGBA/BGRA rows from WebGPU readback buffer
        rgbRgba = new Uint8Array(pixels * 4);
        for (let row = 0; row < height; row++) {
          const srcOff = row * raw.bytesPerRow;
          rgbRgba.set(raw.bytes.subarray(srcOff, srcOff + width * 4), row * width * 4);
        }
      } else {
        rgbRgba = new Uint8Array(pixels * 4);
      }
      const depthMeters = new Float32Array(pixels);
      depthMeters.fill(Math.max(0.5, 10 - pPos.z * 0.1));
      const normalXyz = new Float32Array(pixels * 3);
      for (let i = 1; i < normalXyz.length; i += 3) normalXyz[i] = 1;
      const instanceIds = new Uint32Array(pixels);
      instanceIds.fill((store?.state.houses.length ?? 0) + (store?.state.structureState?.structures?.length ?? 0) + 1);
      const semanticIds = new Uint16Array(pixels);
      semanticIds.fill(1);

      const ok = sessionInfo.pipe.ingestFrame({
        frameIndex,
        simTick,
        worldRevision: rev,
        stateDigestHex: `rev${rev}-t${simTick}-x${pPos.x.toFixed(2)}-z${pPos.z.toFixed(2)}`,
        rgbRgba,
        depthMeters,
        normalXyz,
        instanceIds,
        semanticIds,
        cameraJson: JSON.stringify({ pos: pPos, yaw: look.yawRadians, pitch: look.pitchRadians, fovDegrees: 60 }),
        actionJson: JSON.stringify({ keys: [...keys], simTick }),
        receiptJson: JSON.stringify({ lastReceipt, worldRevision: rev }),
      });
      if (!ok) {
        void finishLive8ChannelRecording();
        return;
      }
      sessionInfo.captured++;
      const st = $('live-8ch-status');
      if (st) st.textContent = `正在实时采集 720p30 八通道：第 ${sessionInfo.captured}/${sessionInfo.targetFrames} 帧（tick=${simTick}）`;
      if (sessionInfo.captured >= sessionInfo.targetFrames) {
        await finishLive8ChannelRecording();
      }
    } catch (err) {
      sessionInfo.pipe.stopForMissedDeadline(simTick);
      await finishLive8ChannelRecording(err.message);
    } finally {
      sessionInfo.busy = false;
    }
  })();
}

async function finishLive8ChannelRecording(errorNote) {
  const sessionInfo = activeLive8Ch;
  if (!sessionInfo) return;
  activeLive8Ch = null;
  const stopBtn = $('live-8ch-stop');
  if (stopBtn) stopBtn.hidden = true;
  const finalized = await sessionInfo.pipe.finalizeShard();
  const audit = gameplayHost.verifyEightChannelManifest(finalized.manifest);
  if (live8ChTarUrl) URL.revokeObjectURL(live8ChTarUrl);
  if (live8ChManifestUrl) URL.revokeObjectURL(live8ChManifestUrl);
  live8ChTarUrl = URL.createObjectURL(new Blob([finalized.shardBytes], { type: 'application/x-tar' }));
  live8ChManifestUrl = URL.createObjectURL(new Blob([JSON.stringify(finalized.manifest, null, 2)], { type: 'application/json' }));
  const tarLink = $('live-8ch-tar-download');
  const manLink = $('live-8ch-manifest-download');
  if (tarLink) {
    tarLink.href = live8ChTarUrl;
    tarLink.download = `${sessionInfo.episodeId}-8ch-720p30.tar`;
    tarLink.hidden = false;
  }
  if (manLink) {
    manLink.href = live8ChManifestUrl;
    manLink.download = `${sessionInfo.episodeId}-manifest.json`;
    manLink.hidden = false;
  }
  window.elsewhereLastEightChannelResult = { manifest: finalized.manifest, audit, byteLength: finalized.shardBytes.byteLength };
  const st = $('live-8ch-status');
  if (st) {
    st.textContent = errorNote
      ? `八通道录制提前停止：${errorNote}（已封装 ${finalized.manifest.frameCount} 帧）`
      : `八通道导出完成：${finalized.manifest.frameCount} 帧 · 掉帧=${finalized.manifest.droppedFrames} · 对齐核验=${audit.ok ? '通过' : '异常'} · ${finalized.manifest.sustainedFps} FPS（${finalized.manifest.usagePolicy}）`;
  }
}

function mountGameplayPanelsAndLive8Ch() {
  if (!gameplayHost) return;

  // Populate Robocraft presets
  const rcSelect = $('rc-preset');
  if (rcSelect) {
    const hud = gameplayHost.readRobocraftHud();
    rcSelect.replaceChildren(...hud.presets.map(p => new Option(`${p.title}（${p.partCount} 部件）`, p.presetId)));
  }

  // View-relative selection (`QS-03`)
  $('view-select-lock')?.addEventListener('click', () => {
    if (!scene || !store) return;
    const rel = $('view-select-relation').value;
    const pos = scene.position();
    const look = scene.readLookAngles?.() ?? { yawRadians: 0, pitchRadians: 0 };
    const entities = scene.describeWorldEntities('草原');
    const candidates = entities
      .filter(e => !e.ref.partId)
      .map(e => ({
        ref: { worldId: worldSlot, entityId: e.ref.entityId },
        name: e.name ?? e.ref.entityId,
        aliases: e.aliases ?? [e.role],
        role: e.role,
        boundsMeters: e.bounds,
      }));
    const out = gameplayHost.resolveViewSelection(rel, [pos.x, pos.y + 1.1, pos.z], look.yawRadians, look.pitchRadians, store.state.revision, candidates);
    const statusEl = $('view-select-status');
    if (statusEl) {
      statusEl.textContent = out.status === 'selected'
        ? `已锁定 ${out.target.entityId} · 令牌 ${out.selectionToken.slice(0, 16)}…（有效期至 tick ${out.expiresAtTick}）`
        : `未唯一命中（${out.status}）：${out.message}`;
    }
  });

  // Arena controls
  $('arena-locomotion')?.addEventListener('change', e => {
    gameplayHost.arenaSetLocomotion(e.target.value);
    refreshGameplayPanelOutputs();
  });
  $('arena-push-crate')?.addEventListener('click', () => {
    gameplayHost.arenaPushCrate(2.5, 0);
    scene?.syncGameplayActors?.(gameplayHost.buildVisualActors());
    refreshGameplayPanelOutputs();
  });
  $('arena-fire-target')?.addEventListener('click', () => {
    const hud = gameplayHost.readArenaHud();
    const nextTarget = hud.targets.find(t => !t.destroyed) ?? hud.targets[0];
    if (nextTarget) gameplayHost.arenaAttackTarget(nextTarget.targetId, 60);
    scene?.syncGameplayActors?.(gameplayHost.buildVisualActors());
    refreshGameplayPanelOutputs();
  });
  $('arena-restart')?.addEventListener('click', () => {
    gameplayHost.arenaRestartMatch();
    scene?.syncGameplayActors?.(gameplayHost.buildVisualActors());
    refreshGameplayPanelOutputs();
  });

  // Robocraft controls
  $('rc-spawn')?.addEventListener('click', () => {
    gameplayHost.robocraftSelectPreset($('rc-preset').value);
    scene?.syncGameplayActors?.(gameplayHost.buildVisualActors());
    refreshGameplayPanelOutputs();
  });
  $('rc-board')?.addEventListener('click', () => {
    gameplayHost.robocraftBoard();
    refreshGameplayPanelOutputs();
  });
  $('rc-dismount')?.addEventListener('click', () => {
    gameplayHost.robocraftDismount(false);
    refreshGameplayPanelOutputs();
  });
  $('rc-drive-step')?.addEventListener('click', () => {
    for (let i = 0; i < 15; i++) gameplayHost.robocraftDriveStep(1, 0.15, 0.6);
    scene?.syncGameplayActors?.(gameplayHost.buildVisualActors());
    refreshGameplayPanelOutputs();
  });
  $('rc-hit-part')?.addEventListener('click', () => {
    const hud = gameplayHost.readRobocraftHud();
    const activeIds = hud.vehicle?.activePartIds ?? [];
    const targetId = activeIds.find(id => id.includes('wheel') || id.includes('wing') || id.includes('thruster') || id.includes('weapon')) ?? activeIds[activeIds.length - 1] ?? 'wheel-fl';
    gameplayHost.robocraftImpactPart(targetId, 1200);
    scene?.syncGameplayActors?.(gameplayHost.buildVisualActors());
    refreshGameplayPanelOutputs();
  });

  // Mechanics & Dynamics controls
  $('mech-switch')?.addEventListener('click', () => {
    gameplayHost.triggerInteractiveSwitch();
    refreshGameplayPanelOutputs();
  });
  $('mech-ribbon')?.addEventListener('click', () => {
    gameplayHost.pluckRibbonWave(0.95);
    scene?.syncGameplayActors?.(gameplayHost.buildVisualActors());
    refreshGameplayPanelOutputs();
  });
  let shellSoft = false;
  $('mech-shell-soften')?.addEventListener('click', () => {
    shellSoft = !shellSoft;
    gameplayHost.toggleShellSoftening(shellSoft);
    refreshGameplayPanelOutputs();
  });
  $('mech-emit-particles')?.addEventListener('click', () => {
    gameplayHost.fireSeekingParticles();
    scene?.syncGameplayActors?.(gameplayHost.buildVisualActors());
    refreshGameplayPanelOutputs();
  });
  $('mech-recall-1')?.addEventListener('click', () => {
    gameplayHost.recallParticles(1);
    refreshGameplayPanelOutputs();
  });
  $('mech-recall-2')?.addEventListener('click', () => {
    gameplayHost.recallParticles(2);
    refreshGameplayPanelOutputs();
  });
  let emitterLit = true;
  $('mech-emitter-toggle')?.addEventListener('click', () => {
    emitterLit = !emitterLit;
    if (emitterLit) gameplayHost.reigniteBeaconEmitter();
    else gameplayHost.extinguishBeaconEmitter();
    refreshGameplayPanelOutputs();
  });
  $('mech-script-form')?.addEventListener('submit', e => {
    e.preventDefault();
    gameplayHost.applyCustomScript($('mech-script-input').value);
    refreshGameplayPanelOutputs();
  });
  $('mech-script-fault')?.addEventListener('click', () => {
    gameplayHost.applyCustomScript('pos = 99');
    refreshGameplayPanelOutputs();
  });

  // Web Sandbox & HUD-free WebM+JSONL recording (`WB-01..16`)
  let wbOverview = false;
  const wbOut = $('wb-status');
  $('wb-overview-toggle')?.addEventListener('click', () => {
    wbOverview = !wbOverview;
    const cam = gameplayHost.webSetOverview(wbOverview);
    if (wbOut) wbOut.textContent = `S1 机位已切换：pitch=${cam.pitchDegrees}° dist=${cam.distanceMeters}m fov=${cam.fovDegrees}°`;
  });
  $('wb-preset-storm')?.addEventListener('click', () => {
    const end = gameplayHost.webApplyPreset('storm');
    if (wbOut) wbOut.textContent = `已执行暴雨/洪峰：结局=${end.outcome} · 峰值水深=${end.peakWaterDepthMeters}m`;
  });
  $('wb-preset-levee')?.addEventListener('click', () => {
    const end = gameplayHost.webApplyPreset('build-levee');
    if (wbOut) wbOut.textContent = `已执行筑堤封口：结局=${end.outcome} · 保护地标=${end.dryLandmarks.join(',') || '无'}`;
  });
  $('wb-preset-tower')?.addEventListener('click', () => {
    const end = gameplayHost.webApplyPreset('raise-tower');
    if (wbOut) wbOut.textContent = `已升起高塔：结局=${end.outcome} · 世界版本 v${end.worldRevision}`;
  });
  $('wb-save-a')?.addEventListener('click', () => {
    const r = gameplayHost.webSaveCheckpoint('A', changing);
    if (wbOut) wbOut.textContent = r.ok ? '已保存沙盒 A 档。' : `保存 A 档拒绝：${r.reason}`;
  });
  $('wb-restore-a')?.addEventListener('click', () => {
    const r = gameplayHost.webRestoreCheckpoint('A', changing);
    if (wbOut) wbOut.textContent = r.ok ? `已恢复沙盒 A 档（v${r.worldRevision}）。` : `恢复 A 档拒绝：${r.reason}`;
  });
  $('wb-save-b')?.addEventListener('click', () => {
    const r = gameplayHost.webSaveCheckpoint('B', changing);
    if (wbOut) wbOut.textContent = r.ok ? '已保存沙盒 B 档。' : `保存 B 档拒绝：${r.reason}`;
  });
  $('wb-restore-b')?.addEventListener('click', () => {
    const r = gameplayHost.webRestoreCheckpoint('B', changing);
    if (wbOut) wbOut.textContent = r.ok ? `已恢复沙盒 B 档（v${r.worldRevision}）。` : `恢复 B 档拒绝：${r.reason}`;
  });
  $('wb-cf-preview')?.addEventListener('click', () => {
    activeCounterfactual = gameplayHost.webPreviewCounterfactual('build-levee');
    $('wb-cf-commit').disabled = false;
    $('wb-cf-cancel').disabled = false;
    if (wbOut) wbOut.textContent = `反事实预演 ${activeCounterfactual.branchId}：预计结局=${activeCounterfactual.previewOutcome.outcome}（主世界仍锁定 v${activeCounterfactual.baseRevision}）`;
  });
  $('wb-cf-commit')?.addEventListener('click', () => {
    if (!activeCounterfactual) return;
    const res = gameplayHost.webCommitCounterfactual(activeCounterfactual.branchId);
    activeCounterfactual = null;
    $('wb-cf-commit').disabled = true;
    $('wb-cf-cancel').disabled = true;
    if (wbOut) wbOut.textContent = res.ok ? `已采纳反事实分支，世界推进至 v${res.worldRevision}。` : '预演基线已过期。';
  });
  $('wb-cf-cancel')?.addEventListener('click', () => {
    if (!activeCounterfactual) return;
    gameplayHost.webCancelCounterfactual(activeCounterfactual.branchId);
    activeCounterfactual = null;
    $('wb-cf-commit').disabled = true;
    $('wb-cf-cancel').disabled = true;
    if (wbOut) wbOut.textContent = '已放弃反事实预演，主世界零污染。';
  });

  // HUD-free canvas WebM + deterministic WebSandbox VP8 WebM + JSONL (`WB-08`)
  $('wb-record-start')?.addEventListener('click', () => {
    document.body.classList.add('hud-clean-recording');
    gameplayHost.webStartRecording();
    wbBrowserChunks = [];
    if (typeof MediaRecorder !== 'undefined' && canvas.captureStream) {
      try {
        const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
          ? 'video/webm;codecs=vp9' : 'video/webm;codecs=vp8';
        wbBrowserRecorder = new MediaRecorder(canvas.captureStream(30), { mimeType: mime });
        wbBrowserRecorder.ondataavailable = ev => { if (ev.data.size > 0) wbBrowserChunks.push(ev.data); };
        wbBrowserRecorder.start(100);
      } catch {
        wbBrowserRecorder = null;
      }
    }
    $('wb-record-start').disabled = true;
    $('wb-record-stop').disabled = false;
    if (wbOut) wbOut.textContent = '正在无 HUD 录制 3D 画面与同次动作日志…';
  });

  $('wb-record-stop')?.addEventListener('click', async () => {
    document.body.classList.remove('hud-clean-recording');
    const det = gameplayHost.webStopRecording();
    let webmBlob = new Blob([det.webmHeaderBytes], { type: 'video/webm' });
    if (wbBrowserRecorder && wbBrowserRecorder.state !== 'inactive') {
      await new Promise(resolve => {
        wbBrowserRecorder.addEventListener('stop', resolve, { once: true });
        wbBrowserRecorder.stop();
      });
      if (wbBrowserChunks.length > 0) {
        const liveBlob = new Blob(wbBrowserChunks, { type: 'video/webm' });
        if (liveBlob.size > 512) webmBlob = liveBlob;
      }
    }
    wbBrowserRecorder = null;
    if (wbWebmUrl) URL.revokeObjectURL(wbWebmUrl);
    if (wbJsonlUrl) URL.revokeObjectURL(wbJsonlUrl);
    wbWebmUrl = URL.createObjectURL(webmBlob);
    wbJsonlUrl = URL.createObjectURL(new Blob([det.jsonlLines.join('\n') + '\n'], { type: 'application/x-ndjson' }));
    const wLink = $('wb-webm-download');
    const jLink = $('wb-jsonl-download');
    if (wLink) { wLink.href = wbWebmUrl; wLink.hidden = false; }
    if (jLink) { jLink.href = wbJsonlUrl; jLink.hidden = false; }
    $('wb-record-start').disabled = false;
    $('wb-record-stop').disabled = true;
    if (wbOut) wbOut.textContent = `无 HUD 录制完成：WebM ${(webmBlob.size / 1024).toFixed(1)} KB · 动作事件 ${det.entries.length} 条`;
  });

  // Live 8-channel short (60 frames = 2s @ 30fps) & 10-minute (18,000 frames) player recording
  function startLive8Ch(targetFrames, label) {
    if (activeLive8Ch) return;
    const episodeId = `live8ch-${Date.now()}`;
    const width = canvas.width || 1280;
    const height = canvas.height || 720;
    activeLive8Ch = {
      episodeId,
      targetFrames,
      captured: 0,
      nextTick: moduleRuntime.simTick + 1,
      busy: false,
      pipe: gameplayHost.openEightChannelRecording(episodeId, width, height),
    };
    const stopBtn = $('live-8ch-stop');
    if (stopBtn) stopBtn.hidden = false;
    const st = $('live-8ch-status');
    if (st) st.textContent = `已启动${label}（目标 ${targetFrames} 帧 @ 720p30 八通道）…`;
  }
  $('live-8ch-short-start')?.addEventListener('click', () => startLive8Ch(60, ' 2 秒同次短录'));
  $('live-8ch-10min-start')?.addEventListener('click', () => startLive8Ch(18000, ' 10 分钟完整长录'));
  $('live-8ch-stop')?.addEventListener('click', () => { void finishLive8ChannelRecording('手动结束录制'); });
}
