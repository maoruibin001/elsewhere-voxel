import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import type { RawCaptureReceipt, RawStructurePreparationReceipt } from '../../src/capture/raw-episode-format.ts';
import type { WorldRenderTimelineInput } from './replay-world-timeline.ts';

export type StructureTransition = Pick<RawStructurePreparationReceipt, 'admittedTick' | 'requestId' | 'transitionRevision'>;
export type StagedPreparationFrame = RawCaptureReceipt & Pick<StructureTransition, 'transitionRevision'>;

export function isStructureTransition(before: BrowserWorldState, after: BrowserWorldState): boolean {
  return before.structureState !== undefined || after.structureState !== undefined;
}

export function structureReplayTransitions(episode: WorldRenderTimelineInput): ReadonlyMap<number, StructureTransition> {
  const transitions = new Map<number, StructureTransition>();
  let before = episode.initialState.world;
  for (const edit of episode.transactions) {
    if (edit.kind !== 'commit' || !('state' in edit.payload)) continue;
    const after = edit.payload.state;
    if (isStructureTransition(before, after)) {
      if (transitions.has(edit.worldRevision)) throw new Error(`Repeated structure transition revision ${edit.worldRevision}`);
      transitions.set(edit.worldRevision, { transitionRevision: edit.worldRevision, admittedTick: edit.admittedTick, requestId: edit.requestId });
    }
    before = after;
  }
  return transitions;
}

function validReceipt(receipt: RawCaptureReceipt): boolean {
  return Number.isSafeInteger(receipt.frameId) && receipt.frameId > 0 && Number.isSafeInteger(receipt.deviceGeneration) &&
    receipt.deviceGeneration >= 0 && Number.isSafeInteger(receipt.graphGeneration) && receipt.graphGeneration >= 0;
}

export function noteStructurePreparation(frame: StagedPreparationFrame, context: StructureTransition | undefined): RawStructurePreparationReceipt {
  if (!context || !validReceipt(frame) || frame.transitionRevision !== context.transitionRevision) {
    throw new Error('Structure preparation frame has no matching active durable transition');
  }
  return { frameId: frame.frameId, deviceGeneration: frame.deviceGeneration, graphGeneration: frame.graphGeneration, ...context };
}

/** Preparations before pre-roll can be separated by existing renderer warmups. */
export function checkInitialStructurePreparations(proofs: readonly RawStructurePreparationReceipt[], preRoll: RawCaptureReceipt,
  initialTick: number, initialRevision: number): void {
  let lastFrameId = 0;
  for (const proof of proofs) {
    if (!proof || !validReceipt(proof) || proof.frameId <= lastFrameId || proof.frameId >= preRoll.frameId ||
        proof.deviceGeneration !== preRoll.deviceGeneration || proof.admittedTick !== initialTick ||
        proof.transitionRevision !== initialRevision || proof.requestId !== null) {
      throw new Error('Invalid initial structure preparation frame');
    }
    lastFrameId = proof.frameId;
  }
}

/** Account for every renderer receipt between scheduled samples without changing the simulation clock. */
export function checkStructurePreparationGap(previous: RawCaptureReceipt, previousTick: number,
  next: RawCaptureReceipt | undefined, nextTick: number, proofs: readonly RawStructurePreparationReceipt[],
  transitions?: ReadonlyMap<number, StructureTransition>): void {
  let frameId = previous.frameId;
  let lastRevision = -1;
  let lastAdmittedTick = previousTick;
  for (const proof of proofs) {
    const expected = proof && transitions?.get(proof.transitionRevision);
    if (!proof || !validReceipt(proof) || proof.frameId !== ++frameId || proof.deviceGeneration !== previous.deviceGeneration ||
        !expected || expected.requestId !== proof.requestId || expected.admittedTick !== proof.admittedTick ||
        proof.admittedTick <= previousTick || proof.admittedTick > nextTick || proof.admittedTick < lastAdmittedTick ||
        proof.transitionRevision < lastRevision) {
      throw new Error('Unmatched, duplicate, or out-of-order structure preparation frame');
    }
    lastRevision = proof.transitionRevision;
    lastAdmittedTick = proof.admittedTick;
  }
  if (next && (next.frameId !== frameId + 1 || next.deviceGeneration !== previous.deviceGeneration)) {
    throw new Error('Unexpected intervening renderer draw or changed device between scheduled captures');
  }
}
