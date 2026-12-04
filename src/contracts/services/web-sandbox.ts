import { defineService } from '../kernel.ts';
import type { Aabb, MaterialId, Vec3 } from '../world.ts';

export type WebScenarioId = 'prairie' | 'red-cliff' | 'flood-lab' | 'flood-town';

export interface RtsCameraFraming {
  readonly pitchDegrees: number;
  readonly yawDegrees: number;
  readonly distanceMeters: number;
  readonly fovDegrees: number;
  readonly focusX: number;
  readonly focusZ: number;
  readonly cityWideOverview: boolean;
}

export interface WebScenarioEnding {
  readonly scenarioId: WebScenarioId;
  readonly outcome: 'safe' | 'breached' | 'protected-by-levee' | 'extinguished' | 'spread';
  readonly floodedLandmarks: readonly string[];
  readonly dryLandmarks: readonly string[];
  readonly peakWaterDepthMeters: number;
  readonly worldRevision: number;
}

export interface WebActionLogEntry {
  readonly simTick: number;
  readonly actor: 'player' | 'world';
  readonly action: string;
  readonly worldRevision: number;
  readonly details: Readonly<Record<string, string | number | boolean>>;
}

export interface CounterfactualBranchReceipt {
  readonly branchId: string;
  readonly baseRevision: number;
  readonly previewOutcome: WebScenarioEnding;
  readonly committedToMainWorld: boolean;
}

/** Legacy Web levels & controlled sandbox primitives (`WB-01..16`). */
export interface WebSandboxService {
  /** `WB-01..05`: Scenario catalog (`prairie`, `red-cliff`, `flood-lab`, `flood-town`) & S1 RTS camera framing. */
  selectScenario(scenarioId: WebScenarioId, slotId?: string): {
    readonly scenarioId: WebScenarioId;
    readonly slotId: string;
    readonly camera: RtsCameraFraming;
    readonly landmarks: readonly { readonly id: string; readonly positionMeters: Vec3 }[];
    readonly worldRevision: number;
  };
  setOverviewMode(cityWide: boolean): RtsCameraFraming;

  /** `WB-02..04`: Apply scenario preset (`storm`, `undo`, `build-levee`, `raise-tower`, `seal-gap`) & evaluate ending. */
  applyScenarioPreset(presetId: string): WebScenarioEnding;

  /** `WB-06`: Paired A/B checkpoints & busy-turn rejection guard. */
  saveScenarioCheckpoint(label: 'A' | 'B', turnBusy?: boolean): { readonly ok: boolean; readonly reason?: 'TURN_BUSY' | 'DUPLICATE' };
  restoreScenarioCheckpoint(label: 'A' | 'B', turnBusy?: boolean): { readonly ok: boolean; readonly worldRevision?: number; readonly reason?: 'TURN_BUSY' | 'NOT_FOUND' };

  /** `WB-07`: Separate library-asset mount sandbox vs ordinary snapshot. */
  mountScenarioAsset(assetId: string, socketId: string): { readonly ok: boolean; readonly mountedCount: number };
  detachScenarioAsset(socketId: string): boolean;

  /** `WB-08`: Clean 3D HUD-free recording state & JSONL player-vs-world action log. */
  startRecording(): void;
  stopRecording(): { readonly hudHidden: true; readonly webmHeaderBytes: Uint8Array; readonly jsonlLines: readonly string[]; readonly entries: readonly WebActionLogEntry[] };

  /** `WB-09`: Web chat fast-path & offline-MIMI fallback status. */
  submitWebChat(text: string, online?: boolean): { readonly mode: 'fast-path' | 'offline-notice'; readonly applied: boolean; readonly message: string };

  /** `WB-10..15`: Controlled sandbox primitives (materials, links/nav, force-fields, hydro-thermal, barrage/swarm, anchored script). */
  runControlledPrimitive(
    primitive: 'material-def' | 'nav-link' | 'force-field' | 'hydro-thermal' | 'barrage-swarm' | 'anchored-script',
    params: Readonly<Record<string, string | number | boolean>>,
  ): { readonly ok: boolean; readonly applicable: boolean; readonly events: readonly string[]; readonly bounds?: Aabb; readonly material?: MaterialId };

  /** `WB-16`: Counterfactual branch preview isolated from the main world until committed. */
  previewCounterfactual(presetId: string): CounterfactualBranchReceipt;
  commitCounterfactual(branchId: string): { readonly ok: boolean; readonly worldRevision: number };
  cancelCounterfactual(branchId: string): boolean;
}

export const WebSandboxService = defineService<WebSandboxService>('web-sandbox@1');
