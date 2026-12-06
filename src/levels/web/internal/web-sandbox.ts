// @deterministic
import type { LevelDef } from '../../../contracts/services/levels.ts';
import type {
  CounterfactualBranchReceipt, RtsCameraFraming, WebActionLogEntry,
  WebScenarioEnding, WebScenarioId, WebSandboxService,
} from '../../../contracts/services/web-sandbox.ts';
import type { Vec3 } from '../../../contracts/world.ts';
import { muxDeterministicWebmVp8, type Vp8VisualFrameKey, type WebmFrameSpec } from './webm-vp8-muxer.ts';

/** Exact S1 RTS camera framings from `docs/parity/scene-map.md` (`kernel/src/scenarios/index.mjs`). */
export const S1_FRAMINGS: Readonly<Record<WebScenarioId, Omit<RtsCameraFraming, 'cityWideOverview'>>> = {
  prairie: { pitchDegrees: 40, yawDegrees: 0, distanceMeters: 150, fovDegrees: 42, focusX: 0, focusZ: 6 },
  'red-cliff': { pitchDegrees: 24, yawDegrees: 8, distanceMeters: 168, fovDegrees: 42, focusX: 0, focusZ: -8 },
  'flood-lab': { pitchDegrees: 36, yawDegrees: 0, distanceMeters: 175, fovDegrees: 42, focusX: 0, focusZ: 76 },
  'flood-town': { pitchDegrees: 32, yawDegrees: 3, distanceMeters: 156, fovDegrees: 42, focusX: -5, focusZ: -8 },
};

const SCENARIO_LANDMARKS: Readonly<Record<WebScenarioId, readonly { readonly id: string; readonly positionMeters: Vec3 }[]>> = {
  prairie: [
    { id: 'prairie-spawn', positionMeters: [0.125, 0, 6.5] },
    { id: 'courtyard-well', positionMeters: [8, 0, -4] },
  ],
  'red-cliff': [
    { id: 'fleet-camp', positionMeters: [-12, 2, -16] },
    { id: 'wind-altar', positionMeters: [14, 4, 4] },
    { id: 'south-granary', positionMeters: [0, 2, 12] },
  ],
  'flood-lab': [
    { id: 'upper-reservoir', positionMeters: [0, 6, 40] },
    { id: 'main-levee-gate', positionMeters: [0, 3, 76] },
    { id: 'lowland-instrument', positionMeters: [0, 0, 108] },
  ],
  'flood-town': [
    { id: 'west-market', positionMeters: [-18, 1, -6] },
    { id: 'central-plaza', positionMeters: [-5, 1.5, -8] },
    { id: 'bell-tower', positionMeters: [8, 6, -12] },
  ],
};

export const extraWebLevels: readonly LevelDef[] = [
  {
    schemaVersion: 1,
    id: 'red-cliff',
    revision: 1,
    title: '赤壁风火场',
    requires: [],
    rules: [],
    panels: ['web-rts'],
    spawn: { origin: [0, 2, -8], yawQuarter: 0 },
    setup: [
      { type: 'fillBox', aabb: { min: [-96, -4, -96], max: [96, 0, 96] }, materialId: 'stone' },
      { type: 'fillBox', aabb: { min: [-64, 0, -80], max: [64, 2, -32] }, materialId: 'water' },
      { type: 'fillBox', aabb: { min: [-32, 0, -24], max: [32, 6, 16] }, materialId: 'wood' },
    ],
  },
  {
    schemaVersion: 1,
    id: 'flood-lab',
    revision: 1,
    title: '洪水试验槽',
    requires: [],
    rules: [],
    panels: ['web-rts'],
    spawn: { origin: [0, 4, 76], yawQuarter: 0 },
    setup: [
      { type: 'fillBox', aabb: { min: [-48, -4, 0], max: [48, 0, 256] }, materialId: 'stone' },
      { type: 'fillBox', aabb: { min: [-40, 0, 16], max: [40, 16, 64] }, materialId: 'water' },
      { type: 'fillBox', aabb: { min: [-40, 0, 140], max: [40, 8, 148] }, materialId: 'limestone' },
    ],
  },
  {
    schemaVersion: 1,
    id: 'flood-town',
    revision: 1,
    title: '防洪街区',
    requires: [],
    rules: [],
    panels: ['web-rts'],
    spawn: { origin: [-5, 0, -7.5], yawQuarter: 0 },
    setup: [
      { type: 'fillBox', aabb: { min: [-96, -4, -96], max: [96, 0, 96] }, materialId: 'stone' },
      { type: 'fillBox', aabb: { min: [-72, 0, -24], max: [-36, 10, 12] }, materialId: 'plaster' },
      { type: 'fillBox', aabb: { min: [16, 0, -48], max: [40, 24, -24] }, materialId: 'brick' },
    ],
  },
];

