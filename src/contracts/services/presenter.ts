import type { LggPlan } from '../command.ts';
import { defineService } from '../kernel.ts';
import type { Aabb } from '../world.ts';

export type ConstructionPhase = 'preview' | 'building' | 'completed' | 'cancelled';

export interface ConstructionTiming {
  /** Absolute kernel tick immediately after opening the presentation. */
  readonly firstTick: number;
  /** Positive length of the coarse preview in 60 Hz fixed steps. */
  readonly previewTicks: number;
  /** Positive duration for a module to grow in 60 Hz fixed steps. */
  readonly moduleTicks: number;
  /** Staged follows dependencies. Together waits for every module and starts them on one tick. */
  readonly mode: 'staged' | 'together';
}

export interface ConstructionModuleView {
  readonly moduleId: string;
  readonly bounds: Aabb;
  readonly startTick: number | null;
  readonly finishTick: number | null;
  readonly progress: number;
}

export interface ConstructionHandle {
  readonly planId: string;
  /** Immutable, in the host-provided presentation coordinate space. */
  readonly bounds: Aabb;
  /** Live views in plan declaration order. Copy their scalars when archiving evidence. */
  readonly modules: readonly ConstructionModuleView[];
  readonly phase: ConstructionPhase;
  /** Most recent processed growth tick. */
  readonly tick: number;
  readonly skipped: boolean;
  readonly admissionStarted: boolean;
  /** Marks prepared preview data for a member of this plan. An unknown ID throws RangeError. */
  markReady(moduleId: string): boolean;
  /** Requests an end to visual growth at an eligible step with the required data ready. */
  requestSkip(): boolean;
  /** Cancellation takes priority over skip and blocks admission until it is processed. */
  requestCancel(): boolean;
  /** One-time permission for the host's admit phase, after completion and with no pending cancellation. */
  beginAdmission(): boolean;
}

export interface PresenterService {
  /** Opens a bounded presentation. The service advances it in the kernel's 60 Hz growth phase. */
  open(plan: LggPlan, timing: ConstructionTiming): ConstructionHandle;
  /** Removes this handle from the presentation schedule. */
  close(handle: ConstructionHandle): boolean;
}

export const PresenterService = defineService<PresenterService>('presenter@1');

export interface ReceiptBannerMeta {
  readonly routeLabel?: string;
  readonly latencyMs?: number;
  readonly worldRevision?: number;
  readonly detailText?: string;
}

export interface ReceiptBannerProjection {
  readonly theme: 'dark';
  readonly requestId: string;
  readonly stageLabel: string;
  readonly stagesCompleted: readonly ('received' | 'bounds' | 'growing' | 'committed' | 'observed')[];
  readonly showEscSkipHint: boolean;
  readonly clarificationQuestion: string | null;
}

export interface ReceiptBannerService {
  show(receipt: import('../command.ts').CommandReceipt, meta?: ReceiptBannerMeta): ReceiptBannerProjection;
  clear(): void;
  readLast(): (ReceiptBannerProjection & { readonly meta?: ReceiptBannerMeta }) | null;
}

export const ReceiptBannerService = defineService<ReceiptBannerService>('receipt-banner@1');
