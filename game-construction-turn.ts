import type { LggModule, LggPlan } from './src/contracts/command.ts';
import type {
  ConstructionPresentationRun, ConstructionPresentationSegmentKind,
} from './src/contracts/construction-presentation.ts';
import type { ConstructionHandle, PresenterService } from './src/contracts/services/presenter.ts';
import type { ModelStructurePreview, ModelStructurePreviewModule } from './src/contracts/services/stored-structures.ts';
import type { Aabb, Vec3 } from './src/contracts/world.ts';
import {
  DEFAULT_CONSTRUCTION_PREVIEW_TICKS,
  inspectConstructionProjectionMatch,
  planConstructionPresentationTiming,
  resolveStreamedModulePreviewBoxes,
  verifyCompiledStructureClearance,
  type ConstructionProjectionMismatchReason,
} from './game-construction-host.ts';

export interface ConstructionPreviewLease {
  setModuleBoxes(moduleId: string, occupiedLocalCells: readonly Aabb[]): void;
  sync(): boolean;
  close(): void;
}

export interface ConstructionEpisodeRecorderPort {
  open(
    requestId: string,
    anchorMeters: Vec3,
    handle: ConstructionHandle,
    startTick: number,
    kind?: ConstructionPresentationSegmentKind,
  ): void;
  rebind(
    anchorMeters: Vec3,
    handle: ConstructionHandle,
    kind?: ConstructionPresentationSegmentKind,
  ): void;
  setGeometry(geometry: NonNullable<ConstructionPresentationRun['geometry']>): void;
  close(outcome: ConstructionPresentationRun['outcome']): void;
}

export interface ActiveConstructionTurn {
  readonly turnEpoch: number;
  readonly requestId: string;
  segmentKind: ConstructionPresentationSegmentKind;
  planId: string;
  plan: LggPlan;
  anchorMeters: Vec3;
  handle: ConstructionHandle;
  lease: ConstructionPreviewLease;
  firstDraw: Promise<number | null>;
  confirmCoarse: (tick: number | null) => void;
  recording?: unknown;
  dirty: boolean;
  drawnPhase: ConstructionHandle['phase'] | undefined;
  paint: Promise<void> | undefined;
  pendingRebind?: Promise<unknown>;
  error: Error | undefined;
  outcome: ConstructionPresentationRun['outcome'] | undefined;
  coarseConfirmed: boolean;
  wasSkipped: boolean;
  reboundAuthoritative: boolean;
  readonly pendingReadyIds: string[];
  readonly streamedModuleIds: Set<string>;
  totalModules: number;
  nativeLease?: ConstructionPreviewLease;
  nativeParts?: unknown;
  nativeActive?: boolean;
  captureGeometry?: readonly ModelStructurePreviewModule[];
  captureInProgress?: boolean;
}

export interface ConstructionTurnUiUpdate {
  readonly controlsVisible: boolean;
  readonly skipDisabled: boolean;
  readonly cancelDisabled: boolean;
  readonly statusText: string;
  readonly segmentKind?: ConstructionPresentationSegmentKind;
  readonly composerStage?: 'preview' | 'building' | 'saving' | 'cancelling' | 'cancelled' | 'rejected' | 'done';
  readonly composerText?: string;
}

export interface ConstructionTurnControllerPorts {
  readonly presenter: () => PresenterService | undefined;
  readonly openVisualLease: (handle: ConstructionHandle, anchorMeters: Vec3) => ConstructionPreviewLease | undefined;
  readonly getSimTick: () => number;
  readonly getActiveEpisode: () => unknown;
  readonly noteEpisode: (recording: unknown, action: (recorder: ConstructionEpisodeRecorderPort) => void) => void;
  readonly hasActiveEpisodeConstruction: (recording: unknown) => boolean;
  readonly onUi: (update: ConstructionTurnUiUpdate) => void;
  readonly endNativeCapture: (turn: ActiveConstructionTurn) => void;
  readonly previewTicks?: number;
}

export type AuthoritativeRebindResult =
  | {
      readonly ok: true;
      readonly turn: ActiveConstructionTurn;
      readonly rebound: boolean;
      readonly mismatchReason?: ConstructionProjectionMismatchReason;
    }
  | {
      readonly ok: false;
      readonly cancelled: true;
      readonly reason: string;
    };

