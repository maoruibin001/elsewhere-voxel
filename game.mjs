import { createDynamicPropsPersistenceCoordinator } from './runtime/dynamic-props-session.js';
import { evaluateReadinessGuard, evaluateUiReadiness, readPublishedWorldScope } from './runtime/scene-readiness.js';
import { createTabSessionQueue } from './runtime/tab-session-queue.js';
import { createPrairieScene, preloadPrairieResources } from './scene.mjs';
import { startVoiceCapture } from './voice.mjs';
import { initialWorldState, planWorldCommand, validateWorldState } from './world-state.mjs';
import { openWorldStore } from './world-store.mjs';

const $ = id => document.getElementById(id);
let canvas = $('world');
const commandForm = $('command-form');
const field = $('command');
const send = $('send');
const commandRoute = $('command-route');
const localRouteOption = commandRoute.querySelector('option[value="local"]');
const imageControls = document.querySelector('[data-chat-images]');
const modelStatus = $('model-status');
const modelCancel = $('model-cancel');
const modelRetry = $('model-retry');
const modelSwitchLocal = $('model-switch-local');
const modelQuickSwitchLocal = $('model-quick-switch-local');
const viewAircraft = $('view-aircraft');
const tabSessionsDetails = $('tab-sessions');
const tabSessionsSummary = $('tab-sessions-summary');
const tabSessionsList = $('tab-sessions-list');
const tabDisconnectOthers = $('tab-disconnect-others');
const tabDisconnectSelf = $('tab-disconnect-self');
const tabDisconnectAll = $('tab-disconnect-all');
const tabReconnect = $('tab-reconnect');
const tabTakeoverInline = $('tab-takeover-inline');
const tabReconnectInline = $('tab-reconnect-inline');
const modelSettings = $('model-settings');
const modelQuickSettings = $('model-quick-settings');
const modelConnection = $('model-connection');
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
const worldClear = $('world-clear');
const worldClearDialog = $('world-clear-dialog');
const worldClearSummary = $('world-clear-summary');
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
const coarseDisplayTicks = 6;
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
let voice;
let changing = false;
let worldPausedForEdit = false;
let audioChanging = false;
let lastReceipt = null;
let latestFrame = null;
let switchingLevel = false;
let modelStatusVersion = 0;
let composerPending = false;
let timedOutSubmission;
let composingCommand = false;
let activeReplyBubble;
let selectableModels = new Map();
let selectedModel;
let modelSelectionNeeded = false;
let loadingModels = false;
let activePlanning;
let activePlanningRequestId;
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
let activeGameplayLevelId = 'prairie';
let translateFireWeatherProposal;
const modelAuditLog = [];
const recentDialogueHistory = [];
const CHAT_HISTORY_LIMIT = 120;
let chatHistoryEntries = [];
let suppressingChatSave = false;

function chatHistoryStorageKey(slot = worldSlot) {
  return `elsewhere:chat-history:v1:${slot || 'prairie'}`;
}

function saveChatHistory(slot = worldSlot) {
  if (suppressingChatSave) return;
  try {
    localStorage.setItem(chatHistoryStorageKey(slot), JSON.stringify(chatHistoryEntries.slice(-CHAT_HISTORY_LIMIT)));
  } catch {}
}

function appendChatHistoryEntry(entry) {
  if (suppressingChatSave || !entry || !entry.text) return;
  chatHistoryEntries.push(entry);
  if (chatHistoryEntries.length > CHAT_HISTORY_LIMIT) {
    chatHistoryEntries.splice(0, chatHistoryEntries.length - CHAT_HISTORY_LIMIT);
  }
  saveChatHistory(worldSlot);
}

function clearChatHistory(slot = worldSlot) {
  chatHistoryEntries = [];
  recentDialogueHistory.length = 0;
  try { localStorage.removeItem(chatHistoryStorageKey(slot)); } catch {}
}

function renderSavedChatEntry(entry) {
  const container = $('messages');
  if (!container || !entry || typeof entry.text !== 'string') return;
  if (entry.trace && Array.isArray(entry.trace.steps)) {
    const wrap = document.createElement('div');
    wrap.className = 'mimi-turn';
    const details = document.createElement('details');
    details.className = 'mimi-trace';
    details.dataset.state = entry.trace.state || 'done';
    const summary = document.createElement('summary');
    summary.className = 'mimi-trace-summary';
    const dot = document.createElement('span');
    dot.className = 'mimi-trace-dot';
    dot.setAttribute('aria-hidden', 'true');
    const titleEl = document.createElement('span');
    titleEl.className = 'mimi-trace-title';
    titleEl.textContent = entry.trace.title || '处理过程（已完成）';
    const metaEl = document.createElement('span');
    metaEl.className = 'mimi-trace-meta';
    metaEl.textContent = entry.trace.meta || '';
    const chevron = document.createElement('span');
    chevron.className = 'mimi-trace-chevron';
    chevron.textContent = '▸';
    summary.append(dot, titleEl, metaEl, chevron);
    const stepsList = document.createElement('ol');
    stepsList.className = 'mimi-trace-steps';
    for (const st of entry.trace.steps.slice(0, 60)) {
      const li = document.createElement('li');
      const timeSpan = document.createElement('span');
      timeSpan.className = 'mimi-trace-time';
      timeSpan.textContent = String(st.time ?? '');
      const textSpan = document.createElement('span');
      textSpan.className = 'mimi-trace-text';
      textSpan.textContent = String(st.text ?? '');
      li.append(timeSpan, textSpan);
      stepsList.append(li);
    }
    details.append(summary, stepsList);
    const replyRow = document.createElement('p');
    replyRow.className = 'mimi-turn-reply';
    replyRow.dataset.kind = entry.kind || 'mimi';
    if (entry.replyState) replyRow.dataset.replyState = entry.replyState;
    replyRow.textContent = entry.text;
    wrap.append(details, replyRow);
    container.append(wrap);
    return;
  }
  const row = document.createElement('p');
  row.dataset.kind = entry.kind || 'mimi';
  if (entry.replyState) row.dataset.replyState = entry.replyState;
  row.textContent = entry.text;
  container.append(row);
}

function restoreChatHistory(slot = worldSlot) {
  recentDialogueHistory.length = 0;
  chatHistoryEntries = [];
  let loaded = [];
  try {
    const raw = localStorage.getItem(chatHistoryStorageKey(slot));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        loaded = parsed.filter(item =>
          item && typeof item === 'object' &&
          (item.kind === 'player' || item.kind === 'mimi' || item.kind === 'error') &&
          typeof item.text === 'string' && item.text.trim().length > 0,
        ).slice(-CHAT_HISTORY_LIMIT);
      }
    }
  } catch {}
  if (loaded.length === 0) return false;
  chatHistoryEntries = loaded;
  const container = $('messages');
  if (container) {
    suppressingChatSave = true;
    try {
      container.replaceChildren();
      for (const entry of loaded) {
        renderSavedChatEntry(entry);
        if (entry.kind === 'player') recordDialogueTurn('player', entry.text);
        else if (entry.kind === 'mimi' && entry.replyState !== 'error' && entry.replyState !== 'cancelled') {
          recordDialogueTurn('assistant', entry.text);
        }
      }
      container.scrollTop = container.scrollHeight;
    } finally {
      suppressingChatSave = false;
    }
  }
  companionHost?.publish();
  return true;
}

function recordDialogueTurn(role, text) {
  if (typeof text !== 'string') return;
  const clean = text.trim().replace(/\s+/g, ' ').slice(0, 220);
  if (!clean) return;
  recentDialogueHistory.push({ role, text: clean });
  if (recentDialogueHistory.length > 10) recentDialogueHistory.splice(0, recentDialogueHistory.length - 10);
}
let modelAuditBlobUrl;
let activeCounterfactual = null;
let wbBrowserRecorder = null;
let wbBrowserChunks = [];
let wbWebmUrl;
let wbJsonlUrl;
let activeLive8Ch = null;
const LIVE_8CH_DEPRECATION_NOTICE = '已停用：伪常量原型（非真 8 通道交付，请使用离线 tools/batch/replay-world-to-webdataset.ts）';
const ALL_STRUCTURE_MATERIALS = new Set([
  'stone', 'limestone', 'brick', 'wood', 'metal', 'plaster', 'water',
  'clay', 'bronze', 'brass', 'sandstone', 'terracotta', 'slate', 'steel',
  'granite', 'marble', 'copper', 'iron', 'oak', 'pine', 'glass',
  'blue-stone', 'blue-glass',
  'grass', 'soil', 'concrete', 'armor', 'emissive', 'fabric',
]);
let autonomousMotionService;
let preloadedPrairie = canvas ? preloadPrairieResources(canvas) : undefined;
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
let constructionTurns;
let createConstructionTurnControllerFn;
let buildTentativeWireframePlanFn;
let shouldShowTentativeWireframeFn;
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

function message(kind, text, options) {
  const row = document.createElement('p');
  row.dataset.kind = kind;
  row.textContent = text;
  $('messages').append(row);
  $('messages').scrollTop = $('messages').scrollHeight;
  if (options?.persist !== false) {
    appendChatHistoryEntry({ kind, text: String(text ?? '') });
  }
  companionHost?.publish();
  return row;
}

const MAX_STANDARD_COMMAND_LENGTH = 140;
const MAX_SURFACE_COMMAND_LENGTH = 480;
const pendingReplyStages = new Set(['accepted', 'connected', 'reasoning', 'output', 'checking', 'preview', 'building', 'saving', 'placing', 'cancelling']);
let cachedPlannerService;

function composerLengthLimit(input, useModel, hasReferences) {
  if (useModel && !hasReferences && cachedPlannerService?.surfaceAuthorization?.(input)) {
    return MAX_SURFACE_COMMAND_LENGTH;
  }
  return MAX_STANDARD_COMMAND_LENGTH;
}

function createTurnMessage(initialStepText, turnId) {
  const wrap = document.createElement('div');
  wrap.className = 'mimi-turn';
  wrap.dataset.turnId = turnId;

  const details = document.createElement('details');
  details.className = 'mimi-trace';
  details.dataset.state = 'pending';

  const summary = document.createElement('summary');
  summary.className = 'mimi-trace-summary';
  const dot = document.createElement('span');
  dot.className = 'mimi-trace-dot';
  dot.setAttribute('aria-hidden', 'true');
  const titleEl = document.createElement('span');
  titleEl.className = 'mimi-trace-title';
  titleEl.textContent = initialStepText;
  const metaEl = document.createElement('span');
  metaEl.className = 'mimi-trace-meta';
  metaEl.textContent = '0.0s · 1 步';
  const chevron = document.createElement('span');
  chevron.className = 'mimi-trace-chevron';
  chevron.textContent = '▸';
  summary.append(dot, titleEl, metaEl, chevron);

  const stepsList = document.createElement('ol');
  stepsList.className = 'mimi-trace-steps';
  details.append(summary, stepsList);

  const replyRow = document.createElement('p');
  replyRow.className = 'mimi-turn-reply';
  replyRow.dataset.kind = 'mimi';
  replyRow.dataset.replyState = 'pending';
  replyRow.dataset.turnId = turnId;
  replyRow.hidden = true;

  wrap.append(details, replyRow);
  $('messages').append(wrap);
  $('messages').scrollTop = $('messages').scrollHeight;

  const startedAt = performance.now();
  let stepCount = 0;
  let lastStepText = '';
  let settled = false;

  const formatElapsed = () => ((performance.now() - startedAt) / 1000).toFixed(1) + 's';
  const updateMeta = () => {
    metaEl.textContent = `${formatElapsed()} · ${stepCount} 步`;
  };
  const timer = setInterval(() => {
    if (settled) { clearInterval(timer); return; }
    updateMeta();
  }, 250);

  const traceSteps = [];
  const addStep = (summaryText, detailText = summaryText) => {
    const cleanSummary = String(summaryText || '').trim();
    const cleanDetail = String(detailText || cleanSummary).trim();
    if (!cleanDetail) return;
    if (!settled && cleanSummary) titleEl.textContent = cleanSummary;
    if (cleanDetail !== lastStepText) {
      lastStepText = cleanDetail;
      stepCount++;
      const timeText = formatElapsed();
      traceSteps.push({ time: timeText, text: cleanDetail });
      const li = document.createElement('li');
      const timeSpan = document.createElement('span');
      timeSpan.className = 'mimi-trace-time';
      timeSpan.textContent = timeText;
      const textSpan = document.createElement('span');
      textSpan.className = 'mimi-trace-text';
      textSpan.textContent = cleanDetail;
      li.append(timeSpan, textSpan);
      stepsList.append(li);
      stepsList.scrollTop = stepsList.scrollHeight;
    }
    updateMeta();
    $('messages').scrollTop = $('messages').scrollHeight;
  };

  let traceSnapshot = null;
  const finish = (state, summaryTitle) => {
    if (settled) return;
    settled = true;
    clearInterval(timer);
    details.dataset.state = state;
    const elapsed = formatElapsed();
    const label = summaryTitle || (state === 'done' ? '处理完成' : state === 'cancelled' ? '已取消处理' : '处理未完成');
    titleEl.textContent = label;
    const metaText = `${elapsed} · ${stepCount} 步`;
    metaEl.textContent = metaText;
    traceSnapshot = { state, title: label, meta: metaText, steps: traceSteps.slice(-60) };
  };

  addStep(initialStepText, initialStepText);
  replyRow._trace = { addStep, finish, snapshot: () => traceSnapshot };
  companionHost?.publish();
  return replyRow;
}

function updateMessageRow(row, kind, text, replyState) {
  if (!row) return message(kind, text);
  if (row._trace && replyState === 'pending') {
    row.dataset.kind = kind;
    row.dataset.replyState = 'pending';
    row._trace.addStep(text, text);
    return row;
  }
  if (row._trace) {
    const traceState = replyState === 'cancelled' ? 'cancelled' : (kind === 'error' || replyState === 'error' ? 'error' : 'done');
    row._trace.addStep(text, `结果：${text}`);
    row._trace.finish(traceState, traceState === 'done' ? '处理过程（已完成）' : traceState === 'cancelled' ? '处理过程（已取消）' : '处理过程（未完成）');
    row.hidden = false;
  }
  row.dataset.kind = kind;
  if (replyState !== undefined) row.dataset.replyState = replyState;
  else delete row.dataset.replyState;
  row.textContent = text;
  if (replyState !== 'pending' && !row._persistedToHistory) {
    row._persistedToHistory = true;
    appendChatHistoryEntry({
      kind,
      text: String(text ?? ''),
      ...(replyState !== undefined ? { replyState } : {}),
      ...(row._trace?.snapshot?.() ? { trace: row._trace.snapshot() } : {}),
    });
  }
  $('messages').scrollTop = $('messages').scrollHeight;
  companionHost?.publish();
  return row;
}

function resizeCommandField() {
  if (!field) return;
  if (!field.value) {
    field.style.height = '';
    field.style.overflowY = '';
    return;
  }
  field.style.height = 'auto';
  const maxHeight = 120;
  const nextHeight = Math.min(maxHeight, Math.max(36, field.scrollHeight));
  field.style.height = nextHeight + 'px';
  field.style.overflowY = field.scrollHeight > maxHeight ? 'auto' : 'hidden';
}

function clearComposerEditor() {
  field.value = '';
  resizeCommandField();
}

function clearComposerAttachments() {
  if (!imageControls || !referenceImages?.read().length) return;
  const clearButton = Array.from(imageControls.querySelectorAll('button'))
    .find(button => button.textContent === '清空参考图');
  if (clearButton && !clearButton.disabled) {
    const wasInert = imageControls.inert;
    imageControls.inert = false;
    clearButton.click();
    imageControls.inert = wasInert;
  }
}