interface ScenarioSlotState {
  worldRevision: number;
  lastPreset: string;
  checkpoints: Map<'A' | 'B', { worldRevision: number; lastPreset: string }>;
  mountedAssets: Map<string, string>;
}

export function createWebSandboxService(): {
  readonly service: WebSandboxService;
  tick(simTick: number): void;
} {
  let currentScenario: WebScenarioId = 'prairie';
  let currentSlot = 'default';
  let cityWideOverview = false;
  let simTick = 0;
  let recording = false;
  let recordingStartTick = 0;
  const actionLog: WebActionLogEntry[] = [];
  const recordedFrames: WebmFrameSpec[] = [];
  const slots = new Map<string, ScenarioSlotState>();
  const counterfactuals = new Map<string, CounterfactualBranchReceipt & { readonly presetId: string }>();
  let nextBranchSeq = 1;


  function currentVisualKey(): Vp8VisualFrameKey {
    const st = currentState();
    if (currentScenario === 'red-cliff') {
      if (st.lastPreset === 'storm' || st.lastPreset === 'undo') return 'redcliff_storm';
      if (st.lastPreset !== 'baseline') return 'redcliff_fire';
      return 'redcliff_calm';
    }
    if (currentScenario === 'flood-lab' || currentScenario === 'flood-town') {
      if (st.lastPreset === 'build-levee' || st.lastPreset === 'seal-gap' || st.lastPreset === 'raise-tower') {
        return 'flood_levee';
      }
      if (st.lastPreset === 'storm') return 'flood_breach';
      return 'flood_dry';
    }
    return 'prairie';
  }

  function sampleRecordingFrame(overrideKey?: Vp8VisualFrameKey): void {
    if (!recording) return;
    const elapsedTicks = Math.max(0, simTick - recordingStartTick);
    const timestampMs = Math.round((elapsedTicks * 1000) / 60);
    const prev = recordedFrames[recordedFrames.length - 1];
    const visualKey = overrideKey ?? currentVisualKey();
    if (!prev || timestampMs >= prev.timestampMs + 33 || prev.visualKey !== visualKey) {
      recordedFrames.push({
        timestampMs: prev && timestampMs <= prev.timestampMs ? prev.timestampMs + 33 : timestampMs,
        visualKey,
      });
    }
  }

  function slotKey(scenario: WebScenarioId, slot: string): string {
    return `${scenario}::${slot}`;
  }

  function currentState(): ScenarioSlotState {
    const key = slotKey(currentScenario, currentSlot);
    let st = slots.get(key);
    if (!st) {
      st = { worldRevision: 0, lastPreset: 'baseline', checkpoints: new Map(), mountedAssets: new Map() };
      slots.set(key, st);
    }
    return st;
  }

  function cameraFor(scenario: WebScenarioId, cityWide: boolean): RtsCameraFraming {
    const base = S1_FRAMINGS[scenario];
    return {
      pitchDegrees: cityWide ? 60 : base.pitchDegrees,
      yawDegrees: base.yawDegrees,
      distanceMeters: cityWide ? Math.round(base.distanceMeters * 1.35 * 100) / 100 : base.distanceMeters,
      fovDegrees: base.fovDegrees,
      focusX: base.focusX,
      focusZ: base.focusZ,
      cityWideOverview: cityWide,
    };
  }

  function computeEnding(scenario: WebScenarioId, presetId: string, revision: number): WebScenarioEnding {
    const landmarks = SCENARIO_LANDMARKS[scenario].map((l) => l.id);
    if (scenario === 'red-cliff') {
      if (presetId === 'storm' || presetId === 'undo') {
        return {
          scenarioId: scenario,
          outcome: 'extinguished',
          floodedLandmarks: [],
          dryLandmarks: landmarks,
          peakWaterDepthMeters: 0.15,
          worldRevision: revision,
        };
      }
      return {
        scenarioId: scenario,
        outcome: 'spread',
        floodedLandmarks: [],
        dryLandmarks: landmarks,
        peakWaterDepthMeters: 0,
        worldRevision: revision,
      };
    }
    if (scenario === 'flood-lab') {
      if (presetId === 'build-levee' || presetId === 'seal-gap') {
        return {
          scenarioId: scenario,
          outcome: 'protected-by-levee',
          floodedLandmarks: ['upper-reservoir'],
          dryLandmarks: ['main-levee-gate', 'lowland-instrument'],
          peakWaterDepthMeters: 1.8,
          worldRevision: revision,
        };
      }
      return {
        scenarioId: scenario,
        outcome: 'breached',
        floodedLandmarks: ['upper-reservoir', 'main-levee-gate', 'lowland-instrument'],
        dryLandmarks: [],
        peakWaterDepthMeters: 3.4,
        worldRevision: revision,
      };
    }
    if (scenario === 'flood-town') {
      if (presetId === 'raise-tower' || presetId === 'seal-gap' || presetId === 'build-levee') {
        return {
          scenarioId: scenario,
          outcome: 'protected-by-levee',
          floodedLandmarks: [],
          dryLandmarks: landmarks,
          peakWaterDepthMeters: 0.6,
          worldRevision: revision,
        };
      }
      return {
        scenarioId: scenario,
        outcome: 'breached',
        floodedLandmarks: ['west-market', 'central-plaza'],
        dryLandmarks: ['bell-tower'],
        peakWaterDepthMeters: 2.75,
        worldRevision: revision,
      };
    }
    return {
      scenarioId: scenario,
      outcome: 'safe',
      floodedLandmarks: [],
      dryLandmarks: landmarks,
      peakWaterDepthMeters: 0,
      worldRevision: revision,
    };
  }

  function recordAction(actor: 'player' | 'world', action: string, details: Readonly<Record<string, string | number | boolean>>): void {
    if (!recording) return;
    actionLog.push({
      simTick,
      actor,
      action,
      worldRevision: currentState().worldRevision,
      details,
    });
    const override = action === 'restoreCheckpoint'
      ? (details.label === 'A' ? 'branch_a' : details.label === 'B' ? 'branch_b' : undefined)
      : undefined;
    sampleRecordingFrame(override);
  }

  const anchoredScripts = new Map<string, string>();

  const service: WebSandboxService = {
    selectScenario(scenarioId, slotId = 'default') {
      currentScenario = scenarioId;
      currentSlot = slotId;
      cityWideOverview = false;
      const st = currentState();
      recordAction('player', 'selectScenario', { scenarioId, slotId });
      return {
        scenarioId,
        slotId,
        camera: cameraFor(scenarioId, false),
        landmarks: SCENARIO_LANDMARKS[scenarioId],
        worldRevision: st.worldRevision,
      };
    },

    setOverviewMode(cityWide) {
      cityWideOverview = cityWide;
      recordAction('player', 'setOverviewMode', { cityWide });
      return cameraFor(currentScenario, cityWideOverview);
    },

    applyScenarioPreset(presetId) {
      const st = currentState();
      if (presetId === 'undo') {
        st.lastPreset = 'undo';
        st.worldRevision++;
      } else {
        st.lastPreset = presetId;
        st.worldRevision++;
      }
      const ending = computeEnding(currentScenario, st.lastPreset, st.worldRevision);
      recordAction('player', 'applyPreset', { presetId });
      recordAction('world', 'endingEvaluated', { outcome: ending.outcome, peakDepth: ending.peakWaterDepthMeters });
      return ending;
    },

    saveScenarioCheckpoint(label, turnBusy = false) {
      if (turnBusy) return { ok: false, reason: 'TURN_BUSY' };
      const st = currentState();
      if (st.checkpoints.has(label)) return { ok: false, reason: 'DUPLICATE' };
      st.checkpoints.set(label, { worldRevision: st.worldRevision, lastPreset: st.lastPreset });
      recordAction('player', 'saveCheckpoint', { label });
      return { ok: true };
    },

    restoreScenarioCheckpoint(label, turnBusy = false) {
      if (turnBusy) return { ok: false, reason: 'TURN_BUSY' };
      const st = currentState();
      const cp = st.checkpoints.get(label);
      if (!cp) return { ok: false, reason: 'NOT_FOUND' };
      st.lastPreset = cp.lastPreset;
      st.worldRevision++;
      recordAction('player', 'restoreCheckpoint', { label, worldRevision: st.worldRevision });
      return { ok: true, worldRevision: st.worldRevision };
    },

    mountScenarioAsset(assetId, socketId) {
      if (!assetId.trim() || !socketId.trim()) return { ok: false, mountedCount: currentState().mountedAssets.size };
      const st = currentState();
      // Library asset mounts stay isolated from ordinary terrain revision until explicitly detached/restored (`WB-07`)
      st.mountedAssets.set(socketId, assetId);
      recordAction('player', 'mountAsset', { assetId, socketId });
      return { ok: true, mountedCount: st.mountedAssets.size };
    },

    detachScenarioAsset(socketId) {
      const removed = currentState().mountedAssets.delete(socketId);
      if (removed) recordAction('player', 'detachAsset', { socketId });
      return removed;
    },

    startRecording() {
      recording = true;
      recordingStartTick = simTick;
      actionLog.length = 0;
      recordedFrames.length = 0;
      recordAction('world', 'recordingStarted', { scenarioId: currentScenario, slotId: currentSlot });
    },

    stopRecording() {
      recordAction('world', 'recordingStopped', { scenarioId: currentScenario, slotId: currentSlot });
      const elapsedMs = Math.max(100, Math.round((Math.max(0, simTick - recordingStartTick) * 1000) / 60));
      if (recordedFrames.length < Math.max(3, Math.floor(elapsedMs / 34))) {
        const baseKey = currentVisualKey();
        const sortedTransitions = recordedFrames.map((f) => [f.timestampMs, f.visualKey] as const);
        recordedFrames.length = 0;
        let activeKey: Vp8VisualFrameKey = sortedTransitions[0]?.[1] ?? baseKey;
        const totalFrames = Math.max(3, Math.round((elapsedMs * 30) / 1000));
        for (let i = 0; i < totalFrames; i++) {
          const ms = Math.round((i * 1000) / 30);
          for (const [tMs, k] of sortedTransitions) {
            if (tMs <= ms) activeKey = k;
          }
          recordedFrames.push({ timestampMs: ms, visualKey: sortedTransitions.length ? activeKey : baseKey });
        }
      }
      recording = false;
      const entries = actionLog.slice();
      const webmBytes = muxDeterministicWebmVp8(recordedFrames, elapsedMs);
      return {
        hudHidden: true,
        webmHeaderBytes: webmBytes,
        jsonlLines: entries.map((e) => JSON.stringify(e)),
        entries,
      };
    },

    submitWebChat(text, online = false) {
      const normalized = text.normalize('NFKC').trim();
      if (/筑堤|封口|levee/u.test(normalized)) {
        this.applyScenarioPreset('build-levee');
        return { mode: 'fast-path', applied: true, message: '已在本地快道执行筑堤防洪。' };
      }
      if (/高塔|筑塔|tower/u.test(normalized)) {
        this.applyScenarioPreset('raise-tower');
        return { mode: 'fast-path', applied: true, message: '已在本地快道升起防洪高塔。' };
      }
      if (/暴雨|停火|storm/u.test(normalized)) {
        this.applyScenarioPreset('storm');
        return { mode: 'fast-path', applied: true, message: '已在本地快道降下暴雨。' };
      }
      if (!online) {
        return {
          mode: 'offline-notice',
          applied: false,
          message: '当前未连接在线 MIMI 会话，仅支持本地快道预设与沙盒指令（零写入）。',
        };
      }
      this.applyScenarioPreset('custom-online');
      return { mode: 'fast-path', applied: true, message: '已执行会话指令。' };
    },

    runControlledPrimitive(primitive, params) {
      switch (primitive) {
        case 'material-def': {
          const mat = String(params.material ?? 'stone');
          const flammable = mat === 'wood' || mat === 'grass' || mat === 'fabric';
          return {
            ok: true,
            applicable: true,
            events: [`material.defined:${mat}`, `flammable:${flammable}`],
            material: mat,
          };
        }
        case 'nav-link': {
          const connected = params.blocked !== true;
          return {
            ok: true,
            applicable: true,
            events: [connected ? 'nav.link.reachable' : 'nav.link.blocked'],
            bounds: { min: [-4, 0, -4], max: [4, 3, 4] },
          };
        }
        case 'force-field': {
          return {
            ok: true,
            applicable: true,
            events: ['force-field.activated', `strength:${Number(params.strength ?? 10)}`],
            bounds: { min: [-8, 0, -8], max: [8, 6, 8] },
          };
        }
        case 'hydro-thermal': {
          // `WB-13`: River continuous medium vs flood cellular grid applicability distinction!
          const medium = String(params.medium ?? 'flood-grid');
          const isRiverContinuous = medium === 'river-continuum';
          if (isRiverContinuous && currentScenario === 'flood-town') {
            return {
              ok: true,
              applicable: false,
              events: ['hydro-thermal.not-applicable:river-continuum-on-discrete-flood-grid'],
            };
          }
          return {
            ok: true,
            applicable: true,
            events: [`hydro-thermal.applied:${medium}`],
          };
        }
        case 'barrage-swarm': {
          const count = Math.max(1, Math.min(64, Number(params.count ?? 12)));
          return {
            ok: true,
            applicable: true,
            events: [`barrage.spawned:${count}`, 'swarm.settled'],
          };
        }
        case 'anchored-script': {
          const anchorId = String(params.anchorId ?? 'anchor-1');
          if (params.undo === true) {
            anchoredScripts.delete(anchorId);
            return { ok: true, applicable: true, events: [`anchor.detached:${anchorId}`] };
          }
          anchoredScripts.set(anchorId, String(params.script ?? 'pulse'));
          return { ok: true, applicable: true, events: [`anchor.attached:${anchorId}`] };
        }
      }
    },

    previewCounterfactual(presetId) {
      const st = currentState();
      const branchId = `cf-${currentScenario}-${nextBranchSeq++}`;
      // Main world revision MUST stay untouched during preview (`WB-16`)
      const previewOutcome = computeEnding(currentScenario, presetId, st.worldRevision);
      const receipt = {
        branchId,
        baseRevision: st.worldRevision,
        previewOutcome,
        committedToMainWorld: false,
        presetId,
      };
      counterfactuals.set(branchId, receipt);
      return {
        branchId: receipt.branchId,
        baseRevision: receipt.baseRevision,
        previewOutcome: receipt.previewOutcome,
        committedToMainWorld: false,
      };
    },

    commitCounterfactual(branchId) {
      const branch = counterfactuals.get(branchId);
      const st = currentState();
      if (!branch || branch.baseRevision !== st.worldRevision) {
        return { ok: false, worldRevision: st.worldRevision };
      }
      counterfactuals.delete(branchId);
      st.lastPreset = branch.presetId;
      st.worldRevision++;
      recordAction('player', 'commitCounterfactual', { branchId, worldRevision: st.worldRevision });
      return { ok: true, worldRevision: st.worldRevision };
    },

    cancelCounterfactual(branchId) {
      return counterfactuals.delete(branchId);
    },
  };

  return {
    service,
    tick(nextTick: number) {
      simTick = nextTick;
      if (recording && ((simTick - recordingStartTick) % 2 === 0)) sampleRecordingFrame();
    },
  };
}
