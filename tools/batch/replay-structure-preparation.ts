import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import type { RawCaptureReceipt, RawMaterialPreparationReceipt, RawStructurePreparationReceipt } from '../../src/capture/raw-episode-format.ts';
import type { WorldRenderTimelineInput } from './replay-world-timeline.ts';

export type StructureTransition = Pick<RawStructurePreparationReceipt, 'admittedTick' | 'requestId' | 'transitionRevision'>;
export type StagedPreparationFrame = RawCaptureReceipt & Pick<StructureTransition, 'transitionRevision'>;
export type MaterialTransition = Pick<RawMaterialPreparationReceipt, 'admittedTick' | 'requestId' | 'transitionRevision'>;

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

export function noteMaterialPreparation(frame: Omit<RawCaptureReceipt, 'graphGeneration'> &
  { graphGeneration?: number; presentation: RawMaterialPreparationReceipt['presentation'] },
  context: MaterialTransition): RawMaterialPreparationReceipt {
  const { frameId, deviceGeneration, graphGeneration, presentation } = frame;
  if (graphGeneration === undefined) throw new Error('Material preparation draw omitted native graph identity');
  const proof = { frameId, deviceGeneration, graphGeneration, presentation, ...context };
  if (!validReceipt(proof) || (presentation !== 'pending' && presentation !== 'ready')) {
    throw new Error('Material preparation draw omitted native receipt identity');
  }
  return proof;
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
  transitions?: ReadonlyMap<number, StructureTransition>, materials?: {
    proofs: readonly RawMaterialPreparationReceipt[]; transitions: ReadonlyMap<number, MaterialTransition>;
  }): void {
  if (!proofs.length && !materials?.proofs.length) {
    if (next && (next.frameId !== previous.frameId + 1 || next.deviceGeneration !== previous.deviceGeneration)) {
      throw new Error('Unexpected intervening renderer draw or changed device between scheduled captures');
    }
    return;
  }
  if (materials?.proofs.length) {
    for (const list of [proofs, materials.proofs]) {
      if (list.some((proof, index) => !proof || (index > 0 && proof.frameId <= list[index - 1]!.frameId))) {
        throw new Error('Duplicate or out-of-order preparation receipts within one draw source');
      }
    }
    for (const [index, proof] of materials.proofs.entries()) {
      const following = materials.proofs[index + 1];
      if ((proof.presentation !== 'pending' && proof.presentation !== 'ready') ||
          (following?.transitionRevision !== proof.transitionRevision && proof.presentation !== 'ready')) {
        throw new Error('A native material preparation must end in a ready draw');
      }
    }
  }
  const ordered = proofs.map(proof => ({ proof, expected: proof && transitions?.get(proof.transitionRevision), material: false }));
  if (materials?.proofs.length) {
    for (const proof of materials.proofs) {
      ordered.push({ proof, expected: materials.transitions.get(proof.transitionRevision), material: true });
    }
    ordered.sort((a, b) => a.proof.frameId - b.proof.frameId);
  }
  let frameId = previous.frameId;
  let lastRevision = -1;
  let lastAdmittedTick = previousTick;
  for (const { proof, expected, material } of ordered) {
    if (!proof || !validReceipt(proof) || proof.frameId !== ++frameId || proof.deviceGeneration !== previous.deviceGeneration ||
        !expected || expected.requestId !== proof.requestId || expected.admittedTick !== proof.admittedTick ||
        proof.admittedTick <= previousTick || proof.admittedTick > nextTick || proof.admittedTick < lastAdmittedTick ||
        proof.transitionRevision < lastRevision) {
      throw new Error('Unmatched, duplicate, or out-of-order ' + (material ? 'material' : 'structure') + ' preparation frame');
    }
    lastRevision = proof.transitionRevision;
    lastAdmittedTick = proof.admittedTick;
  }
  if (next && (next.frameId !== frameId + 1 || next.deviceGeneration !== previous.deviceGeneration)) {
    throw new Error('Unexpected intervening renderer draw or changed device between scheduled captures');
  }
}