function showComposerStatus(stage, text) {
  if (modelStatus.dataset.stage !== stage) modelStatus.dataset.stage = stage;
  if (modelStatus.textContent !== text) modelStatus.textContent = text;
  modelStatus.hidden = !text;
  if (activeReplyBubble && activeReplyBubble.dataset.replyState === 'pending' && pendingReplyStages.has(stage) && text) {
    updateMessageRow(activeReplyBubble, 'mimi', text, 'pending');
  }
}


function finalizeTurnReceipt(reqId, input, useModel, planning, startedMs, receipt) {
  const latencyMs = Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100);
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
  const entry = {
    timestampIso: new Date().toISOString(),
    requestId: reqId || 'local-turn',
    input,
    route: useModel ? 'codex' : 'local',
    provider: planning?.route?.provider ?? (useModel ? 'codex' : 'local-router'),
    model: planning?.route?.model ?? (useModel ? (selectedModel?.model ?? 'unconfigured') : 'deterministic-fast-path'),
    ...(planning?.route?.serviceTier && { serviceTier: planning.route.serviceTier }),
    ...(planning?.route?.requestedReasoningEffort && { requestedReasoningEffort: planning.route.requestedReasoningEffort }),
    status: receipt.status,
    message: receipt.message,
    entityId: receipt.entityId ?? null,
    worldRevision: receipt.worldRevision ?? store?.state.revision ?? 0,
    latencyMs,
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

let worldLockState = 'idle';
let startupErrorMessage = null;
const startupLockAbort = new AbortController();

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
    lockState: worldLockState,
    startupError: startupErrorMessage,
  };
}

