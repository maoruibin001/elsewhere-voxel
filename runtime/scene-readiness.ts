export type WorldLockState = 'idle' | 'queued' | 'acquired' | 'failed';

export interface SceneReadinessSnapshot {
  readonly running: boolean;
  readonly hasStore: boolean;
  readonly hasScene: boolean;
  readonly hasFirstFrame: boolean;
  readonly changing: boolean;
  readonly switchingLevel: boolean;
  readonly composerPending: boolean;
  readonly reviewCaptureBusy: boolean;
  readonly referenceImagesBlocked: boolean;
  readonly route: string;
  readonly modelSelectionNeeded: boolean;
  readonly lockState?: WorldLockState;
  readonly startupError?: string | null;
}

export type ReadinessBlockReason = 'CLOSED' | 'OCCUPIED' | 'FAILED' | 'SWITCHING_LEVEL' | 'ENTERING_SCENE' | 'BUSY';

export type ReadinessGuardResult =
  | { readonly ready: true }
  | { readonly ready: false; readonly reason: ReadinessBlockReason; readonly message: string };

export interface UiReadinessState {
  readonly sceneReady: boolean;
  readonly fieldDisabled: boolean;
  readonly sendDisabled: boolean;
  readonly commandRouteDisabled: boolean;
  readonly worldActionsDisabled: boolean;
  readonly startupStatusMessage: string;
}

export interface PublishedWorldScope {
  readonly slot: string;
  readonly writerEpoch: number;
  readonly worldRevision: number;
}

export interface PublishedWorldScopeInput {
  readonly running: boolean;
  readonly hasStore: boolean;
  readonly hasScene: boolean;
  readonly hasFirstFrame: boolean;
  readonly slot: string;
  readonly writerEpoch: number | undefined;
  readonly worldRevision: number | undefined;
}

/**
 * Internal authoritative identity of the currently published world (store + scene + first frame + epoch).
 * Intentionally independent of `switchingLevel` so post-publish readback (`updateEntityView`,
 * `companionHost.publish`) immediately observes the newly published slot while player/companion
 * submission remains gated by `evaluateReadinessGuard`.
 */
export function readPublishedWorldScope(input: PublishedWorldScopeInput): PublishedWorldScope | null {
  if (!input.running || !input.hasStore || !input.hasScene || !input.hasFirstFrame ||
      !input.slot || input.writerEpoch === undefined || input.worldRevision === undefined) {
    return null;
  }
  return {
    slot: input.slot,
    writerEpoch: input.writerEpoch,
    worldRevision: input.worldRevision,
  };
}

/**
 * True only when the active world store, native 3D scene, and at least one real presented
 * frame (`frameId > 0`) are live and no level/slot switch is in flight.
 */
export function isSceneReady(snapshot: SceneReadinessSnapshot): boolean {
  return snapshot.running &&
    snapshot.lockState !== 'queued' &&
    snapshot.lockState !== 'failed' &&
    !snapshot.startupError &&
    snapshot.hasStore &&
    snapshot.hasScene &&
    snapshot.hasFirstFrame &&
    !snapshot.switchingLevel;
}

/**
 * Shared readiness guard for every command submission entry point (composer form/button,
 * keyboard Enter, retry/reposition, voice, and companion replay/submit).
 */
export function evaluateReadinessGuard(
  snapshot: SceneReadinessSnapshot,
  origin: 'text' | 'voice' | 'companion' = 'text',
): ReadinessGuardResult {
  if (!snapshot.running) {
    return { ready: false, reason: 'CLOSED', message: '当前页面正在关闭，请刷新后再试。' };
  }
  if (snapshot.lockState === 'failed' || snapshot.startupError) {
    return {
      ready: false,
      reason: 'FAILED',
      message: snapshot.startupError || '无法打开草原存档，请刷新页面后重试。',
    };
  }
  if (snapshot.lockState === 'queued') {
    return {
      ready: false,
      reason: 'OCCUPIED',
      message: '已有其他标签页正在使用此草原存档，正在排队等待接管；关闭原标签页后将自动进入。',
    };
  }
  if (snapshot.switchingLevel) {
    return { ready: false, reason: 'SWITCHING_LEVEL', message: '正在切换存档，请等场景就绪后再发送。' };
  }
  if (!snapshot.hasStore || !snapshot.hasScene || !snapshot.hasFirstFrame) {
    return { ready: false, reason: 'ENTERING_SCENE', message: '正在进入草原，请等画面就绪后再发送。' };
  }
  if (snapshot.changing || snapshot.reviewCaptureBusy || (origin === 'text' && snapshot.referenceImagesBlocked)) {
    return { ready: false, reason: 'BUSY', message: '当前游戏正在处理操作，请稍后重试。' };
  }
  return { ready: true };
}

/**
 * Derives UI control disabled states and startup readiness copy from a single snapshot so
 * unrelated catalog refreshes or settings toggles before the first real frame can never
 * prematurely enable Send, while keeping legitimate settings/route selection usable.
 */
export function evaluateUiReadiness(snapshot: SceneReadinessSnapshot): UiReadinessState {
  const sceneReady = isSceneReady(snapshot);
  const fieldDisabled = !sceneReady || snapshot.changing || snapshot.composerPending;
  const sendDisabled = fieldDisabled || snapshot.reviewCaptureBusy || snapshot.referenceImagesBlocked ||
    (snapshot.route === 'codex' && snapshot.modelSelectionNeeded);
  const commandRouteDisabled = !snapshot.hasStore || snapshot.changing || snapshot.switchingLevel;
  const worldActionsDisabled = !sceneReady || snapshot.changing;
  const startupStatusMessage = !snapshot.running
    ? ''
    : (snapshot.lockState === 'failed' || snapshot.startupError)
      ? (snapshot.startupError || '进入草原失败，请刷新重试。')
      : snapshot.lockState === 'queued'
        ? '已有其他标签页打开此草原，正在排队等待（关闭原标签页后将自动进入）…'
        : snapshot.switchingLevel
          ? '正在切换存档，请稍候…'
          : !sceneReady
            ? '正在进入草原，请稍候…'
            : '';

  return {
    sceneReady,
    fieldDisabled,
    sendDisabled,
    commandRouteDisabled,
    worldActionsDisabled,
    startupStatusMessage,
  };
}
