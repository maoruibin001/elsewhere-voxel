import { defineService } from '../kernel.ts';
import type { ModelImageInput } from './planner.ts';

export interface ReferenceImagesService {
  /** Selects the in-memory image group for this durable storage slot. Issued submission snapshots stay scoped to their request. */
  switchSlot?(slot: string): void;
  /** The image group cannot be submitted while preparation is pending or has a blocking error. */
  readonly blocked: boolean;
  /** A detached list of the prepared blobs for this submission. Later changes leave this list valid. */
  read(): readonly Blob[];
  /** Interprets only the user's submitted text. Missing or unclear creative authorization stays in analyze mode. */
  modeFor?(input: string): ModelImageInput['mode'];
  /** Marks the submitted group as reusable. The next added image starts a new group. */
  markSubmitted(): void;
  /** Observes changes to the group or its submission readiness. Returns an unsubscribe callback. */
  subscribe(listener: () => void): () => void;
}

export const ReferenceImagesService = defineService<ReferenceImagesService>('reference-images@1');