function companionScope() {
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
  if (!companionService || !companionScope()) return;
  companionLink.hidden = false;
  void companionService.startHost({
    snapshot() {
      const scope = companionScope();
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
      const current = companionScope();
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
  const waterMode = observation.physicsInteraction?.waterInteraction?.mode;
  if (waterMode === 'swimming') $('location').textContent = '在水中游泳';
  else if (waterMode === 'wading') $('location').textContent = '在水中涉水';
  if (observation.viewMode === 'overview') $('location').textContent = '全景视图';
  if (observation.viewMode === 'aircraft') $('location').textContent = '观察飞机';
  if (viewAircraft) {
    viewAircraft.hidden = !observation.physicsInteraction?.flyingAircraft?.length;
    const aircraftViewLabel = observation.aircraftViewId ? '退出观察' : '看飞机';
    if (viewAircraft.textContent !== aircraftViewLabel) viewAircraft.textContent = aircraftViewLabel;
  }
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

function controls() {
  const ui = evaluateUiReadiness(readSceneReadiness());
  field.disabled = !ui.sceneReady;
  send.disabled = ui.sendDisabled;
  if (!ui.sceneReady) {
    if (worldLockState === 'queued') {
      showComposerStatus('occupied', ui.startupStatusMessage);
      $('save-status').textContent = '排队等待接管存档…';
      $('location').textContent = '排队等待接管存档（关闭原标签页后将自动进入）…';
    } else if (worldLockState === 'failed' || startupErrorMessage) {
      showComposerStatus('rejected', ui.startupStatusMessage);
    } else if (!modelStatus.dataset.stage || modelStatus.dataset.stage === 'idle' || modelStatus.dataset.stage === 'loading' || modelStatus.dataset.stage === 'occupied') {
      showComposerStatus('loading', ui.startupStatusMessage);
    }
  } else if (modelStatus.dataset.stage === 'loading' || modelStatus.dataset.stage === 'occupied') {
    showComposerStatus('idle', '');
  }
  send.dataset.pending = String(composerPending);
  send.textContent = composerPending ? '已发送' : '发送';
  if (modelRetry) {
    modelRetry.hidden = !timedOutSubmission || composerPending;
    modelRetry.disabled = send.disabled;
  }
  modelChoice.disabled = changing || loadingModels || !selectableModels.size;
  modelRefresh.disabled = changing || loadingModels;
  modelSpeed.disabled = changing || loadingModels || !selectedModel?.supportsFast;
  modelEffort.disabled = changing || loadingModels || !selectedModel?.supportedReasoningEfforts?.length;
  if (imageControls) imageControls.inert = changing;
  structureObjects.inert = ui.worldActionsDisabled;
  if (worldClear) {
    worldClear.disabled = ui.worldActionsDisabled || Boolean(activeInputEpisode || activeCapture || capturePreparation || reviewCaptureBusy);
  }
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
  const currentScene = scene;
  const currentState = store.state;
  const scope = companionScope();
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
  if (cachedPlannerService) return cachedPlannerService;
  const { PlannerService } = await import('./src/contracts/services/planner.js');
  cachedPlannerService = moduleRuntime.read(PlannerService);
  return cachedPlannerService;
}

async function refreshModelChoices() {
  if (!moduleRuntime || loadingModels || changing) return;
  loadingModels = true;
  controls();
  modelListStatus.textContent = '正在核对可用模型。';
  if (modelConnection) modelConnection.textContent = '正在读取可用模型…';
  try {
    const service = await planningService();
    const result = await service.models?.();
    if (!running) return;
    if (!result?.ok) {
      const msg = result?.message ?? '当前规划服务不提供模型列表。';
      modelChoice.replaceChildren(new Option('未配置模型', ''));
      modelChoice.value = '';
      modelListStatus.textContent = msg;
      if (modelConnection) modelConnection.textContent = msg;
      return;
    }
    selectableModels = new Map(result.models.map(item => [item.model, item]));
    const firstCatalog = !selectedModel && !modelSelectionNeeded;
    const next = modelSelectionNeeded ? undefined : selectableModels.get(selectedModel?.model ?? result.defaultModel);
    selectedModel = next;
    modelSelectionNeeded = !next;
    updateModelEffort(firstCatalog ? result.defaultReasoningEffort : modelEffort.value);
    if (firstCatalog) modelSpeed.checked = result.defaultServiceTier === 'priority' && Boolean(next?.supportsFast);
    else if (!next?.supportsFast) modelSpeed.checked = false;
    modelChoice.replaceChildren(new Option('选择可用模型', ''), ...result.models.map(item => new Option(item.label, item.model)));
    modelChoice.value = next?.model ?? '';
    const statusText = next ? '已选择 ' + next.label + '。' : '先前模型不可用，请明确选择一个可用模型。';
    modelListStatus.textContent = statusText;
    if (modelConnection) modelConnection.textContent = statusText;
  } catch {
    if (running) {
      modelChoice.replaceChildren(new Option('读取失败', ''));
      modelChoice.value = '';
      modelListStatus.textContent = '暂时无法读取模型列表。';
      if (modelConnection) modelConnection.textContent = '暂时无法读取模型列表。';
    }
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
modelQuickSettings?.addEventListener('toggle', () => { if (modelQuickSettings.open && !selectableModels.size) void refreshModelChoices(); });
modelQuickSettings?.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || !modelQuickSettings.open) return;
  event.preventDefault();
  modelQuickSettings.open = false;
  modelQuickSettings.querySelector('summary')?.focus();
});
document.addEventListener('pointerdown', event => {
  if (modelQuickSettings?.open && !modelQuickSettings.contains(event.target)) modelQuickSettings.open = false;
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

async function openPrairieScene(renderCanvas = canvas, state = store?.state, motionOptions) {
  const structureHost = createPrairieStructureHost
    ? await createPrairieStructureHost(moduleRuntime, { live: () => renderCanvas === canvas && lastFrameTime !== undefined && !document.hidden })
    : undefined;
  const preload = renderCanvas === canvas ? preloadedPrairie : undefined;
  if (preload) preloadedPrairie = undefined;
  let opened;
  try {
    opened = await createPrairieScene(renderCanvas, createCaptureSource, fullCaptureHost, structureHost, previewRenderer,
      state?.levelBase, environmentRenderer, surfaceRenderer, preload, autonomousMotionService, motionOptions);
    if (state?.environmentState) opened.syncEnvironment(state.environmentState.current);
    if (waterHost) opened.setWaterSurfaceSampler?.(waterHost.readSurfaceMeters);
    if (renderCanvas === canvas) playerCamera = bindPrairiePlayerCamera?.(moduleRuntime, opened);
    return opened;
  } catch (error) {
    if (opened) opened.close();
    else structureHost?.close();
    throw error;
  }
}

function autonomousMotionStorageKey(slot = worldSlot) {
  return 'elsewhere.autonomous-motion.v1:' + String(slot);
}

function activeAutonomousDescriptors(state) {
  return (state?.structureState?.structures ?? [])
    .filter(entry => entry.motionIntent && entry.motionIntent.kind !== 'static')
    .map(entry => `${entry.id}:${entry.motionIntent.kind}`)
    .sort();
}

function snapshotMatchesSlotState(snapshot, state) {
  if (!snapshot || !Array.isArray(snapshot.actors)) return false;
  const expected = activeAutonomousDescriptors(state);
  if (snapshot.actors.length !== expected.length) return false;
  const actual = snapshot.actors.map(actor => `${actor?.structureId}:${actor?.kind}`).sort();
  return expected.every((desc, idx) => actual[idx] === desc);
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

async function restoreActiveDynamicProps(exactArchive) {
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
  const saved = await currentStore.loadSettledDynamicProps();
  if (!running || scene !== currentScene || store !== currentStore ||
      worldSlot !== currentSlot || activeWriterEpoch !== currentEpoch) return;
  if (saved?.status === 'settled' && saved.worldRevision === currentStore.state.revision) {
    currentScene.restoreDynamicProps(saved.archive);
  }
}

async function releaseLevelResources(oldScene, oldStore) {
  try { oldScene?.close(); }
  catch (error) { console.error('释放关卡场景失败', error); }
  try { await oldStore?.close(); }
  catch (error) { console.error('释放关卡存档失败', error); }
}

async function restoreActiveWater() {
  if (!waterHost) return;
  const currentScene = scene;
  const currentStore = store;
  const needsWaterArchive = Boolean(currentStore.state.waterState || currentStore.state.revision > 0);
  const saved = needsWaterArchive ? await currentStore.loadSettledWater?.() : undefined;
  if (!running || scene !== currentScene || store !== currentStore) return;
  lastWaterRefresh = undefined;
  waterPreparing = false;
  waterRedraw = false;
  waterHost.restore(currentScene, currentStore.state, saved);
}

async function restoreActiveFireWeather(exactArchive) {
  if (!fireWeatherHost) return;
  const currentScene = scene;
  const currentStore = store;
  const needsArchive = Boolean(currentStore.state.fireWeatherState);
  const saved = needsArchive && !exactArchive ? await currentStore.loadSettledFireWeather?.() : undefined;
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

async function saveActiveFireWeather(currentStore = store) {
  if (!currentStore?.state.fireWeatherState || !currentStore.saveSettledFireWeather) return;
  const archive = fireWeatherHost?.snapshot();
  if (!archive) throw new Error('请先等火场应用当前世界变更。');
  const saved = await currentStore.saveSettledFireWeather(archive);
  if (!saved.ok) throw new Error(saved.message);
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
  const oldScene = scene, oldStore = store;
  let prepared, nextScene;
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
    nextScene = await openPrairieScene(nextCanvas, prepared.state, { activateMotionHost: false });
    nextScene.setPending(true);
    await nextScene.apply(initialWorldState(), prepared.state);
    restorePrairiePlayerSpawn(moduleRuntime, nextScene, prepared.state);
    syncSurfaces(nextScene, prepared.state, { worldId: prepared.candidate.target.storageSlot,
      sessionEpoch: prepared.head.writerEpoch, worldRevision: prepared.state.revision });
    const preparedFrame = await nextScene.renderCommitted();
    const receipt = await levelHost.session.queue(prepared.candidate, prepared.head, () => {
      if (!running || !canvas.isConnected) return false;
      bindCanvasInput(nextCanvas);
      playerCamera.resetForScene();
      bindPrairiePlayerCamera(moduleRuntime, nextScene);
      teleportHost?.close();
      persistAutonomousMotionCache(worldSlot, oldStore?.state.revision);
      canvas.replaceWith(nextCanvas);
      canvas = nextCanvas;
      scene = nextScene;
      store = prepared.store;
      worldSlot = prepared.candidate.target.storageSlot;
      restoreAutonomousMotionCache(prepared.state, worldSlot);
      nextScene.activateAutonomousMotion?.();
      activeWriterEpoch = prepared.head.writerEpoch;
      if (!restoreChatHistory(worldSlot)) {
        switchLevelConversation(worldSlot, prepared.state.houses.length
          ? '已打开这个存档。你可以继续修改原来的小屋。'
          : '你可以说“造一间小屋”，再沿小路走进去。');
      }
      resizeCommandField();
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
    document.title = 'Elsewhere · ' + receipt.active.level.title;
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
  if (!activePlanning || activePlanning.signal.aborted) return;
  modelCancel.disabled = true;
  showComposerStatus('cancelling', '正在取消规划');
  if (constructionTurns?.active && constructionTurns.active.requestId === activePlanningRequestId) {
    constructionTurns.requestCancel('玩家取消规划。', activePlanningRequestId);
  }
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

function confirmWorldClear(state, signal) {
  if (!worldClearDialog || signal?.aborted) return Promise.resolve(false);
  const houseCount = state?.houses?.length ?? 0;
  const structCount = state?.structureState?.structures?.length ?? 0;
  const parts = [];
  if (houseCount > 0) parts.push(`${houseCount} 间小屋`);
  if (structCount > 0) parts.push(`${structCount} 个结构/物体`);
  worldClearSummary.textContent = parts.length
    ? `确定清空当前场景中的 ${parts.join('、')}，以及所有水体、环境修改与对话记录吗？`
    : '当前场景没有建筑，确定清空对话记录并重置水体与环境状态吗？';
  worldClearDialog.returnValue = 'cancel';
  worldClearDialog.showModal();
  return new Promise(resolve => {
    const cancel = () => { if (worldClearDialog.open) worldClearDialog.close('cancel'); };
    signal?.addEventListener('abort', cancel, { once: true });
    worldClearDialog.addEventListener('close', () => {
      signal?.removeEventListener('abort', cancel);
      resolve(!signal?.aborted && worldClearDialog.returnValue === 'confirm');
    }, { once: true });
  });
}

async function performGlobalClear({ origin = 'ui', signal } = {}) {
  if (!running || !store || !scene || changing) return { ok: false, cancelled: false, message: '当前场景正忙，请稍后再试。' };
  const confirmed = await confirmWorldClear(store.state, signal);
  if (!confirmed || !running) return { ok: false, cancelled: true, message: '已取消全局清理。' };
  setChanging(true);
  try {
    const before = store.state;
    scene.setAircraftView?.(undefined);
    surfaceHost?.cancel();
    scene.cancelEnvironment?.();
    const nextRevision = before.revision + 1;
    const plan = {
      ok: true,
      nextState: {
        schemaVersion: 1,
        revision: nextRevision,
        houses: [],
        lastHouseId: null,
        undo: [],
        ...(before.levelBase ? { levelBase: before.levelBase } : {}),
      },
      receipt: { type: 'clear-world', revision: nextRevision, houseId: null },
    };
    const committed = await commitWorldPlan(before, plan, {
      requestId: crypto.randomUUID(),
      fingerprint: JSON.stringify({ type: 'clear-world', revision: before.revision }),
      origin,
    });
    if (!committed) return { ok: false, cancelled: false, message: '全局清理未能完成。' };
    clearChatHistory(worldSlot);
    const log = $('messages');
    if (log) log.replaceChildren();
    message('mimi', '已全局清理场景：所有建筑、物体、水体、环境修改与对话记录已清空，可以重新开始创造。', { persist: false });
    showComposerStatus('idle', '');
    if (document.activeElement !== field) canvas.focus();
    return { ok: true, cancelled: false, revision: committed.state.revision };
  } catch (error) {
    if (running) message('error', error.message || '全局清理失败。');
    return { ok: false, cancelled: false, message: error.message || '全局清理失败。' };
  } finally {
    if (running) setChanging(false);
  }
}

worldClear?.addEventListener('click', () => { void performGlobalClear({ origin: 'ui' }); });

function ensureConstructionTurns() {
  if (constructionTurns) return constructionTurns;
  if (!createConstructionTurnControllerFn) throw new Error('施工回合控制器尚未就绪。');
  constructionTurns = createConstructionTurnControllerFn({
    presenter: () => presenter,
    openVisualLease: (handle, anchorMeters) => scene?.constructionPreview?.open(handle, anchorMeters),
    getSimTick: () => moduleRuntime.simTick,
    getActiveEpisode: () => activeInputEpisode,
    noteEpisode: (recording, action) => noteEpisodeConstruction(recording, action),
    hasActiveEpisodeConstruction: recording => Boolean(recording?.construction),
    endNativeCapture: turn => endConstructionCapture(turn),
    previewTicks: coarseDisplayTicks,
    onUi(update) {
      constructionControls.hidden = !update.controlsVisible;
      constructionSkip.disabled = update.skipDisabled;
      constructionCancel.disabled = update.cancelDisabled;
      constructionCancel.hidden = Boolean(activePlanning);
      constructionStatus.textContent = update.statusText;
      if (update.segmentKind) constructionStatus.dataset.segmentKind = update.segmentKind;
      else if (!update.controlsVisible) delete constructionStatus.dataset.segmentKind;
      if (update.composerStage && update.composerText !== undefined) {
        showComposerStatus(update.composerStage, update.composerText);
      }
    },
  });
  return constructionTurns;
}

function closeConstruction(construction, outcome) {
  if (!constructionTurns) return false;
  return constructionTurns.terminate(construction, outcome).closed;
}

function constructionForCapture() {
  const current = constructionTurns?.active;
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
  const construction = constructionTurns?.active;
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
    construction.paint = scene.presentConstruction().then(frame => {
      if (constructionTurns?.active !== construction || construction.drawnPhase === phase) return;
      construction.drawnPhase = phase;
      if (phase === 'preview') {
        if (!frame.editorAssistance) throw new Error('施工范围未出现在绘制回执。');
        constructionTurns.markCoarseDrawn(construction, moduleRuntime.simTick);
        if (construction.segmentKind === 'tentative') {
          constructionStatus.textContent = '暂定施工范围已显示（等待模型轮廓）';
          showComposerStatus('preview', '暂定线框已显示，等待模型轮廓');
        } else {
          constructionStatus.textContent = '施工范围已显示。';
          showComposerStatus('preview', '施工范围已显示');
        }
      } else if (phase === 'building') {
        constructionStatus.textContent = '正在逐段施工。';
        showComposerStatus('building', '正在逐段施工');
      } else if (phase === 'completed') {
        constructionStatus.textContent = '正在保存结构。';
        showComposerStatus('saving', '正在保存结构');
      }
    }).catch(fail).finally(() => { construction.paint = undefined; });
  } catch (error) {
    fail(error);
  }
}

function skipConstruction() {
  constructionTurns?.requestSkip();
}

function cancelConstruction(reason) {
  const activeTurn = constructionTurns?.active;
  constructionTurns?.requestCancel(reason);
  if (activePlanning && activeTurn && activeTurn.requestId === activePlanningRequestId) {
    cancelModelPlanning();
  }
}

constructionSkip.addEventListener('click', skipConstruction);
constructionCancel.addEventListener('click', () => cancelConstruction('玩家取消建造。'));
modelCancel.addEventListener('click', cancelModelPlanning);
window.addEventListener('keydown', event => {
  if (event.code !== 'Escape' || !constructionTurns?.active) return;
  event.preventDefault();
  skipConstruction();
});
window.addEventListener('offline', () => {
  cancelModelPlanning();
  cancelConstruction('连接中断。');
});

function setChanging(value, { keepWorldRunning = false } = {}) {
  changing = value;
  const pauseWorld = value && !keepWorldRunning;
  worldPausedForEdit = pauseWorld;
  if (value) {
    stopCapture('世界编辑开始，当前试采样已停止。');
  }
  if (pauseWorld) {
    keys.clear();
  }
  playerInput?.setPaused(pauseWorld);
  scene?.setPending(pauseWorld);
  controls();
}

function captureTurnSpatialBasis(currentScene, currentState, currentEditContext) {
  const pos = currentScene.position();
  const yaw = currentScene.readLookAngles?.().yawRadians ?? 0;
  const forwardXZ = [-Math.sin(yaw), -Math.cos(yaw)];
  const rightXZ = [Math.cos(yaw), -Math.sin(yaw)];
  const existingStructures = [];
  const snapQuarter = v => Math.round(v * 4) / 4;
  const indoorRoom = currentScene.readIndoorRoom?.() ?? null;
  for (const st of (currentState?.structureState?.structures ?? []).slice(-20)) {
    if (!st.ops?.length) continue;
    if (indoorRoom?.kind === 'structure' && indoorRoom.id === st.id) continue;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const op of st.ops) {
      if (op.aabb.min[0] < minX) minX = op.aabb.min[0];
      if (op.aabb.min[1] < minY) minY = op.aabb.min[1];
      if (op.aabb.min[2] < minZ) minZ = op.aabb.min[2];
      if (op.aabb.max[0] > maxX) maxX = op.aabb.max[0];
      if (op.aabb.max[1] > maxY) maxY = op.aabb.max[1];
      if (op.aabb.max[2] > maxZ) maxZ = op.aabb.max[2];
    }
    const cx = (minX + maxX) * 0.125;
    const cz = (minZ + maxZ) * 0.125;
    const dx = cx - pos.x;
    const dz = cz - pos.z;
    const ref = currentEditContext?.refForStructureId?.(st.id);
    const mobility = st.mobility ?? 'static';
    const motion = st.motionIntent
      ? (st.motionIntent.kind === 'ground-gait'
          ? st.motionIntent.gaitStyle
          : st.motionIntent.kind === 'low-flight'
            ? st.motionIntent.pattern
            : 'static')
      : 'static';
    existingStructures.push({
      title: String(st.name || st.id).slice(0, 60),
      ...(ref ? { ref } : {}),
      mobility,
      motion,
      altitudeMeters: snapQuarter(minY * 0.25),
      forwardMeters: snapQuarter(dx * forwardXZ[0] + dz * forwardXZ[1]),
      rightMeters: snapQuarter(dx * rightXZ[0] + dz * rightXZ[1]),
      widthMeters: snapQuarter((maxX - minX) * 0.25),
      heightMeters: snapQuarter((maxY - minY) * 0.25),
      depthMeters: snapQuarter((maxZ - minZ) * 0.25),
    });
  }
  for (const h of (currentState?.houses ?? []).slice(-4)) {
    if (indoorRoom?.kind === 'house' && indoorRoom.id === h.id) continue;
    const dx = h.x - pos.x;
    const dz = h.z - pos.z;
    existingStructures.push({
      title: houseTitle(h),
      forwardMeters: snapQuarter(dx * forwardXZ[0] + dz * forwardXZ[1]),
      rightMeters: snapQuarter(dx * rightXZ[0] + dz * rightXZ[1]),
      widthMeters: 5,
      heightMeters: snapQuarter(h.floors * 2.25),
      depthMeters: 5.25,
    });
  }
  const remainingSlots = Math.max(0, 24 - existingStructures.length);
  for (const lm of (currentScene.readEnvironmentLandmarks?.() ?? []).slice(0, remainingSlots)) {
    const dx = lm.position[0] - pos.x;
    const dz = lm.position[2] - pos.z;
    existingStructures.push({
      title: lm.title,
      ref: lm.id,
      mobility: 'static',
      motion: 'static',
      altitudeMeters: 0,
      forwardMeters: snapQuarter(dx * forwardXZ[0] + dz * forwardXZ[1]),
      rightMeters: snapQuarter(dx * rightXZ[0] + dz * rightXZ[1]),
      widthMeters: lm.widthMeters,
      heightMeters: lm.heightMeters,
      depthMeters: lm.depthMeters,
    });
  }
  let indoorContext;
  if (indoorRoom?.indoorBoundsMeters) {
    const b = indoorRoom.indoorBoundsMeters;
    const rayToWall = (dx, dz) => {
      let t = Infinity;
      if (dx > 1e-4) t = Math.min(t, (b.max[0] - pos.x) / dx);
      else if (dx < -1e-4) t = Math.min(t, (b.min[0] - pos.x) / dx);
      if (dz > 1e-4) t = Math.min(t, (b.max[2] - pos.z) / dz);
      else if (dz < -1e-4) t = Math.min(t, (b.min[2] - pos.z) / dz);
      return Number.isFinite(t) ? Math.max(0, t) : 0;
    };
    const forwardMaxMeters = Math.max(0.25, snapQuarter(rayToWall(forwardXZ[0], forwardXZ[1])));
    const forwardMinMeters = -Math.max(0.25, snapQuarter(rayToWall(-forwardXZ[0], -forwardXZ[1])));
    const rightMaxMeters = Math.max(0.25, snapQuarter(rayToWall(rightXZ[0], rightXZ[1])));
    const rightMinMeters = -Math.max(0.25, snapQuarter(rayToWall(-rightXZ[0], -rightXZ[1])));
    const ceilingHeightMeters = Math.max(1.5, snapQuarter(b.max[1] - b.min[1]));
    indoorContext = {
      roomTitle: indoorRoom.roomTitle,
      forwardMinMeters,
      forwardMaxMeters,
      rightMinMeters,
      rightMaxMeters,
      ceilingHeightMeters,
    };
  }
  const recentDialogue = recentDialogueHistory.slice(-8);
  return {
    origin: [pos.x, pos.y, pos.z],
    forwardXZ,
    rightXZ,
    indoorFloorMeters: indoorRoom?.floorY,
    indoorBoundsMeters: indoorRoom?.indoorBoundsMeters,
    sceneContext: {
      existingStructures,
      ...(indoorContext && { indoorContext }),
      ...(recentDialogue.length > 0 && { recentDialogue }),
    },
  };
}

function resolveEstimatedAnchor(spatialBasis, plan, fallbackAnchor) {
  if (!spatialBasis) return fallbackAnchor;
  const snap = v => Math.round(v / 0.25) * 0.25;
  const indoor = spatialBasis.sceneContext?.indoorContext;
  let forwardM;
  let rightM;
  let source = 'adaptive';
  if (plan?.placement && Number.isFinite(plan.placement.forwardMeters) && Number.isFinite(plan.placement.rightMeters)) {
    forwardM = Math.max(-20, Math.min(28, plan.placement.forwardMeters));
    rightM = Math.max(-24, Math.min(24, plan.placement.rightMeters));
    source = 'model';
  } else if (plan?.bounds) {
    const spanX = (plan.bounds.max[0] - plan.bounds.min[0]) * 0.25;
    const spanZ = (plan.bounds.max[2] - plan.bounds.min[2]) * 0.25;
    const halfDepth = Math.max(spanX, spanZ) * 0.5;
    if (indoor && Math.max(spanX, spanZ) < (indoor.forwardMaxMeters - indoor.forwardMinMeters)) {
      forwardM = Math.max(0.75, Math.min(Math.max(0.75, indoor.forwardMaxMeters - halfDepth - 0.15), snap(halfDepth + 0.85)));
      rightM = 0;
    } else {
      forwardM = Math.max(3.5, Math.min(14, snap(halfDepth + 3.0)));
      rightM = 0;
    }
  } else {
    return fallbackAnchor;
  }
  return {
    x: snap(spatialBasis.origin[0] + spatialBasis.forwardXZ[0] * forwardM + spatialBasis.rightXZ[0] * rightM),
    ...(spatialBasis.indoorFloorMeters !== undefined && { y: spatialBasis.indoorFloorMeters }),
    z: snap(spatialBasis.origin[2] + spatialBasis.forwardXZ[1] * forwardM + spatialBasis.rightXZ[1] * rightM),
    _meta: { forwardMeters: snap(forwardM), rightMeters: snap(rightM), source },
  };
}

function formatPlacementStep(plan, anchor) {
  const meta = anchor?._meta;
  const b = plan?.bounds;
  const sizeStr = b
    ? `${((b.max[0] - b.min[0]) * 0.25).toFixed(1)}×${((b.max[1] - b.min[1]) * 0.25).toFixed(1)}×${((b.max[2] - b.min[2]) * 0.25).toFixed(1)} m`
    : '';
  const dirParts = [];
  if (meta) {
    dirParts.push(meta.forwardMeters >= 0 ? `前方 ${meta.forwardMeters.toFixed(1)} m` : `后方 ${Math.abs(meta.forwardMeters).toFixed(1)} m`);
    if (Math.abs(meta.rightMeters) >= 0.25) {
      dirParts.push(meta.rightMeters > 0 ? `右偏 ${meta.rightMeters.toFixed(1)} m` : `左偏 ${Math.abs(meta.rightMeters).toFixed(1)} m`);
    }
  }
  const sourceLabel = meta?.source === 'model' ? '模型估算位置' : '按尺寸定位';
  const loc = dirParts.length ? `${sourceLabel}（${dirParts.join('，')}）` : '已确定摆放位置';
  const title = plan?.title ? `「${plan.title}」` : '';
  const mods = plan?.modules?.length ? `，共 ${plan.modules.length} 个模块` : '';
  return `${loc}${title ? ' · ' + title : ''}${sizeStr ? ' · 轮廓 ' + sizeStr : ''}${mods}`;
}

async function submit(text, origin, companionRequest, submissionOptions) {
  const replyBubble = submissionOptions?.replyBubble;
  let recordedAssistantReply = false;
  const reply = (kind, content, state = kind === 'error' ? 'error' : 'done') => {
    if (!recordedAssistantReply && state === 'done' && typeof content === 'string' && content.trim()) {
      recordedAssistantReply = true;
      recordDialogueTurn('assistant', content);
    }
    return updateMessageRow(replyBubble, kind, content, state);
  };
  if (companionRequest?.signal.aborted) {
    if (replyBubble) reply('mimi', '已取消规划。', 'cancelled');
    return commandReceipt('cancelled', '已取消规划。');
  }
  const readiness = evaluateReadinessGuard(readSceneReadiness(), origin);
  if (!readiness.ready) {
    if (replyBubble) reply('error', readiness.message, 'error');
    return commandReceipt('rejected', readiness.message);
  }
  const input = text.trim();
  const references = submissionOptions?.references !== undefined
    ? submissionOptions.references
    : (origin === 'text' ? referenceImages?.read() : undefined);
  const imageInput = references?.length ? { mode: referenceImages.modeFor?.(input) ?? 'analyze', references } : undefined;
  if (!input && !imageInput) {
    if (replyBubble) reply('error', '请输入指令。', 'error');
    return commandReceipt('rejected', '请输入指令。');
  }
  if (origin === 'text' && !imageInput &&
      /^(?:请)?(?:帮我)?(?:全局清理|清空场景|清理场景|清空全部|全部清空|清空所有|一键清理)$/.test(input.replace(/[\s，。！？,.!?]/gu, ''))) {
    const cleared = await performGlobalClear({ origin: 'text', signal: companionRequest?.signal });
    if (cleared.ok) return commandReceipt('committed', '已全局清理场景。', null, cleared.revision);
    if (cleared.cancelled) {
      if (replyBubble) reply('mimi', '已取消全局清理。', 'cancelled');
      return commandReceipt('cancelled', '已取消全局清理。');
    }
    if (replyBubble) reply('error', cleared.message, 'error');
    return commandReceipt('rejected', cleared.message);
  }
  const useModel = origin === 'companion' || (origin === 'text' && (commandRoute.value === 'codex' || imageInput));
  const modelForTurn = useModel ? selectedModel : undefined;
  const effortForTurn = modelForTurn?.supportedReasoningEfforts?.includes(modelEffort.value) ? modelEffort.value : undefined;
  const tierForTurn = modelForTurn ? (modelForTurn.supportsFast && modelSpeed.checked ? 'priority' : 'default') : undefined;
  if (useModel && (modelSelectionNeeded || (imageInput && modelForTurn?.supportsImages === false))) {
    const reason = modelSelectionNeeded ? '请选择一个可用模型。' : '所选模型不支持参考图，请在模型设置里切换。';
    reply('error', reason, 'error');
    return commandReceipt('rejected', reason);
  }
  const submitStartedMs = performance.now();
  if (!submissionOptions?.alreadyLoggedPlayer) message('player', input || '分析参考图');
  let command, structure, edit, editContext, waterEdit, waterContext, fireWeatherEdit, worldBatch, planning;
  if (structureEditService && playerCamera) editContext = capturePrairieEditContext(store.state, scene, playerCamera);
  const spatialBasis = captureTurnSpatialBasis(scene, store.state, editContext);
  recordDialogueTurn('player', input || '分析参考图');
  const preSubmitAnchor = scene.buildAnchor();
  let modelEstimatedAnchor = preSubmitAnchor;
  let streamedModuleCount = 0;
  let streamedModuleTotal = 0;
  const traceStep = (summary, detail) => replyBubble?._trace?.addStep(summary, detail);
  let earlyConstruction;
  const remoteSignal = companionRequest?.signal;
  let requestId = submissionOptions?.requestId ?? companionRequest?.requestId;
  if (useModel) {
    const cancellation = new AbortController();
    const signal = remoteSignal ? AbortSignal.any([cancellation.signal, remoteSignal]) : cancellation.signal;
    activePlanning = cancellation;
    requestId ??= crypto.randomUUID();
    activePlanningRequestId = requestId;
    modelStatusVersion++;
    showComposerStatus('connected', '正在等待真实模型');
    modelCancel.hidden = false;
    modelCancel.disabled = false;
    gameplayHost?.showDarkReceipt({ requestId, status: 'planning' }, { routeLabel: '真实模型 · 规划中', worldRevision: store.state.revision });
    setChanging(true, { keepWorldRunning: true });
    try {
      const queryPosition = imageInput ? null : readQueryPosition();
      const queryStamp = queryPosition ? queryService?.readStamp() : null;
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
      const initialFireFeet = fireWeatherWire && scene ? scene.readPlayerFeet() : null;
      const initialFireGround = initialFireFeet ? scene.readGroundHeight?.(initialFireFeet[0], initialFireFeet[2]) : null;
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
      const plan = await planner.plan(requestId, input, {
        ...(fireWeatherWire ? { fireWeather: fireWeatherWire }
          : surfaceContext ? { surface: surfaceContext.wire } : {
          ...(editContext ? { accepts: 'structure-edit-v1', editContext: editContext.context }
          : storedStructures ? { accepts: 'structure-v1' } : {}), imageInput, ...(queryStamp && { query: 'allow' }),
          ...(waterContext && { water: waterContext.wire }), ...(teleportContext && { teleport: teleportContext.wire }),
          ...(!imageInput && storedStructures && !teleportContext ? { sceneContext: spatialBasis.sceneContext } : {}),
        }), ...(modelForTurn && { model: modelForTurn.model }),
        ...(effortForTurn && { reasoningEffort: effortForTurn }),
        ...(tierForTurn && { serviceTier: tierForTurn }),
        onPlanStage(stageEvent) {
          if (!running || signal.aborted || activePlanningRequestId !== requestId) return;
          if (stageEvent.stage === 'reasoning') {
            showComposerStatus('connected', '模型思考中，正在估算位置与结构');
          } else if (stageEvent.stage === 'drafting') {
            showComposerStatus('connected', '正在流式生成结构方案');
          }
        },
        onCoarsePlan(coarsePlan) {
          if (!running || signal.aborted || activePlanningRequestId !== requestId ||
              !presenter || !scene?.constructionPreview) return;
          try {
            const turns = ensureConstructionTurns();
            if (turns.isTerminal(requestId)) return;
            const estimated = resolveEstimatedAnchor(spatialBasis, coarsePlan, preSubmitAnchor);
            modelEstimatedAnchor = {
              x: estimated.x,
              ...(estimated.y !== undefined && { y: estimated.y }),
              z: estimated.z,
            };
            streamedModuleTotal = coarsePlan.modules?.length ?? 0;
            traceStep('已确定摆放位置与轮廓', formatPlacementStep(coarsePlan, estimated));
            if (!earlyConstruction && !turns.active) {
              earlyConstruction = turns.openTurn(requestId, coarsePlan, modelEstimatedAnchor, 'early-coarse');
              drawConstruction();
            } else if (earlyConstruction && turns.active === earlyConstruction && earlyConstruction.segmentKind === 'tentative') {
              void turns.rebindEarlyCoarse(requestId, coarsePlan, modelEstimatedAnchor).then(rebound => {
                if (rebound.ok && running && !signal.aborted && activePlanningRequestId === requestId) {
                  earlyConstruction = rebound.turn;
                  drawConstruction();
                }
              }).catch(() => {});
            }
          } catch { /* ignore invalid early preview; authoritative validation owns final verdict */ }
        },
        onModuleReady(readyModule) {
          if (!running || signal.aborted || activePlanningRequestId !== requestId || !earlyConstruction) return;
          try {
            streamedModuleCount++;
            const progressLabel = streamedModuleTotal
              ? `流式规划模块 ${Math.min(streamedModuleCount, streamedModuleTotal)}/${streamedModuleTotal}`
              : `流式规划模块 ${streamedModuleCount}`;
            traceStep(progressLabel, `${progressLabel}：${readyModule.moduleId}`);
            if (constructionTurns?.acceptStreamedModule(requestId, readyModule, fullCaptureProfile)) {
              drawConstruction();
            }
          } catch { /* ignore partial streamed preview error */ }
        },
        signal,
      });
      if (!running || signal.aborted) return commandReceipt('cancelled', '已取消规划。');
      if (!plan.ok) {
        const stage = plan.code === 'MODEL_PLAN_TIMEOUT' ? 'timeout' : 'rejected';
        showComposerStatus(stage, stage === 'timeout' ? '真实模型规划超时' : '真实模型未完成规划');
        reply('error', plan.message, 'error');
        return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt('rejected', plan.message));
      }
      showComposerStatus('checking', '已收到方案，正在校验 · Codex · ' + modelRouteLabel(plan.route));
      if (plan.result.kind === 'clarification' || plan.result.kind === 'image-analysis') {
        planning = { route: plan.route, input };
        reply('mimi', plan.result.message, 'done');
        return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs, commandReceipt(plan.result.kind === 'clarification' ? 'clarification' : 'answered', plan.result.message));
      }
      if (plan.result.kind === 'surface') {
        const scope = surfaceStamp();
        if (activeInputEpisode || scene !== surfaceScene || scope.worldId !== surfaceScope.worldId ||
            scope.sessionEpoch !== surfaceScope.sessionEpoch || scope.worldRevision !== surfaceScope.worldRevision) {
          const feedback = activeInputEpisode ? '请先结束输入记录，再预览材质。' : '场景已变化，请重新预览材质。';
          reply('error', feedback, 'error');
          return commandReceipt('rejected', feedback);
        }
        setChanging(true);
        try {
          const preview = surfaceContext?.accept?.(plan.result.surface, { requestId,
            origin: origin === 'companion' ? 'companion' : 'text', route: plan.route, input, rawOutput: plan.rawOutput });
          if (!preview) {
            const feedback = '材质回执与发令时的目标不一致。';
            reply('error', feedback, 'error');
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
          reply('mimi', feedback, 'done');
          return commandReceipt('answered', feedback);
        } catch (error) {
          surfaceHost.cancel();
          if (!running) return commandReceipt('cancelled', '已取消材质预览。');
          try {
            syncSurfaces(scene, store.state, surfaceStamp());
            await renderSurfaceEdit();
          } catch (restoreError) { console.error('恢复材质预览失败', restoreError); }
          reply('error', error.message, 'error');
          return commandReceipt('rejected', error.message);
        }
      }
      if (plan.result.kind === 'query') {
        if (!queryPanel || !sameQueryView(queryStamp)) {
          const stale = '场景对象已变化，请重新查询。';
          reply('error', stale, 'error');
          return commandReceipt('rejected', stale);
        }
        entityQuery.open = true;
        const page = queryPanel.show({ ...plan.result.query, originMeters: queryPosition });
        const answer = page.status === 'ok' ? `查到 ${page.total} 个对象。` : page.message;
        reply(page.status === 'ok' ? 'mimi' : 'error', answer, page.status === 'ok' ? 'done' : 'error');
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
          reply('mimi', feedback, 'done');
          return commandReceipt('answered', feedback, receipt.target?.entityId);
        }
        if (!running || signal.aborted) return commandReceipt('cancelled', '已取消规划。');
        const feedback = receipt?.reason === 'BLOCKED' ? '落点被固体挡住，角色保持原位。'
          : receipt?.reason === 'NO_SUPPORT' ? '找不到可站立的落点，角色保持原位。'
            : receipt?.reason === 'QUERY_FAILED' || receipt?.reason === 'LANDING_FAILED' || receipt?.reason === 'PLAYER_UNAVAILABLE'
              ? '无法确认角色的安全落点，角色保持原位。' : '传送目标已不可用，角色保持原位。';
        reply('error', feedback, 'error');
        return commandReceipt('rejected', feedback);
      }
      if (plan.result.kind === 'structure') structure = plan.result;
      else if (plan.result.kind === 'world-batch') worldBatch = plan.result.operations;
      else if (plan.result.kind === 'edit') edit = plan.result.edit;
      else if (plan.result.kind === 'water') waterEdit = plan.result.water;
      else if (plan.result.kind === 'fire-weather' && translateFireWeatherProposal && fireWeatherHost && scene) {
        const feet = initialFireFeet ?? scene.readPlayerFeet();
        const support = initialFireFeet ? initialFireGround : scene.readGroundHeight?.(feet[0], feet[2]);
        const translated = translateFireWeatherProposal(
          plan.result.fireWeather,
          store.state.revision,
          support === null || support === undefined ? null : [feet[0], support, feet[2]],
        );
        if (!translated.ok) {
          reply('error', translated.message, 'error');
          return finalizeTurnReceipt(requestId, input, useModel, planning, submitStartedMs,
            commandReceipt('rejected', translated.message));
        }
        fireWeatherEdit = translated.edit;
      }
      else command = plan.result.command;
      planning = { route: plan.route, input };
      if (typeof plan.rawOutput === 'string') planning.rawOutput = plan.rawOutput;
    } catch {
      if (!running || signal.aborted) return commandReceipt('cancelled', '已取消规划。');
      showComposerStatus('rejected', '真实模型连接失败');
      const failure = '未能连接真实模型，请检查 MIMI Codex 配置后重试。';
      reply('error', failure, 'error');
      return commandReceipt('rejected', failure);
    } finally {
      if (activePlanningRequestId === requestId) activePlanningRequestId = undefined;
      activePlanning = undefined;
      modelCancel.hidden = true;
      if (earlyConstruction && !structure) {
        try {
          if (earlyConstruction.paint) await earlyConstruction.paint;
          const earlyOutcome = earlyConstruction.outcome ?? (signal.aborted
            ? { kind: 'cancelled', reason: '玩家取消规划。' }
            : { kind: 'failed', reason: '模型未返回可执行结构方案。' });
          const term = constructionTurns?.terminate(earlyConstruction, earlyOutcome);
          if (term?.needsRedraw && running && scene) {
            latestFrame = await scene.renderCommitted();
            refresh();
          }
        } catch (cleanupError) {
          console.error('清理早期施工预览失败', cleanupError);
        } finally {
          earlyConstruction = undefined;
        }
      }
      if (running) {
        if (signal.aborted) {
          showComposerStatus('cancelled', '已取消规划');
          reply('mimi', '已取消规划。', 'cancelled');
        }
        if (!structure) setChanging(false);
      }
    }
  } else {
    command = localCommandRouter ? localCommandRouter.parseLocal(input) : interpret(input);
  }
  if (!command && !structure && !edit && !waterEdit && !fireWeatherEdit && !worldBatch) {
    const failure = '我还没有听懂。可以说“造一间小屋”“给刚才那间加一层”“把门刷成蓝色”或“撤销刚才的操作”。';
    reply('error', failure, 'error');
    return commandReceipt('rejected', failure);
  }
  const constructionScene = scene;
  const keepWorldRunning = Boolean(structure && presenter && scene.constructionPreview);
  setChanging(true, { keepWorldRunning });
  let construction = earlyConstruction;
  earlyConstruction = undefined;
  const cancelRemoteConstruction = () => {
    if (constructionTurns?.active && constructionTurns.active === construction) {
      cancelConstruction('伙伴取消建造。');
    }
  };
  remoteSignal?.addEventListener('abort', cancelRemoteConstruction, { once: true });
  try {
    const before = store.state;
    const checkpointUndo = command?.type === 'undo'
      ? await store.planUndoCheckpointRestore?.(scene.position()) : null;
    const batchUndo = !checkpointUndo && command?.type === 'undo'
      ? await store.planUndoWorldBatch?.(scene.position()) : null;
    if (!running || remoteSignal?.aborted) return commandReceipt('cancelled', '已取消操作。');
    const player = scene.position();
    const resolvedStructureAnchor = structure && useModel
      ? resolveEstimatedAnchor(spatialBasis, structure.plan, modelEstimatedAnchor)
      : null;
    const anchor = resolvedStructureAnchor
      ? {
          x: resolvedStructureAnchor.x,
          ...(resolvedStructureAnchor.y !== undefined && { y: resolvedStructureAnchor.y }),
          z: resolvedStructureAnchor.z,
        }
      : (useModel ? modelEstimatedAnchor : scene.buildAnchor());
    if (structure && resolvedStructureAnchor && !streamedModuleTotal) {
      traceStep('已确定摆放位置与轮廓', formatPlacementStep(structure.plan, resolvedStructureAnchor));
    }
    const playerBoundsMeters = playerBounds(player);
    const environmentUndo = !checkpointUndo && !batchUndo && command?.type === 'undo' ? environmentStore?.planUndo(before) : null;
    const waterUndo = !checkpointUndo && !batchUndo && !environmentUndo && command?.type === 'undo' ? waterHost?.planUndo(before) : null;
    const fireUndo = !checkpointUndo && !batchUndo && !environmentUndo && !waterUndo && command?.type === 'undo' ? fireWeatherHost?.planUndo(before) : null;
    const surfaceUndo = !checkpointUndo && !batchUndo && !environmentUndo && !waterUndo && !fireUndo && command?.type === 'undo' ? surfaceHost?.planUndo(before) : null;
    const structureUndo = !checkpointUndo && !batchUndo && !environmentUndo && !waterUndo && !fireUndo && !surfaceUndo && command?.type === 'undo'
      ? storedStructures?.planUndo(before) : null;
    const selectedEdit = edit ? editContext?.resolve(edit, playerBoundsMeters) : undefined;
    if (waterEdit && (!waterContext || scene !== waterContext.scene || worldSlot !== waterContext.slot ||
        activeWriterEpoch !== waterContext.writerEpoch || before.revision !== waterContext.revision)) {
      const reason = '场景或水源已变化，请重新发令。';
      reply('error', reason, 'error');
      return commandReceipt('rejected', reason);
    }
    if (edit && !selectedEdit) {
      const failure = '无法在发令时的场景找到对象或位置。请重新选择。';
      reply('error', failure, 'error');
      return commandReceipt('rejected', failure);
    }
    if (selectedEdit?.request.kind === 'delete' && !(await confirmStructureDeletion(selectedEdit.label, remoteSignal))) {
      if (running) reply('mimi', '已取消删除。', 'cancelled');
      return commandReceipt('cancelled', '已取消删除。');
    }
    if (!running || remoteSignal?.aborted) return commandReceipt('cancelled', '已取消操作。');
    if (construction && constructionTurns?.isCancelled(construction)) {
      reply('mimi', '已取消建造。', 'cancelled');
      return commandReceipt('cancelled', '已取消建造。');
    }
    // Single-authority placement: compile & place ONCE so preview, recording, and commit share one immutable bundle.
    let plan;
    if (worldBatch) plan = await executeWorldBatch(before, worldBatch, {
      requestId: requestId ?? crypto.randomUUID(), anchor, playerBoundsMeters, spatialBasis, editContext, traceStep,
    });
    else if (fireWeatherEdit) plan = fireWeatherHost.planEdit(before, fireWeatherEdit);
    else if (waterEdit) plan = waterContext.plan(waterEdit, requestId);
    else if (selectedEdit) plan = structureEditService.prepare(before, selectedEdit.request);
    else if (structure) plan = await placeSingleModelStructure(before, structure, anchor, playerBoundsMeters);
    else plan = checkpointUndo ?? batchUndo ?? environmentUndo ?? waterUndo ?? fireUndo ?? surfaceUndo ?? structureUndo ??
      planWorldCommand(before, command, { anchor, player, houseGeometry: geometry });
    if (!running || remoteSignal?.aborted) return commandReceipt('cancelled', construction ? '已取消建造。' : '已取消操作。');
    if (construction?.error) throw construction.error;
    if (construction && constructionTurns?.isCancelled(construction)) {
      reply('mimi', '已取消建造。', 'cancelled');
      return commandReceipt('cancelled', '已取消建造。');
    }
    if (!plan.ok) {
      reply('error', plan.message, 'error');
      return commandReceipt('rejected', plan.message);
    }
    if (structure && presenter && scene.constructionPreview) {
      if (!plan.preview) {
        throw new Error('结构的施工预览与提交方案不一致。');
      }
      const turns = ensureConstructionTurns();
      traceStep(`正在逐段施工（${plan.preview.modules.length} 个模块）`, `开始逐段施工：共 ${plan.preview.modules.length} 个模块，位置 (${plan.preview.anchorMeters[0].toFixed(1)}, ${plan.preview.anchorMeters[2].toFixed(1)})`);
      const bound = await turns.bindAuthoritativePreview(requestId, plan.preview);
      if (!running || remoteSignal?.aborted || !bound.ok) {
        reply('mimi', '已取消建造。', 'cancelled');
        return commandReceipt('cancelled', '已取消建造。');
      }
      construction = bound.turn;
      drawConstruction();
      if (!plan.preview.anchorMeters.every((value, axis) => value === construction.anchorMeters[axis])) {
        throw new Error('结构的施工预览与提交方案不一致。');
      }
      const coarseTick = await construction.firstDraw;
      if (!running || remoteSignal?.aborted) return commandReceipt('cancelled', '已取消建造。');
      if (construction.error) throw construction.error;
      let preparation;
      if (coarseTick !== null && !turns.isCancelled(construction)) {
        let lease = construction.lease;
        if (fullCaptureHost) {
          const parts = await bindPrairieConstructionParts(requestId, plan.preview.modules, fullCaptureHost.describeBindings);
          if (!running || remoteSignal?.aborted || turns.active !== construction || turns.isCancelled(construction)) {
            return commandReceipt('cancelled', '已取消建造。');
          }
          lease = openPrairieConstructionCapture(moduleRuntime, scene).open(construction.handle, construction.anchorMeters);
          construction.nativeLease = lease;
          construction.nativeParts = parts;
          construction.captureGeometry = plan.preview.modules;
        }
        for (const { moduleId, occupiedLocalCells } of plan.preview.modules) {
          lease.setModuleBoxes(moduleId, occupiedLocalCells);
        }
        construction.dirty = true;
        const availableTick = moduleRuntime.simTick + 1;
        noteEpisodeConstruction(construction.recording, recorder => recorder.setGeometry({
          availableTick, modules: plan.preview.modules,
        }));
        preparation = {
          readyAfterTick: Math.max(coarseTick + coarseDisplayTicks, availableTick + 1),
          moduleIds: plan.preview.modules.map(module => module.moduleId),
        };
      }
      const allowed = await moduleRuntime.constructionClock.waitForAdmission(construction.handle, preparation);
      if (!running) return commandReceipt('unknown', '游戏已关闭，请查原请求状态。');
      if (construction.error) throw construction.error;
      if (!allowed) {
        reply('mimi', '已取消建造。', 'cancelled');
        return commandReceipt('cancelled', '已取消建造。');
      }
      constructionSkip.disabled = true;
      constructionCancel.disabled = true;
      endConstructionCapture(construction);
    }
    if (keepWorldRunning) {
      if (scene !== constructionScene || store.state.revision !== before.revision) {
        const feedback = '场景已变化，请重新发送指令。';
        reply('error', feedback, 'error');
        return finalizeTurnReceipt(requestId ?? crypto.randomUUID(), input, useModel, planning, submitStartedMs,
          commandReceipt('rejected', feedback));
      }
      setChanging(true);
      // Non-mutating live safety guard on the SAME compiled bundle — never call placeModelStructure twice.
      if (plan.preview && constructionTurns) {
        const clearance = constructionTurns.verifyAdmissionClearance(
          plan.preview.anchorMeters,
          plan.preview.modules,
          playerBounds(scene.position()),
        );
        if (!clearance.ok) {
          showComposerStatus('rejected', '方案尚未放置');
          reply('error', clearance.message, 'error');
          return finalizeTurnReceipt(requestId ?? crypto.randomUUID(), input, useModel, planning, submitStartedMs,
            commandReceipt('rejected', clearance.message));
        }
      }
    }
    const committed = await commitWorldPlan(before, plan, {
      requestId: requestId ?? crypto.randomUUID(), origin, planning,
      fingerprint: JSON.stringify({ command, structure, edit, waterEdit, worldBatch, revision: before.revision }),
      onSaved: construction ? (admittedTick, worldRevision) => {
        constructionTurns?.terminate(construction, { kind: 'committed', admittedTick, worldRevision });
      } : undefined,
    });
    if (committed) {
      const committedStruct = structure
        ? (committed.state.structureState?.structures ?? []).find(s => s.id === committed.receipt.structureId)
        : undefined;
      const hasWaterOps = Boolean(committedStruct?.ops?.some(op => op.materialId === 'water'));
      const structTitle = structure?.plan?.title ? `「${structure.plan.title}」` : '';
      const structureFeedback = hasWaterOps
        ? `已建好${structTitle || '水池'}，并注入可进入涉水/游泳的动态清水。`
        : structure?.plan?.mobility === 'flying'
          ? `已建好${structTitle || '飞行器'}，正在前方低空盘旋（可点「看飞机」追踪）。`
          : structTitle
            ? `已建好${structTitle}。`
            : '结构已经建好。';
      const feedback = checkpointUndo ? '已撤销检查点恢复。'
        : batchUndo ? '已撤销刚才的复合操作。'
        : environmentUndo ? '已撤销刚才的环境修改。'
        : waterUndo ? '已撤销刚才的水场修改。' : fireUndo ? '已撤销刚才的火源与天气。'
          : surfaceUndo ? '已撤销刚才的材质。' : structureUndo ? '已撤销刚才的结构。'
        : worldBatch ? (plan.batchFeedback || '已完成复合世界操作。')
        : selectedEdit ? (
            selectedEdit.request.kind === 'delete'
              ? '已删除' + selectedEdit.label + '。'
              : selectedEdit.request.kind === 'motion'
                ? (selectedEdit.request.motion === 'static'
                    ? `已让${selectedEdit.label}停下来。`
                    : selectedEdit.request.motion === 'trot'
                      ? `已让${selectedEdit.label}开始小跑起来。`
                      : selectedEdit.request.motion === 'walk'
                        ? `已让${selectedEdit.label}开始自主行走。`
                        : `已让${selectedEdit.label}起飞盘旋。`)
                : '已调整' + selectedEdit.label + '。'
          )
        : structure ? structureFeedback
        : waterEdit?.kind === 'place-here' ? '已在发令的位置引水。'
        : waterEdit?.kind === 'remove' ? '已移除水源，已有的水仍会流动。'
        : waterEdit ? '已调整水源。'
        : fireWeatherEdit ? '已按指令更新火源与天气。'
        : outcome(command, committed.state, committed.receipt);
      traceStep('写入世界存档', `已写入存档（版本 ${committed.state.revision}）`);
      reply('mimi', feedback, 'done');
      if (origin !== 'companion' && document.activeElement !== field) {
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
        commandReceipt('committed', feedback, committed.receipt.structureId ?? committed.receipt.houseId, committed.state.revision));
    }
    if (companionRequest) {
      const durable = await lookupCompanionCommit(requestId);
      if (durable) return durable;
    }
    if (replyBubble && replyBubble.dataset.replyState === 'pending') reply('error', '操作未能完成。', 'error');
    return commandReceipt('rejected', '操作未能完成。');
  } catch (error) {
    if (running) reply('error', error.message, 'error');
    return commandReceipt('rejected', error.message);
  } finally {
    remoteSignal?.removeEventListener('abort', cancelRemoteConstruction);
    try {
      if (construction?.paint) await construction.paint;
      const term = constructionTurns?.terminate(construction);
      if (term?.needsRedraw && running && scene) {
        latestFrame = await scene.renderCommitted();
        refresh();
      }
    } catch (error) {
      if (running) reply('error', error.message, 'error');
    } finally {
      if (running) setChanging(false);
    }
  }
}

function placeSingleModelStructure(state, structureResult, anchorPoint, playerBoundsMeters, extraPlacementContext) {
  const baseContext = scene.collectPlacementContext?.() ?? {};
  return storedStructures.placeModelStructure(state, structureResult, anchorPoint, {
    compiler: lggCompiler,
    allowedMaterials: ALL_STRUCTURE_MATERIALS,
    ...baseContext,
    ...(extraPlacementContext ?? {}),
    playerBoundsMeters,
  });
}

function formatPatchSummary(label, op) {
  if (op.snapToGround && (!op.motion || op.motion === 'static')) return `让「${label}」安全降落并停在地面上`;
  if (op.mobility === 'flying') return `让「${label}」起飞并在低空盘旋`;
  const parts = [];
  if (op.snapToGround) parts.push('落地');
  if (op.scaleFactor !== undefined && Math.abs(op.scaleFactor - 1) > 1e-3) {
    parts.push(op.scaleFactor > 1 ? `放大至 ${op.scaleFactor} 倍` : `缩小至 ${op.scaleFactor} 倍`);
  }
  if (op.recolor) parts.push(`更换材质为 ${op.recolor.toMaterialId}`);
  if (op.mobility === 'pushable') parts.push('改为可推动');
  else if (op.mobility === 'static') parts.push('改为静止固定');
  if (op.motion === 'static') parts.push('停止运动');
  else if (op.motion === 'walk') parts.push('开始自主行走');
  else if (op.motion === 'trot') parts.push('开始小跑');
  else if (op.motion === 'orbit' || op.motion === 'figure8') parts.push('开始低空盘旋');
  if (op.destination || (op.quarterTurns && op.quarterTurns !== 0)) parts.push('调整位置与朝向');
  if (op.rename) parts.push(`改名为「${op.rename}」`);
  return parts.length ? `将「${label}」${parts.join('、')}` : `调整「${label}」`;
}

async function executeWorldBatch(before, operations, { requestId, anchor, playerBoundsMeters, spatialBasis, editContext, traceStep }) {
  const targetRevision = before.revision + 1;
  let workingStructures = (before.structureState?.structures ?? []).map(s => structuredClone(s));
  let workingEdits = (before.structureState?.edits ?? []).map(e => structuredClone(e));
  let workingWaterState = before.waterState ? structuredClone(before.waterState) : undefined;
  let workingEnvState = before.environmentState ? structuredClone(before.environmentState) : undefined;
  let workingFireWeatherState = before.fireWeatherState ? structuredClone(before.fireWeatherState) : undefined;
  let structureMutationCount = 0;
  let spawnedCount = 0;
  const summaryParts = [];
  const boundIds = new Map();
  for (const obj of editContext?.context?.objects ?? []) {
    const resolved = editContext.resolveObjectId?.(obj.ref);
    if (resolved) boundIds.set(obj.ref, resolved.id);
  }
  // Exclude structures deleted in the same batch from spawn/patch obstacle checks by exact live ID
  // so in-place upgrades/attachments (static, pushable, flying, or ground-gait) spawn cleanly in place.
  const deletedInBatchIds = new Set();
  for (const op of operations) {
    if (op.op !== 'delete') continue;
    const delId = boundIds.get(op.objectRef);
    if (delId) deletedInBatchIds.add(delId);
  }
  const batchSpawnedStructures = [];

  function structureCreatedRev(id) {
    const m = /^structure-(\d+)/.exec(String(id));
    return m ? Number(m[1]) : 0;
  }

  function structureSubIdx(id) {
    const m = /^structure-\d+-(\d+)$/.exec(String(id));
    return m ? Number(m[1]) : 1;
  }

  function compareStructureOrder(a, b) {
    return (structureCreatedRev(a.id) - structureCreatedRev(b.id)) || (structureSubIdx(a.id) - structureSubIdx(b.id));
  }

  function buildWorkingSnapshot(revOverride = before.revision, includeEdits = true, maxCreatedRev = revOverride) {
    const { structureState: _s, waterState: _w, environmentState: _e, fireWeatherState: _f, ...base } = before;
    const next = { ...base, revision: revOverride };
    const filteredStructures = workingStructures.filter(s => structureCreatedRev(s.id) <= maxCreatedRev);
    const editsToKeep = includeEdits ? workingEdits : [];
    if (filteredStructures.length > 0 || editsToKeep.length > 0) {
      next.structureState = editsToKeep.length > 0
        ? { schemaVersion: 1, structures: filteredStructures, edits: editsToKeep }
        : { schemaVersion: 1, structures: filteredStructures };
    }
    if (workingWaterState) next.waterState = workingWaterState;
    if (workingEnvState) next.environmentState = workingEnvState;
    if (workingFireWeatherState) next.fireWeatherState = workingFireWeatherState;
    return next;
  }

  for (let opIndex = 0; opIndex < operations.length; opIndex++) {
    const op = operations[opIndex];
    if (op.op === 'spawn') {
      const estimated = resolveEstimatedAnchor(spatialBasis, op.structure.plan, anchor);
      const spawnAnchor = {
        x: estimated.x,
        ...(estimated.y !== undefined && { y: estimated.y }),
        z: estimated.z,
      };
      // Only include pre-existing structures (createdRev <= before.revision) in spawnBase so
      // placeModelStructure's revision invariant holds cleanly across multi-spawn world-batches.
      const spawnBase = buildWorkingSnapshot(before.revision, false, before.revision);
      const rawPlacement = scene.collectPlacementContext?.({ excludeStructureIds: deletedInBatchIds }) ?? {};
      let extraPlacement = { ...rawPlacement };
      if (batchSpawnedStructures.length > 0) {
        const planBounds = op.structure.plan?.bounds;
        const spanX = planBounds ? (planBounds.max[0] - planBounds.min[0]) * 0.25 : 2;
        const spanZ = planBounds ? (planBounds.max[2] - planBounds.min[2]) * 0.25 : 2;
        const allowRestingOnBatchFloor = (spanX * spanZ) < 25 && op.structure.plan?.mobility !== 'flying';
        const batchObstacles = [];
        const batchFloorSlabs = [];
        for (const prev of batchSpawnedStructures) {
          for (const fill of prev.ops ?? []) {
            if (fill.materialId === 'water') continue;
            const boxMeters = {
              min: [fill.aabb.min[0] * 0.25, fill.aabb.min[1] * 0.25, fill.aabb.min[2] * 0.25],
              max: [fill.aabb.max[0] * 0.25, fill.aabb.max[1] * 0.25, fill.aabb.max[2] * 0.25],
            };
            const isFlatFloorSlab = (boxMeters.max[1] - boxMeters.min[1]) <= 0.75 && boxMeters.min[1] <= 0.5 &&
              (boxMeters.max[0] - boxMeters.min[0]) >= 2.0 && (boxMeters.max[2] - boxMeters.min[2]) >= 2.0;
            if (allowRestingOnBatchFloor && isFlatFloorSlab) {
              batchFloorSlabs.push(boxMeters);
            } else {
              batchObstacles.push(boxMeters);
            }
          }
        }
        const baseObstacles = Array.isArray(rawPlacement.obstaclesMeters) ? rawPlacement.obstaclesMeters : [];
        extraPlacement.obstaclesMeters = [...baseObstacles, ...batchObstacles];
        if (batchFloorSlabs.length > 0 && typeof rawPlacement.sampleGroundHeight === 'function') {
          const baseGround = rawPlacement.sampleGroundHeight;
          extraPlacement.sampleGroundHeight = (xMeters, zMeters) => {
            const g = baseGround(xMeters, zMeters);
            if (g === null || !Number.isFinite(g)) return g;
            let top = g;
            for (const slab of batchFloorSlabs) {
              if (xMeters >= slab.min[0] - 0.05 && xMeters <= slab.max[0] + 0.05 &&
                  zMeters >= slab.min[2] - 0.05 && zMeters <= slab.max[2] + 0.05) {
                if (slab.max[1] > top) top = slab.max[1];
              }
            }
            return top;
          };
        }
      }
      const placed = await placeSingleModelStructure(spawnBase, op.structure, spawnAnchor, playerBoundsMeters, extraPlacement);
      if (!placed.ok) return placed;
      let added = structuredClone(placed.nextState.structureState.structures.at(-1));
      const assignedId = spawnedCount === 0
        ? `structure-${targetRevision}`
        : `structure-${targetRevision}-${spawnedCount + 1}`;
      added = { ...added, id: assignedId };
      workingStructures = [...workingStructures, added].sort(compareStructureOrder);
      batchSpawnedStructures.push(added);
      spawnedCount++;
      structureMutationCount++;
      if (op.bindRef) boundIds.set(op.bindRef, added.id);
      traceStep?.(`批处理：建好「${added.name ?? added.id}」`, `op #${opIndex + 1}: spawn ${added.id}`);
      summaryParts.push(`建好「${added.name ?? added.id}」`);
      continue;
    }

    if (op.op === 'patch') {
      const targetId = boundIds.get(op.objectRef);
      const targetBefore = targetId ? workingStructures.find(s => s.id === targetId) : undefined;
      if (!targetBefore) {
        return { ok: false, reason: 'TARGET_GONE', message: `场景中找不到对象 ${op.objectRef}。` };
      }
      let destination;
      if (op.destination?.kind === 'absolute' || op.destination?.kind === 'player-relative') {
        destination = op.destination;
      } else if (op.destination?.kind === 'view-relative') {
        const anchorEntry = editContext?.resolveAnchor?.(op.destination.anchorRef);
        if (!anchorEntry || !editContext?.viewRightXZ) {
          return { ok: false, reason: 'INVALID_INPUT', message: '无法解析相对位置锚点。' };
        }
        destination = {
          kind: 'view-side',
          anchorMeters: anchorEntry.position,
          side: op.destination.side,
          distanceMeters: op.destination.offsetMeters,
          viewRightXZ: editContext.viewRightXZ,
        };
      }
      const livePlacement = scene.collectPlacementContext?.({ excludeStructureIds: deletedInBatchIds }) ?? {};
      const patchRevision = Math.max(before.revision, structureCreatedRev(targetBefore.id));
      const patchBase = buildWorkingSnapshot(patchRevision, structureMutationCount === 0, patchRevision);
      const patched = storedStructures.planPatch?.(patchBase, {
        expectedRevision: patchRevision,
        structureId: targetBefore.id,
        ...(op.mobility !== undefined ? { mobility: op.mobility } : {}),
        ...(op.motion !== undefined ? { motion: op.motion } : {}),
        ...(op.snapToGround !== undefined ? { snapToGround: op.snapToGround } : {}),
        ...(op.altitudeMeters !== undefined ? { altitudeMeters: op.altitudeMeters } : {}),
        ...(op.quarterTurns !== undefined ? { quarterTurns: op.quarterTurns } : {}),
        ...(destination !== undefined ? { destination } : {}),
        ...(op.scaleFactor !== undefined ? { scaleFactor: op.scaleFactor } : {}),
        ...(op.recolor !== undefined ? { recolor: op.recolor } : {}),
        ...(op.rename !== undefined ? { rename: op.rename } : {}),
        allowedMaterials: ALL_STRUCTURE_MATERIALS,
        playerBoundsMeters,
        ...livePlacement,
      });
      if (!patched?.ok) return patched ?? { ok: false, reason: 'UNSUPPORTED', message: '当前版本不支持统一组件编辑。' };
      workingStructures = patched.nextState.structureState.structures.map(s => structuredClone(s));
      if (structureMutationCount === 0 && patched.nextState.structureState.edits) {
        workingEdits = patched.nextState.structureState.edits.map(e => structuredClone(e));
      } else {
        workingEdits = [];
      }
      structureMutationCount++;
      const label = targetBefore.name ?? targetBefore.id;
      const desc = formatPatchSummary(label, op);
      traceStep?.(`批处理：${desc}`, `op #${opIndex + 1}: patch ${targetBefore.id}`);
      summaryParts.push(desc);
      continue;
    }

    if (op.op === 'delete') {
      const targetId = boundIds.get(op.objectRef);
      const idx = targetId ? workingStructures.findIndex(s => s.id === targetId) : -1;
      if (idx < 0) {
        return { ok: false, reason: 'TARGET_GONE', message: `场景中找不到要删除的对象 ${op.objectRef}。` };
      }
      const removed = workingStructures[idx];
      workingStructures = [...workingStructures.slice(0, idx), ...workingStructures.slice(idx + 1)];
      workingEdits = [];
      structureMutationCount++;
      const label = removed.name ?? removed.id;
      traceStep?.(`批处理：删除「${label}」`, `op #${opIndex + 1}: delete ${removed.id}`);
      summaryParts.push(`删除「${label}」`);
      continue;
    }

    if (op.op === 'water') {
      if (!waterHost?.planSourceAtPoint) {
        return { ok: false, reason: 'UNSUPPORTED', message: '当前场景尚未启用水场。' };
      }
      let pointMeters = scene.readPlayerFeet();
      if (op.targetRef) {
        const targetId = boundIds.get(op.targetRef);
        const targetStruct = targetId ? workingStructures.find(s => s.id === targetId) : undefined;
        if (!targetStruct || !targetStruct.ops?.length) {
          return { ok: false, reason: 'TARGET_GONE', message: `场景中找不到注水目标 ${op.targetRef}。` };
        }
        const solidOps = targetStruct.ops.filter(item => item.materialId !== 'water');
        const opsToScan = solidOps.length ? solidOps : targetStruct.ops;
        let maxTopY = -Infinity;
        let minY = Infinity;
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const item of opsToScan) {
          if (item.aabb.max[1] > maxTopY) maxTopY = item.aabb.max[1];
          if (item.aabb.min[1] < minY) minY = item.aabb.min[1];
          if (item.aabb.min[0] < minX) minX = item.aabb.min[0];
          if (item.aabb.max[0] > maxX) maxX = item.aabb.max[0];
          if (item.aabb.min[2] < minZ) minZ = item.aabb.min[2];
          if (item.aabb.max[2] > maxZ) maxZ = item.aabb.max[2];
        }
        if ((op.placement ?? 'top') === 'top') {
          const crestOps = opsToScan.filter(item => item.aabb.max[1] === maxTopY);
          const crest = crestOps[0] ?? opsToScan[0];
          pointMeters = [
            (crest.aabb.min[0] + crest.aabb.max[0]) * 0.125,
            maxTopY * 0.25,
            (crest.aabb.min[2] + crest.aabb.max[2]) * 0.125,
          ];
        } else {
          pointMeters = [(minX + maxX) * 0.125, minY * 0.25, (minZ + maxZ) * 0.125];
        }
      }
      const readColumnOverride = (region, cellX, cellZ) => {
        const baseCol = scene.readWaterColumn(region, cellX, cellZ);
        if (!baseCol) return null;
        let maxMeters = baseCol.floorUnits * region.metersPerHeightUnit;
        const scale = region.metersPerCell;
        const cxMin = cellX * scale;
        const cxMax = (cellX + 1) * scale;
        const czMin = cellZ * scale;
        const czMax = (cellZ + 1) * scale;
        for (const st of workingStructures) {
          if (st.mobility === 'flying' || st.mobility === 'pushable' || (st.motionIntent && st.motionIntent.kind !== 'static')) continue;
          for (const box of st.ops) {
            if (box.materialId === 'water') continue;
            if (box.aabb.min[0] * 0.25 < cxMax && box.aabb.max[0] * 0.25 > cxMin &&
                box.aabb.min[2] * 0.25 < czMax && box.aabb.max[2] * 0.25 > czMin) {
              const topMeters = box.aabb.max[1] * 0.25;
              if (topMeters > maxMeters) maxMeters = topMeters;
            }
          }
        }
        return { cellX, cellZ, floorUnits: Math.round(maxMeters / region.metersPerHeightUnit), blocked: false };
      };
      const waterBase = buildWorkingSnapshot(before.revision, false);
      const waterPlan = waterHost.planSourceAtPoint(scene, waterBase, simulationSeed, pointMeters, {
        requestId: `${String(requestId).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 48) || 'wb'}-${opIndex}`,
        mode: op.mode,
        ...(op.depthMeters !== undefined ? { depthMeters: op.depthMeters } : {}),
        ...(op.inletMetersPerSecond !== undefined ? { inletMetersPerSecond: op.inletMetersPerSecond } : {}),
      }, readColumnOverride);
      if (!waterPlan.ok) return waterPlan;
      workingWaterState = structuredClone(waterPlan.nextState.waterState);
      traceStep?.(op.mode === 'place' ? '批处理：注入真实流动水源' : '批处理：移除水源',
        `op #${opIndex + 1}: water ${op.mode} at (${pointMeters[0].toFixed(1)}, ${pointMeters[1].toFixed(1)}, ${pointMeters[2].toFixed(1)})`);
      summaryParts.push(op.mode === 'place' ? '注入真实流动水源' : '移除水源');
      continue;
    }

    if (op.op === 'environment') {
      if (op.preset && environmentStore && environmentRenderer) {
        const presetMap = { day: 'daylight', dusk: 'golden-hour', night: 'night', fog: 'dense-fog' };
        const presetId = presetMap[op.preset] ?? op.preset;
        const found = environmentRenderer.presets().find(p => p.id === presetId);
        if (found) {
          const envPlan = environmentStore.planEdit(buildWorkingSnapshot(before.revision, false), {
            expectedRevision: before.revision, kind: 'apply', environment: found.environment,
          });
          if (envPlan.ok) {
            workingEnvState = structuredClone(envPlan.nextState.environmentState);
            summaryParts.push(`切换环境为「${found.name}」`);
          }
        }
      }
      if ((op.rain || op.windToward) && fireWeatherHost && translateFireWeatherProposal) {
        const translated = translateFireWeatherProposal({
          kind: 'weather',
          ...(op.rain ? { rain: op.rain } : {}),
          ...(op.windToward ? { windToward: op.windToward } : {}),
        }, before.revision, null);
        if (translated.ok) {
          const fwPlan = fireWeatherHost.planEdit(buildWorkingSnapshot(before.revision, false), translated.edit);
          if (fwPlan.ok) {
            workingFireWeatherState = structuredClone(fwPlan.nextState.fireWeatherState);
            summaryParts.push(op.rain === 'start' ? '开启降雨天气' : op.rain === 'stop' ? '停止降雨' : '调整风向');
          }
        }
      }
      continue;
    }
  }

  const preserveEdits = structureMutationCount <= 1 && operations.length === 1;
  const finalState = buildWorkingSnapshot(targetRevision, preserveEdits);
  return {
    ok: true,
    nextState: finalState,
    receipt: { type: 'world-batch', revision: targetRevision, houseId: finalState.lastHouseId },
    batchFeedback: summaryParts.length ? `已${summaryParts.join('，')}。` : '已完成复合世界操作。',
  };
}

async function commitWorldPlan(before, plan, { requestId, fingerprint, origin, planning, onSaved }) {
  try {
    let committed;
    let waterTick;
    let fireTick;
    let admittedFieldTick;
    const isBatchCommit = plan.receipt?.type === 'world-batch';
    const restoring = plan.receipt?.type === 'restore-checkpoint' || plan.receipt?.type === 'undo-checkpoint-restore' ||
      plan.receipt?.type === 'clear-world' || plan.receipt?.type === 'undo-world-batch';
    const batchRefreshWater = isBatchCommit && JSON.stringify(before.waterState ?? null) !== JSON.stringify(plan.nextState.waterState ?? null);
    const batchRefreshFireWeather = isBatchCommit && JSON.stringify(before.fireWeatherState ?? null) !== JSON.stringify(plan.nextState.fireWeatherState ?? null);
    const waterBeforeRestore = (plan.receipt?.type === 'restore-checkpoint' || isBatchCommit) ? waterHost?.snapshot() : undefined;
    const fireWeatherBeforeRestore = (plan.receipt?.type === 'restore-checkpoint' || isBatchCommit) && before.fireWeatherState
      ? fireWeatherHost?.snapshot() : undefined;
    const dynamicPropsBeforeRestore = (plan.receipt?.type === 'restore-checkpoint' || isBatchCommit)
      ? scene.snapshotDynamicProps?.(before.revision) : undefined;
    await scene.apply(before, plan.nextState, async () => {
      const waterChange = (restoring || batchRefreshWater) ? undefined : waterHost?.prepare(before, plan.nextState);
      const fireChange = (restoring || batchRefreshFireWeather) ? undefined : fireWeatherHost?.prepare(scene, before, plan.nextState,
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
      const resetPreview = ['apply-environment', 'undo-environment', 'restore-checkpoint', 'undo-checkpoint-restore', 'clear-world', 'world-batch', 'undo-world-batch'].includes(committed.receipt.type);
      if (resetPreview || JSON.stringify(priorEnvironment) !== JSON.stringify(newEnvironment)) scene.syncEnvironment(newEnvironment);
      const recordedTick = logWorldEpisodeAction((journal, admittedTick) => {
        journal.recordCommit({ admittedTick, requestId, origin, result: committed, planning });
      }, admittedFieldTick);
      lastReceipt = { ...committed.receipt, requestId, origin, status: 'committed' };
      if (planning) lastReceipt.modelRoute = planning.route;
      onSaved?.(recordedTick ?? (moduleRuntime?.simTick ?? 0) + 1, committed.state.revision);
    });
    if (batchRefreshWater) {
      await restoreActiveWater();
    }
    if (batchRefreshFireWeather) {
      await restoreActiveFireWeather();
    }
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

async function refreshCheckpoints(selected = checkpointTarget.value) {
  const values = await store.listCheckpoints();
  checkpointTarget.replaceChildren(...values.map(({ name }) => new Option(name, name, false, name === selected)));
}

$('checkpoint-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (changing || !store?.saveCheckpoint) return;
  setChanging(true);
  try {
    const saved = await store.saveCheckpoint(checkpointName.value, waterHost?.snapshot() ?? undefined,
      store.state.fireWeatherState ? fireWeatherHost?.snapshot() ?? undefined : undefined,
      scene.snapshotDynamicProps?.(store.state.revision));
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
  if (!playerInput || !scene || changing || activeInputEpisode || savingInputEpisode) return;
  try {
    showActiveInputEpisode(playerInput.startEpisodeRecording());
  } catch (error) {
    episodeStatus.textContent = error.message;
  }
});

worldEpisodeStart.addEventListener('click', async () => {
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

commandRoute.addEventListener('change', async () => {
  const version = ++modelStatusVersion;
  try { sessionStorage.setItem('elsewhere:command-route', commandRoute.value); } catch {}
  const isLocal = commandRoute.value === 'local';
  if (modelSwitchLocal) modelSwitchLocal.hidden = isLocal;
  if (modelQuickSwitchLocal) modelQuickSwitchLocal.hidden = isLocal;
  modelStatus.hidden = commandRoute.value !== 'codex';
  if (modelStatus.hidden) return;
  modelStatus.textContent = '正在检查外部 AI 模型配置…';
  try {
    const status = await (await planningService()).status();
    if (!running || version !== modelStatusVersion) return;
    if (status.configured) {
      modelStatus.textContent = '已就绪 · 真实模型 ' + status.model;
      if (modelSwitchLocal) modelSwitchLocal.hidden = true;
      if (modelQuickSwitchLocal) modelQuickSwitchLocal.hidden = true;
    } else {
      modelStatus.textContent = '当前未连接外部 AI 模型，点「切到本地快道试玩」即可直接体验建屋与互动';
      if (modelSwitchLocal) modelSwitchLocal.hidden = false;
      if (modelQuickSwitchLocal) modelQuickSwitchLocal.hidden = false;
    }
  } catch {
    if (running && version === modelStatusVersion) {
      modelStatus.textContent = '当前未连接外部 AI 模型，点「切到本地快道试玩」即可直接体验';
      if (modelSwitchLocal) modelSwitchLocal.hidden = false;
      if (modelQuickSwitchLocal) modelQuickSwitchLocal.hidden = false;
    }
  }
});

function switchToLocalFastPath() {
  if (localRouteOption?.disabled) return;
  commandRoute.value = 'local';
  commandRoute.dispatchEvent(new Event('change'));
  if (modelQuickSettings) modelQuickSettings.open = false;
  if (modelConnection) modelConnection.textContent = '已切换「本地快道」，可直接体验建屋与互动。';
  showComposerStatus('complete', '已切到本地快道，现在可以直接说“创造一个小屋”');
  field.focus();
}
modelSwitchLocal?.addEventListener('click', switchToLocalFastPath);
modelQuickSwitchLocal?.addEventListener('click', switchToLocalFastPath);

async function sendFromComposer(retrySubmission) {
  const readiness = evaluateReadinessGuard(readSceneReadiness(), 'text');
  if (!readiness.ready) {
    if (readiness.reason === 'OCCUPIED') {
      showComposerStatus('occupied', readiness.message);
    } else if (readiness.reason === 'FAILED') {
      showComposerStatus('rejected', readiness.message);
    } else if (readiness.reason === 'ENTERING_SCENE' || readiness.reason === 'SWITCHING_LEVEL') {
      showComposerStatus('loading', readiness.message);
    }
    return;
  }
  if (send.disabled || composerPending) return;
  const isRetry = Boolean(retrySubmission);
  const rawDraft = isRetry ? retrySubmission.text : field.value;
  const input = rawDraft.trim();
  const references = isRetry ? retrySubmission.references : referenceImages?.read();
  const hasReferences = Boolean(references?.length);
  if (!input && !hasReferences) return;
  const useModel = commandRoute.value === 'codex' || hasReferences;
  const modelForTurn = useModel ? selectedModel : undefined;
  if (useModel && (modelSelectionNeeded || (hasReferences && modelForTurn?.supportsImages === false))) {
    const reason = modelSelectionNeeded ? '请选择一个可用模型。' : '所选模型不支持参考图，请在模型设置里切换。';
    message('error', reason);
    showComposerStatus('rejected', reason);
    return;
  }
  const maxCommandLength = composerLengthLimit(input, useModel, hasReferences);
  if (input.length > maxCommandLength) {
    const reason = `单条指令最多 ${maxCommandLength} 个字符（当前 ${input.length} 个），请精简后再发送。`;
    message('error', reason);
    showComposerStatus('rejected', reason);
    return;
  }
  const requestId = crypto.randomUUID();
  timedOutSubmission = undefined;
  composerPending = true;
  message('player', input || '分析参考图');
  if (!isRetry) {
    clearComposerEditor();
    clearComposerAttachments();
  }
  const initialReply = useModel ? '已收令，正在连接本机 Codex' : '正在处理指令';
  const replyBubble = createTurnMessage(initialReply, requestId);
  activeReplyBubble = replyBubble;
  showComposerStatus('accepted', initialReply);
  controls();
  // Give movement keys back to the game while the network turn is pending.
  canvas.focus({ preventScroll: true });
  try {
    const receipt = await submit(rawDraft, 'text', undefined, {
      requestId,
      references,
      replyBubble,
      alreadyLoggedPlayer: true,
    });
    if (!running) return;
    if (modelStatus.dataset.stage === 'timeout') {
      timedOutSubmission = { text: rawDraft, references };
      showComposerStatus('timeout', '模型等待超时，可点击再试');
    } else if (receipt.status === 'rejected' && useModel) {
      timedOutSubmission = { text: rawDraft, references };
      showComposerStatus('rejected', modelStatus.textContent || '真实模型未完成规划，可点击再试');
    } else if (receipt.status === 'rejected') {
      showComposerStatus('idle', '');
    } else if (receipt.status === 'committed' || receipt.status === 'answered' || receipt.status === 'clarification') {
      const modelSuffix = lastReceipt?.modelRoute?.model ? ' · Codex · ' + modelRouteLabel(lastReceipt.modelRoute) : '';
      showComposerStatus('complete', receipt.status === 'clarification'
        ? '等待你的补充' + modelSuffix
        : receipt.status === 'committed'
          ? '已完成，场景已更新' + modelSuffix
          : (modelSuffix ? '已完成' + modelSuffix : ''));
    } else if (receipt.status === 'cancelled') {
      showComposerStatus('cancelled', receipt.message.replace(/。$/u, ''));
    }
  } catch (error) {
    if (!running) return;
    const feedback = error instanceof Error ? error.message : '操作未能完成。';
    if (useModel) timedOutSubmission = { text: rawDraft, references };
    updateMessageRow(replyBubble, 'error', feedback, 'error');
    showComposerStatus('rejected', feedback);
  } finally {
    if (activeReplyBubble === replyBubble) activeReplyBubble = undefined;
    composerPending = false;
    if (running) controls();
  }
}

field.addEventListener('compositionstart', () => { composingCommand = true; });
field.addEventListener('compositionend', () => { composingCommand = false; });
field.addEventListener('keydown', event => {
  if (event.key !== 'Enter') return;
  if (event.isComposing || composingCommand || event.keyCode === 229) {
    event.preventDefault();
    return;
  }
  if (event.shiftKey) return;
  event.preventDefault();
  if (!send.disabled && !composerPending) commandForm.requestSubmit();
});
field.addEventListener('input', () => {
  resizeCommandField();
});
commandForm.addEventListener('submit', event => {
  event.preventDefault();
  if (!composingCommand) void sendFromComposer();
});
modelRetry?.addEventListener('click', () => {
  if (timedOutSubmission) void sendFromComposer(timedOutSubmission);
});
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
    if (delta > 0) reviewFrameTimes[reviewFrameCount++ % reviewFrameTimes.length] = delta;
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
    const waterChanged = driveWaterSurface();
    const fireWeatherChanged = driveFireWeatherSurface();
    if ((moved || waterChanged || fireWeatherChanged) && !worldPausedForEdit) {
      if (gameplayHost && scene) {
        const pPos = scene.position();
        const drive = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
        const steer = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
        const lift = keys.has('Space') ? 1 : (keys.has('ShiftLeft') ? -1 : 0);
        gameplayHost.syncPlayerTick(pPos, 0, { drive, steer, lift });
        syncGameplayVisualActors();
        refreshGameplayPanelOutputs();
      }
      if (!capturePreparation && !activeCapture && !reviewCaptureBusy && !constructionTurns?.active?.paint) scene.presentMotion();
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
  preloadedPrairie?.dispose();
  preloadedPrairie = undefined;
  running = false;
  startupLockAbort.abort();
  tabSessionQueue?.dispose();
  void store?.close();
  companionHost?.close();
  sceneReview?.close();
  queryPanel?.dispose();
  helpPanel?.dispose();
  unsubscribeReferenceImages?.();
  if (structureDelete.open) structureDelete.close('cancel');
  if (worldClearDialog?.open) worldClearDialog.close('cancel');
  resetInput();
  resetEpisodeDownload();
  void releaseRawEpisode().catch(() => {});
  cancelModelPlanning();
  closeConstruction(constructionTurns?.active);
  levelHost?.session.close();
  fireWeatherHost?.close();
  waterHost?.close();
  teleportHost?.close();
  persistAutonomousMotionCache();
  moduleRuntime?.dispose();
  scene?.close();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload();
});

let tabSessionQueue;
let disconnectedByPeer = false;

controls();
try {
  const worldLockName = `elsewhere-voxel-world:${worldSlot}`;
  if (typeof navigator.locks?.query === 'function') {
    void navigator.locks.query().then(snapshot => {
      if (running && worldLockState === 'idle' && snapshot.held?.some(entry => entry.name === worldLockName)) {
        worldLockState = 'queued';
        tabSessionQueue?.setStatus('queued');
        controls();
      }
    }).catch(() => {});
  }

function renderTabSessionPeers(peers) {
  if (!tabSessionsList || !tabSessionsSummary) return;
  const connectedPeers = peers.filter(p => p.status !== 'disconnected');
  const selfPeer = peers.find(p => p.isSelf);
  const otherConnected = connectedPeers.filter(p => !p.isSelf);
  const selfQueueIndex = connectedPeers.findIndex(p => p.isSelf);
  if (selfPeer?.status === 'disconnected') {
    tabSessionsSummary.textContent = `已断开 · ${connectedPeers.length} 活跃`;
  } else if (selfPeer?.status === 'queued' && selfQueueIndex >= 0) {
    tabSessionsSummary.textContent = `排队 ${selfQueueIndex + 1}/${connectedPeers.length}`;
  } else {
    tabSessionsSummary.textContent = `连接 · ${connectedPeers.length}`;
  }
  const statusLabels = { active: '活跃中', queued: '排队中', disconnected: '已断开' };
  tabSessionsList.replaceChildren(...peers.map((peer, idx) => {
    const row = document.createElement('div');
    row.className = 'tab-session-row';
    row.dataset.self = String(peer.isSelf);
    const title = document.createElement('span');
    const shortId = peer.tabId.slice(-4);
    const queuePos = connectedPeers.findIndex(p => p.tabId === peer.tabId);
    const label = peer.isSelf ? `本页 (#${shortId})` : `页面 ${idx + 1} (#${shortId})`;
    title.textContent = peer.status === 'queued' && queuePos >= 0 ? `${label} · 队列 #${queuePos + 1}` : label;
    const badge = document.createElement('span');
    badge.className = 'tab-session-badge';
    badge.dataset.status = peer.status;
    badge.textContent = statusLabels[peer.status] ?? peer.status;
    row.append(title, badge);
    return row;
  }));
  if (tabDisconnectOthers) tabDisconnectOthers.disabled = otherConnected.length === 0;
  if (tabDisconnectSelf) tabDisconnectSelf.disabled = selfPeer?.status === 'disconnected';
  if (tabDisconnectAll) tabDisconnectAll.disabled = connectedPeers.length === 0;
  if (tabReconnect) tabReconnect.hidden = selfPeer?.status !== 'disconnected';
  if (tabReconnectInline) tabReconnectInline.hidden = selfPeer?.status !== 'disconnected';
  if (tabTakeoverInline) tabTakeoverInline.hidden = selfPeer?.status !== 'queued' || otherConnected.length === 0;
}

async function handlePeerDisconnect({ scope }) {
  if (disconnectedByPeer) return;
  disconnectedByPeer = true;
  running = false;
  worldLockState = 'failed';
  startupErrorMessage = scope === 'self'
    ? '已主动断开当前页面连接。'
    : scope === 'all'
      ? '已断开全部页面连接。'
      : '其他页面已接管存档，当前页面已断开连接。';
  startupLockAbort.abort();
  tabSessionQueue?.setStatus('disconnected');
  if (tabSessionsDetails) tabSessionsDetails.open = false;
  try {
    if (scene?.consumeDynamicPropsDirty?.() || scene?.hasUnsavedDynamicProps?.()) {
      await flushFinalDynamicProps(store, scene);
    }
  } catch {}
  try { scene?.close(); } catch {}
  try { await store?.close(); } catch {}
  store = null;
  $('save-status').textContent = '已断开连接';
  $('location').textContent = startupErrorMessage + '点击「重新连接」可重新进入。';
  if (modelSwitchLocal) modelSwitchLocal.hidden = true;
  if (tabTakeoverInline) tabTakeoverInline.hidden = true;
  if (tabReconnectInline) tabReconnectInline.hidden = false;
  if (tabReconnect) tabReconnect.hidden = false;
  showComposerStatus('rejected', startupErrorMessage);
  controls();
}

document.addEventListener('pointerdown', event => {
  if (tabSessionsDetails?.open && !tabSessionsDetails.contains(event.target)) tabSessionsDetails.open = false;
});
tabSessionsDetails?.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !tabSessionsDetails.open) return;
  event.preventDefault();
  tabSessionsDetails.open = false;
});
tabDisconnectOthers?.addEventListener('click', () => {
  tabSessionQueue?.disconnectOthers();
  if (tabSessionsDetails) tabSessionsDetails.open = false;
});
tabTakeoverInline?.addEventListener('click', () => {
  tabSessionQueue?.disconnectOthers();
});
tabDisconnectSelf?.addEventListener('click', () => {
  tabSessionQueue?.disconnectSelf();
});
tabDisconnectAll?.addEventListener('click', () => {
  tabSessionQueue?.disconnectAll();
});
const reconnectPage = () => { window.location.reload(); };
tabReconnect?.addEventListener('click', reconnectPage);
tabReconnectInline?.addEventListener('click', reconnectPage);

  tabSessionQueue = createTabSessionQueue({
    slot: worldSlot,
    onPeersChanged: renderTabSessionPeers,
    onDisconnectRequested: info => { void handlePeerDisconnect(info); },
  });
  const options = { slot: worldSlot, initialState: initialWorldState(), validateState: validateWorldState };
  const openLockOptions = {
    ...options,
    signal: startupLockAbort.signal,
    lockWaitNoticeMs: 120,
    onLockWaiting() {
      if (running && worldLockState !== 'acquired') {
        worldLockState = 'queued';
        tabSessionQueue?.setStatus('queued');
        controls();
      }
    },
  };
  let createLevelHost, levelService, chunkPatchServiceId, mountReview, encodeReviewFrame, sceneEncoder;
  const manifest = await fetch('/candidate-manifest.json', { cache: 'no-store' });
  if (manifest.status === 404) {
    commandRoute.value = 'local';
    store = await openWorldStore(openLockOptions);
    worldLockState = 'acquired';
    tabSessionQueue?.setStatus('active');
    controls();
  } else {
    if (!manifest.ok) throw new Error('无法读取游戏候选信息。');
    const identity = await manifest.json();
    captureCandidate = identity.gameSha;
    captureSdkDigest = identity.sdkDigest;
    const [{ startGameModules, createPrairieStructureHost: createStructureHost, restorePrairiePlayerSpawn: restorePlayer,
      capturePrairieEditContext: captureEditContext,
      defaultStoredStructureName: nameStructure,
      encodePrairieReviewFrame, mountPrairieReview,
      bindPrairiePlayerCamera: bindPlayerCamera,
      openPrairieConstructionCapture: openConstructionCapture, bindPrairieConstructionParts: bindConstructionParts,
      buildTentativeWireframePlan, shouldShowTentativeWireframe,
      createConstructionTurnController,
      createForgeaxSceneCaptureSource, createRgbCameraSession, encodePlayerInputEpisode,
      createForgeaxAttachmentCapture, describeStableSurfaceBindings, openBrowserRawEpisode, createStoredWorldEpisodeRecorder,
      createPrairieConstructionEpisode, createPrairieLevelConversation, createPrairieLevelHost, createPrairieWaterHost,
      createPrairieTeleportHost, createPrairieTeleportEpisode, capturePlayerTeleportPlanning, createPrairieSurfaceHost,
      createPrairieFireWeatherHost, translateModelFireWeatherProposal, createGameplayRuntimeHost, gameSeed },
      { StoreService }, { PlayerInputService }, { RecipeRegistry, LggCompiler }, { CaptureService, SceneCaptureEncoder }, { RouterService }, { PlannerService },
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
      import('./src/contracts/services/planner.js'),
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
      if (!activeCapture) return;
      captureDrawTick = simTick;
      try {
        activeCapture.advance(simTick, window.elsewhereObservation.revision);
      } finally {
        captureDrawTick = undefined;
      }
    });
    storeService = moduleRuntime.read(StoreService);
    const pendingStore = storeService.openWorld(openLockOptions);
    modelSettings.hidden = false;
    if (modelQuickSettings) modelQuickSettings.hidden = false;
    localCommandRouter = moduleRuntime.read(RouterService);
    cachedPlannerService = moduleRuntime.read(PlannerService);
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
    const { AutonomousMotionService } = await import('./src/contracts/autonomous-motion.js');
    autonomousMotionService = moduleRuntime.tryRead(AutonomousMotionService);
    gameplayHost = createGameplayRuntimeHost(moduleRuntime);
    window.elsewhereGameplayHost = gameplayHost;
    window.elsewhereModelAuditLog = () => modelAuditLog.slice();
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
    createConstructionTurnControllerFn = createConstructionTurnController;
    buildTentativeWireframePlanFn = buildTentativeWireframePlan;
    shouldShowTentativeWireframeFn = shouldShowTentativeWireframe;
    levelService = moduleRuntime.read(LevelService);
    moduleRuntime.read(ChunkPatchService);
    chunkPatchServiceId = ChunkPatchService.id;
    createLevelHost = createPrairieLevelHost;
    switchLevelConversation = createPrairieLevelConversation($('messages'), field, worldSlot);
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
    canvas.width = 1280;
    canvas.height = 720;
    canvas.classList.add('capture-frame-size');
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
    // Pre-warm WebGPU/Rapier prairie scene in parallel with the Web Locks queue so takeover after
    // closing Tab 1 completes well within <= 2 s (without publishing scene or mutating world state).
    let prewarmedFrame = null;
    const pendingScene = openPrairieScene(canvas, initialWorldState()).then(async warmed => {
      try { prewarmedFrame = await warmed.renderCommitted(); } catch {}
      document.documentElement.dataset.prairiePrewarmed = '1';
      return warmed;
    });
    try {
      store = await pendingStore;
    } catch (lockError) {
      void pendingScene.then(warmed => warmed?.close()).catch(() => {});
      throw lockError;
    }
    worldLockState = 'acquired';
    tabSessionQueue?.setStatus('active');
    controls();
    const prewarmedScene = await pendingScene;
    if (store.state.levelBase) {
      prewarmedScene.close();
      prewarmedFrame = null;
      scene = await openPrairieScene();
    } else {
      scene = prewarmedScene;
      if (store.state.environmentState) scene.syncEnvironment(store.state.environmentState.current);
    }
    const isUnmodifiedPrairie = !store.state.levelBase && store.state.revision === 0 &&
      !store.state.houses.length && !store.state.structureState && !store.state.environmentState &&
      !store.state.waterState && !store.state.fireWeatherState && !store.state.surfaceState;
    if (isUnmodifiedPrairie && prewarmedFrame && prewarmedFrame.frameId > 0) {
      latestFrame = prewarmedFrame;
    }
  }
  if (!scene) scene = await openPrairieScene();
  restoreAutonomousMotionCache(store.state, worldSlot);
  const headPromise = createLevelHost && playerCamera?.resetForScene
    ? storeService.head(worldSlot)
    : Promise.resolve(null);
  await Promise.all([
    scene.apply(initialWorldState(), store.state),
    restoreActiveWater(),
    restoreActiveFireWeather(),
  ]);
  if (createLevelHost && playerCamera?.resetForScene) {
    const head = await headPromise;
    activeWriterEpoch = head.writerEpoch;
    levelHost = createLevelHost(levelService, storeService, storedStructures, options, head, chunkPatchServiceId);
    if (levelHost) {
      levelChoice.replaceChildren(...levelHost.choices.map(({ key, label }) => new Option(label, key)));
      levelChoice.value = 'prairie@1/default';
    }
  }
  if (store.state.structureState?.structures?.length) {
    await restoreActiveDynamicProps();
  }
  restorePrairiePlayerSpawn?.(moduleRuntime, scene, store.state);
  syncSurfaces(scene, store.state, surfaceStamp());
  if (!latestFrame || !(latestFrame.frameId > 0)) {
    latestFrame = await scene.renderCommitted();
  }
  refreshSurfaceTargets();
  if (queryPanel) {
    entityQuery.hidden = false;
    updateEntityView();
  }
  refreshEnvironmentControls();
  refresh();
  controls();
  if (store.listCheckpoints) void refreshCheckpoints().catch(() => {});
  mountGameplayPanelsAndLive8Ch();
  syncGameplayPanelsForLevel('prairie', 'default');
  void checkInitialModelRouteStatus();
  if (!restoreChatHistory(worldSlot)) {
    message('mimi', store.state.houses.length ? '已打开上次的草原。你可以继续修改原来的小屋。'
      : '你可以说“创造一个小屋”，再沿小路走进去。', { persist: false });
  }
  canvas.focus();
  requestAnimationFrame(animate);
  openCompanionHost();
  if (reviewService) startSceneReview(mountReview, encodeReviewFrame, sceneEncoder);
} catch (error) {
  worldLockState = 'failed';
  startupErrorMessage = error?.message || '无法打开世界存档。';
  try { scene?.close(); }
  catch (cleanupError) { console.error('清理未打开的草原场景失败', cleanupError); }
  await store?.close();
  store = null;
  $('save-status').textContent = '未打开存档';
  controls();
  message('error', startupErrorMessage);
}

async function checkInitialModelRouteStatus() {
  if (commandRoute.value !== 'codex') return;
  modelStatus.hidden = false;
  try {
    const planner = await planningService();
    const st = await planner.status();
    if (st.configured) {
      try { sessionStorage.removeItem('elsewhere:command-route'); } catch {}
      commandRoute.value = 'codex';
      modelStatus.textContent = '已就绪 · 真实模型 ' + st.model;
      if (modelConnection) modelConnection.textContent = '已就绪 · ' + st.model;
      if (modelSwitchLocal) modelSwitchLocal.hidden = true;
      if (modelQuickSwitchLocal) modelQuickSwitchLocal.hidden = true;
      void refreshModelChoices();
      return;
    }
    try {
      if (sessionStorage.getItem('elsewhere:command-route') === 'local' && !localRouteOption?.disabled) {
        commandRoute.value = 'local';
        if (modelSwitchLocal) modelSwitchLocal.hidden = true;
        if (modelQuickSwitchLocal) modelQuickSwitchLocal.hidden = true;
        modelStatus.hidden = true;
        return;
      }
    } catch {}
    const msg = '当前未连接外部 AI 模型，点「切到本地快道试玩」即可直接体验建屋与互动';
    modelStatus.textContent = msg;
    if (!selectableModels.size) {
      modelChoice.replaceChildren(new Option('未配置模型', ''));
      modelChoice.value = '';
    }
    if (modelConnection) modelConnection.textContent = msg;
    if (modelSwitchLocal) modelSwitchLocal.hidden = false;
    if (modelQuickSwitchLocal) modelQuickSwitchLocal.hidden = false;
  } catch {
    try {
      if (sessionStorage.getItem('elsewhere:command-route') === 'local' && !localRouteOption?.disabled) {
        commandRoute.value = 'local';
        if (modelSwitchLocal) modelSwitchLocal.hidden = true;
        if (modelQuickSwitchLocal) modelQuickSwitchLocal.hidden = true;
        modelStatus.hidden = true;
        return;
      }
    } catch {}
    const msg = '当前未连接外部 AI 模型，点「切到本地快道试玩」即可直接体验';
    modelStatus.textContent = msg;
    if (!selectableModels.size) {
      modelChoice.replaceChildren(new Option('未连接', ''));
      modelChoice.value = '';
    }
    if (modelConnection) modelConnection.textContent = msg;
    if (modelSwitchLocal) modelSwitchLocal.hidden = false;
    if (modelQuickSwitchLocal) modelQuickSwitchLocal.hidden = false;
  }
}

function syncGameplayVisualActors() {
  if (!gameplayHost || !scene?.syncGameplayActors) return;
  const isDedicatedMode = activeGameplayLevelId === 'combat-arena' || activeGameplayLevelId === 'robocraft-proving-ground';
  const showPrairieMechanics = Boolean($('mechanics-panel')?.open);
  scene.syncGameplayActors(isDedicatedMode || showPrairieMechanics ? gameplayHost.buildVisualActors() : []);
}

function stopAircraftView() {
  if (!scene?.setAircraftView?.(undefined)) return false;
  if (!worldPausedForEdit && !constructionTurns?.active?.paint && !capturePreparation && !activeCapture && !reviewCaptureBusy) {
    scene.presentMotion();
  }
  refresh();
  return true;
}

viewAircraft?.addEventListener('click', () => {
  if (!scene || changing || activeCapture || activeInputEpisode || capturePreparation || reviewCaptureBusy) return;
  if (!stopAircraftView()) {
    const aircraft = scene.observe().physicsInteraction?.flyingAircraft?.at(-1);
    if (!aircraft || !scene.setAircraftView?.(aircraft.id)) return;
    scene.presentMotion();
    refresh();
  }
  canvas.focus();
});

function syncGameplayPanelsForLevel(levelId, slotId) {
  if (!gameplayHost || !store) return;
  activeGameplayLevelId = levelId || 'prairie';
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
  if (mechPanel) {
    mechPanel.hidden = false;
  }
  syncGameplayVisualActors();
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

function sampleLive8ChannelTick(_simTick) {
  // Deprecated: pseudo-constant live-8ch prototype is permanently disabled for authoritative 8-channel delivery.
  activeLive8Ch = null;
}

async function finishLive8ChannelRecording(errorNote) {
  const sessionInfo = activeLive8Ch;
  activeLive8Ch = null;
  const stopBtn = $('live-8ch-stop');
  if (stopBtn) {
    stopBtn.hidden = true;
    stopBtn.disabled = true;
  }
  const tarLink = $('live-8ch-tar-download');
  const manLink = $('live-8ch-manifest-download');
  if (tarLink) tarLink.hidden = true;
  if (manLink) manLink.hidden = true;
  const deprecatedManifest = sessionInfo
    ? {
      ...(await sessionInfo.pipe.finalizeShard()).manifest,
      deprecated: true,
      nonAuthoritativePseudoConstant: true,
      authoritativePipeline: 'tools/batch/replay-world-to-webdataset.ts',
    }
    : {
      deprecated: true,
      nonAuthoritativePseudoConstant: true,
      status: 'disabled',
      authoritativePipeline: 'tools/batch/replay-world-to-webdataset.ts',
    };
  window.elsewhereLastEightChannelResult = {
    deprecated: true,
    nonAuthoritativePseudoConstant: true,
    status: 'disabled',
    reason: errorNote || LIVE_8CH_DEPRECATION_NOTICE,
    authoritativePipeline: 'tools/batch/replay-world-to-webdataset.ts',
    manifest: deprecatedManifest,
  };
  const st = $('live-8ch-status');
  if (st) st.textContent = LIVE_8CH_DEPRECATION_NOTICE;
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
  $('mechanics-panel')?.addEventListener('toggle', () => {
    syncGameplayVisualActors();
    refreshGameplayPanelOutputs();
    if (scene && !worldPausedForEdit && !constructionTurns?.active?.paint) scene.presentMotion();
  });
  $('mech-switch')?.addEventListener('click', () => {
    gameplayHost.triggerInteractiveSwitch();
    syncGameplayVisualActors();
    refreshGameplayPanelOutputs();
  });
  $('mech-ribbon')?.addEventListener('click', () => {
    gameplayHost.pluckRibbonWave(0.95);
    syncGameplayVisualActors();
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
    syncGameplayVisualActors();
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

  // Live 8-channel pseudo-constant prototype is deprecated/disabled; real 8-channel delivery uses offline replay-world-to-webdataset.ts
  const shortBtn = $('live-8ch-short-start');
  const longBtn = $('live-8ch-10min-start');
  const stopBtn = $('live-8ch-stop');
  const st = $('live-8ch-status');
  if (shortBtn) shortBtn.disabled = true;
  if (longBtn) longBtn.disabled = true;
  if (stopBtn) {
    stopBtn.hidden = true;
    stopBtn.disabled = true;
  }
  if (st) st.textContent = LIVE_8CH_DEPRECATION_NOTICE;
  window.elsewhereLastEightChannelResult = {
    deprecated: true,
    nonAuthoritativePseudoConstant: true,
    status: 'disabled',
    reason: LIVE_8CH_DEPRECATION_NOTICE,
    authoritativePipeline: 'tools/batch/replay-world-to-webdataset.ts',
    manifest: {
      deprecated: true,
      nonAuthoritativePseudoConstant: true,
      status: 'disabled',
      usagePolicy: 'internal-evaluation-only',
      legalReview: 'pending-D29',
      authoritativePipeline: 'tools/batch/replay-world-to-webdataset.ts',
    },
  };
  function rejectDeprecatedLive8Ch() {
    activeLive8Ch = null;
    if (st) st.textContent = LIVE_8CH_DEPRECATION_NOTICE;
  }
  shortBtn?.addEventListener('click', rejectDeprecatedLive8Ch);
  longBtn?.addEventListener('click', rejectDeprecatedLive8Ch);
  stopBtn?.addEventListener('click', () => { void finishLive8ChannelRecording(LIVE_8CH_DEPRECATION_NOTICE); });
}