function snapAnchorMeters(anchor: { readonly x: number; readonly y?: number; readonly z: number }): Vec3 {
  const snap = (value: number) => (Math.round(value / 0.25) || 0) * 0.25;
  return [snap(anchor.x), snap(anchor.y ?? 0), snap(anchor.z)];
}

/**
 * Single-owner state machine for the Planning -> Preview -> Authoritative Rebind -> Admission -> Recording thin chain.
 * Replaces scattered earlyConstruction / activeConstruction closures and dead coordinator objects.
 */
export function createConstructionTurnController(ports: ConstructionTurnControllerPorts) {
  const previewTicks = ports.previewTicks ?? DEFAULT_CONSTRUCTION_PREVIEW_TICKS;
  let active: ActiveConstructionTurn | undefined;
  let nextTurnEpoch = 0;
  const terminalRequests = new Map<string, ConstructionPresentationRun['outcome']['kind']>();

  function isTurnCancelled(turn: ActiveConstructionTurn | undefined): boolean {
    return Boolean(turn && (turn.handle.phase === 'cancelled' || turn.outcome?.kind === 'cancelled'));
  }

  function openHandleAndLease(
    plan: LggPlan,
    anchorMeters: Vec3,
    wasSkipped: boolean,
  ): { readonly handle: ConstructionHandle; readonly lease: ConstructionPreviewLease; readonly firstTick: number } {
    const presenter = ports.presenter();
    if (!presenter) throw new Error('PresenterService is unavailable');
    const firstTick = ports.getSimTick() + 1;
    const timing = planConstructionPresentationTiming(plan, firstTick, previewTicks);
    const handle = presenter.open(plan, timing);
    if (wasSkipped) handle.requestSkip();
    try {
      const lease = ports.openVisualLease(handle, anchorMeters);
      if (!lease) throw new Error('Construction preview renderer is unavailable');
      return { handle, lease, firstTick };
    } catch (error) {
      presenter.close(handle);
      throw error;
    }
  }

  function openTurn(
    requestId: string,
    plan: LggPlan,
    anchor: { readonly x: number; readonly y?: number; readonly z: number },
    kind: ConstructionPresentationSegmentKind = 'authoritative',
  ): ActiveConstructionTurn {
    if (terminalRequests.has(requestId)) {
      throw new Error('Cannot reopen a terminally settled construction turn');
    }
    if (active) {
      throw new Error('Another construction turn is already active');
    }
    const anchorMeters = snapAnchorMeters(anchor);
    const { handle, lease, firstTick } = openHandleAndLease(plan, anchorMeters, false);
    let confirmCoarse!: (tick: number | null) => void;
    const firstDraw = new Promise<number | null>(resolve => { confirmCoarse = resolve; });
    const recording = ports.getActiveEpisode();
    try {
      // Always record from tick 1 whenever an episode is open — never suppress early coarse frames.
      ports.noteEpisode(recording, recorder => recorder.open(requestId, anchorMeters, handle, firstTick, kind));
    } catch (error) {
      try { lease.close(); } finally { ports.presenter()?.close(handle); }
      throw error;
    }
    const turn: ActiveConstructionTurn = {
      turnEpoch: ++nextTurnEpoch,
      requestId,
      segmentKind: kind,
      planId: plan.planId,
      plan,
      anchorMeters,
      handle,
      lease,
      firstDraw,
      confirmCoarse,
      recording,
      dirty: true,
      drawnPhase: undefined,
      paint: undefined,
      error: undefined,
      outcome: undefined,
      coarseConfirmed: false,
      wasSkipped: false,
      reboundAuthoritative: kind === 'authoritative',
      pendingReadyIds: [],
      streamedModuleIds: new Set(),
      totalModules: plan.modules.length,
    };
    active = turn;
    if (kind === 'tentative') {
      ports.onUi({
        controlsVisible: true,
        skipDisabled: true,
        cancelDisabled: false,
        statusText: '暂定施工范围（等待模型轮廓）',
        segmentKind: 'tentative',
        composerStage: 'preview',
        composerText: '已显示暂定线框，正在等待模型轮廓',
      });
    } else {
      ports.onUi({
        controlsVisible: true,
        skipDisabled: false,
        cancelDisabled: false,
        statusText: '正在绘制施工范围。',
        segmentKind: kind,
        composerStage: 'preview',
        composerText: '正在绘制施工范围',
      });
    }
    return turn;
  }

  function acceptStreamedModule(requestId: string, readyModule: LggModule, fullCaptureProfile = false): boolean {
    const turn = active;
    if (!turn || turn.requestId !== requestId || isTurnCancelled(turn) || turn.reboundAuthoritative ||
        turn.segmentKind === 'tentative' ||
        fullCaptureProfile || ports.hasActiveEpisodeConstruction(turn.recording) ||
        ports.hasActiveEpisodeConstruction(ports.getActiveEpisode())) {
      return false;
    }
    const coarseMod = turn.plan.modules.find(item => item.moduleId === readyModule.moduleId);
    if (!coarseMod || turn.streamedModuleIds.has(readyModule.moduleId)) return false;
    const boxes = resolveStreamedModulePreviewBoxes(coarseMod.bounds, readyModule);
    turn.lease.setModuleBoxes(readyModule.moduleId, boxes);
    turn.streamedModuleIds.add(readyModule.moduleId);
    if (turn.coarseConfirmed) {
      turn.handle.markReady(readyModule.moduleId);
    } else {
      turn.pendingReadyIds.push(readyModule.moduleId);
    }
    turn.dirty = true;
    return true;
  }

  function markCoarseDrawn(turn: ActiveConstructionTurn, simTick: number): void {
    if (active !== turn || isTurnCancelled(turn)) return;
    if (!turn.coarseConfirmed) {
      turn.coarseConfirmed = true;
      turn.confirmCoarse(simTick);
      if (turn.pendingReadyIds.length > 0) {
        const queued = turn.pendingReadyIds.splice(0);
        for (const moduleId of queued) {
          if (turn.handle.phase !== 'cancelled') turn.handle.markReady(moduleId);
        }
        turn.dirty = true;
      }
    }
  }

  async function rebindSegmentInternal(
    turn: ActiveConstructionTurn,
    nextPlan: LggPlan,
    nextAnchorMeters: Vec3,
    kind: ConstructionPresentationSegmentKind,
    mismatchReason?: ConstructionProjectionMismatchReason,
  ): Promise<AuthoritativeRebindResult> {
    if (turn.paint) await turn.paint;
    if (active !== turn || isTurnCancelled(turn)) {
      return { ok: false, cancelled: true, reason: turn.outcome?.kind === 'cancelled' ? turn.outcome.reason : '玩家取消建造。' };
    }

    const preservedSkip = Boolean(turn.wasSkipped || turn.handle.skipped);
    const oldHandle = turn.handle;
    const oldLease = turn.lease;
    const oldConfirm = turn.confirmCoarse;
    const presenter = ports.presenter();
    if (!presenter) throw new Error('PresenterService is unavailable');
    const firstTick = ports.getSimTick() + 1;
    const timing = planConstructionPresentationTiming(nextPlan, firstTick, previewTicks);
    ports.endNativeCapture(turn);
    try { oldLease.close(); } finally { presenter.close(oldHandle); }
    oldConfirm(null);

    const newHandle = presenter.open(nextPlan, timing);
    if (preservedSkip) newHandle.requestSkip();

    try {
      ports.noteEpisode(turn.recording, recorder => recorder.rebind(nextAnchorMeters, newHandle, kind));
    } catch (error) {
      presenter.close(newHandle);
      throw error;
    }

    let newLease: ConstructionPreviewLease | undefined;
    try {
      newLease = ports.openVisualLease(newHandle, nextAnchorMeters);
      if (!newLease) throw new Error('Construction preview renderer is unavailable');
    } catch (error) {
      presenter.close(newHandle);
      throw error;
    }

    let nextConfirm!: (tick: number | null) => void;
    const nextFirstDraw = new Promise<number | null>(resolve => { nextConfirm = resolve; });
    turn.segmentKind = kind;
    turn.planId = nextPlan.planId;
    turn.plan = nextPlan;
    turn.anchorMeters = nextAnchorMeters;
    turn.handle = newHandle;
    turn.lease = newLease;
    turn.firstDraw = nextFirstDraw;
    turn.confirmCoarse = nextConfirm;
    turn.dirty = true;
    turn.drawnPhase = undefined;
    turn.coarseConfirmed = false;
    turn.wasSkipped = preservedSkip;
    turn.reboundAuthoritative = kind === 'authoritative';
    turn.pendingReadyIds.length = 0;
    turn.streamedModuleIds.clear();
    turn.totalModules = nextPlan.modules.length;

    ports.onUi(kind === 'authoritative'
      ? {
          controlsVisible: true,
          skipDisabled: preservedSkip,
          cancelDisabled: false,
          statusText: '正在同步最终施工几何。',
          segmentKind: 'authoritative',
          composerStage: 'preview',
          composerText: '正在同步最终施工几何',
        }
      : {
          controlsVisible: true,
          skipDisabled: preservedSkip,
          cancelDisabled: false,
          statusText: '正在绘制施工范围。',
          segmentKind: 'early-coarse',
          composerStage: 'preview',
          composerText: '已收到模型轮廓，正在绘制施工范围',
        });

    return { ok: true, turn, rebound: true, ...(mismatchReason ? { mismatchReason } : {}) };
  }

  /**
   * Opens or atomically rebinds a D4 tentative turn to an early-coarse model outline under the same requestId.
   * Preserves segment[0] (tentative) immutably and starts segment[1] (early-coarse) with zero tick gaps.
   */
  async function rebindEarlyCoarse(
    requestId: string,
    coarsePlan: LggPlan,
    anchor: { readonly x: number; readonly y?: number; readonly z: number },
  ): Promise<AuthoritativeRebindResult> {
    if (terminalRequests.has(requestId)) {
      return { ok: false, cancelled: true, reason: '玩家取消建造。' };
    }
    const turn = active;
    if (!turn) {
      const opened = openTurn(requestId, coarsePlan, anchor, 'early-coarse');
      return { ok: true, turn: opened, rebound: false };
    }
    if (turn.requestId !== requestId) {
      throw new Error('Construction turn requestId mismatch during early-coarse rebind');
    }
    if (isTurnCancelled(turn)) {
      return { ok: false, cancelled: true, reason: turn.outcome?.kind === 'cancelled' ? turn.outcome.reason : '玩家取消建造。' };
    }
    if (turn.segmentKind !== 'tentative') {
      return { ok: true, turn, rebound: false };
    }
    const anchorMeters = snapAnchorMeters(anchor);
    const pending = rebindSegmentInternal(turn, coarsePlan, anchorMeters, 'early-coarse');
    turn.pendingRebind = pending;
    try {
      return await pending;
    } finally {
      if (turn.pendingRebind === pending) turn.pendingRebind = undefined;
    }
  }

  /**
   * Reuses or atomically rebinds the active turn to the single authoritative placement bundle.
   * Preserves tick-1 pre-rebind anchor/bounds/modules in the episode recorder with zero tick gaps.
   */
  async function bindAuthoritativePreview(
    requestId: string,
    preview: ModelStructurePreview,
  ): Promise<AuthoritativeRebindResult> {
    if (terminalRequests.has(requestId)) {
      return { ok: false, cancelled: true, reason: '玩家取消建造。' };
    }
    let turn = active;
    if (turn?.pendingRebind) {
      await turn.pendingRebind;
      turn = active;
    }
    if (terminalRequests.has(requestId)) {
      return { ok: false, cancelled: true, reason: '玩家取消建造。' };
    }
    if (turn && turn.requestId !== requestId) {
      throw new Error('Construction turn requestId mismatch during authoritative bind');
    }
    if (!turn) {
      turn = openTurn(requestId, preview.plan, {
        x: preview.anchorMeters[0], y: preview.anchorMeters[1], z: preview.anchorMeters[2],
      }, 'authoritative');
      return { ok: true, turn, rebound: false };
    }
    if (isTurnCancelled(turn)) {
      return { ok: false, cancelled: true, reason: turn.outcome?.kind === 'cancelled' ? turn.outcome.reason : '玩家取消建造。' };
    }

    const match = inspectConstructionProjectionMatch({
      planId: turn.handle.planId,
      bounds: turn.handle.bounds,
      modules: turn.handle.modules.map((mod, idx) => ({
        moduleId: mod.moduleId,
        bounds: mod.bounds,
        dependsOn: turn!.plan.modules[idx]?.dependsOn,
      })),
      anchorMeters: turn.anchorMeters,
    }, preview.plan, preview.anchorMeters);

    const mustUpgradeSegmentKind =
      turn.segmentKind === 'tentative' ||
      (turn.segmentKind !== 'authoritative' && ports.hasActiveEpisodeConstruction(turn.recording));

    if (match.matches && !mustUpgradeSegmentKind) {
      turn.segmentKind = 'authoritative';
      turn.reboundAuthoritative = true;
      return { ok: true, turn, rebound: false };
    }

    const authAnchor: Vec3 = [preview.anchorMeters[0], preview.anchorMeters[1], preview.anchorMeters[2]];
    return rebindSegmentInternal(turn, preview.plan, authAnchor, 'authoritative', match.matches ? undefined : match.reason);
  }

  function requestSkip(requestId?: string): boolean {
    const turn = active;
    if (!turn || (requestId && turn.requestId !== requestId)) return false;
    if (!turn.handle.requestSkip()) return false;
    turn.wasSkipped = true;
    ports.onUi({
      controlsVisible: true,
      skipDisabled: true,
      cancelDisabled: false,
      statusText: '正在跳过施工演出。',
    });
    return true;
  }

  function requestCancel(reason: string, requestId?: string): boolean {
    const turn = active;
    if (!turn || (requestId && turn.requestId !== requestId)) return false;
    turn.outcome = { kind: 'cancelled', reason };
    const cancelled = turn.handle.requestCancel();
    ports.onUi({
      controlsVisible: true,
      skipDisabled: true,
      cancelDisabled: true,
      statusText: '正在取消建造。',
      composerStage: 'cancelling',
      composerText: '正在取消建造',
    });
    return cancelled || turn.handle.phase === 'cancelled';
  }

  /**
   * Guaranteed terminal cleanup for commit, cancel, or failure.
   * Always resets UI controls/status so stale banners never linger, closes leases & recorder cleanly,
   * and returns whether the host must force scene.renderCommitted() + refresh() to clear preview visuals.
   */
  function terminate(
    turnOrUndefined: ActiveConstructionTurn | undefined,
    explicitOutcome?: ConstructionPresentationRun['outcome'],
  ): { readonly closed: boolean; readonly needsRedraw: boolean; readonly outcome?: ConstructionPresentationRun['outcome'] } {
    const turn = turnOrUndefined ?? active;
    if (!turn || active !== turn) {
      return { closed: false, needsRedraw: false };
    }
    const outcome = explicitOutcome ?? turn.outcome ?? { kind: 'failed', reason: '施工未提交。' };
    turn.outcome = outcome;
    active = undefined;
    nextTurnEpoch++;
    terminalRequests.set(turn.requestId, outcome.kind);

    ports.endNativeCapture(turn);
    turn.confirmCoarse(null);

    let recorderError: unknown;
    try {
      ports.noteEpisode(turn.recording, recorder => recorder.close(outcome));
    } catch (error) {
      recorderError = error;
    }
    try {
      turn.lease.close();
    } finally {
      ports.presenter()?.close(turn.handle);
    }

    const composerStage = outcome.kind === 'committed'
      ? 'done'
      : outcome.kind === 'cancelled' ? 'cancelled' : 'rejected';
    const composerText = outcome.kind === 'committed'
      ? '结构已经建好'
      : outcome.kind === 'cancelled' ? '已取消建造' : '施工未完成';
    ports.onUi({
      controlsVisible: false,
      skipDisabled: true,
      cancelDisabled: true,
      statusText: '',
      composerStage,
      composerText,
    });

    if (recorderError) throw recorderError;
    return { closed: true, needsRedraw: outcome.kind !== 'committed', outcome };
  }

  return {
    get active(): ActiveConstructionTurn | undefined { return active; },
    get turnEpoch(): number { return nextTurnEpoch; },
    isCancelled: isTurnCancelled,
    isTerminal(requestId: string): boolean { return terminalRequests.has(requestId); },
    openTurn,
    rebindEarlyCoarse,
    acceptStreamedModule,
    markCoarseDrawn,
    bindAuthoritativePreview,
    verifyAdmissionClearance: verifyCompiledStructureClearance,
    requestSkip,
    requestCancel,
    terminate,
  };
}
