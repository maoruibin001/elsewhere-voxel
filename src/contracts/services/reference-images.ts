import { defineService } from '../kernel.ts';

export interface ReferenceImagesService {
  /** The image group cannot be submitted while preparation is pending or has a blocking error. */
  readonly blocked: boolean;
  /** A detached list of the prepared blobs for this submission. Later changes leave this list valid. */
  read(): readonly Blob[];
  /** Marks the submitted group as reusable. The next added image starts a new group. */
  markSubmitted(): void;
  /** Observes changes to the group or its submission readiness. Returns an unsubscribe callback. */
  subscribe(listener: () => void): () => void;
}

export const ReferenceImagesService = defineService<ReferenceImagesService>('reference-images@1');
