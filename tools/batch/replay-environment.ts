import type { BrowserWorldState, StoredEditReceipt } from '../../src/contracts/services/world.ts';
import type { EnvironmentState } from '../../src/contracts/world.ts';
import type { WorldRenderTimelineInput } from './replay-world-timeline.ts';

interface EnvironmentScene {
  syncEnvironment?(environment: EnvironmentState | undefined): void;
}

const resetReceipts = new Set(['apply-environment', 'undo-environment', 'restore-checkpoint', 'undo-checkpoint-restore']);

/** Only the initial state and applied durable commits can change the rendered environment. */
export function replayUsesEnvironment(episode: WorldRenderTimelineInput): boolean {
  return episode.initialState.world.environmentState !== undefined || episode.transactions.some(edit =>
    edit.kind === 'commit' && 'state' in edit.payload && edit.payload.state.environmentState !== undefined);
}

export function syncReplayEnvironment(scene: EnvironmentScene, before: BrowserWorldState | undefined,
  after: BrowserWorldState, receipt?: StoredEditReceipt): void {
  const previous = before?.environmentState?.current;
  const current = after.environmentState?.current;
  const reset = receipt?.type !== undefined && resetReceipts.has(receipt.type);
  if (!reset && JSON.stringify(previous) === JSON.stringify(current)) return;
  if (!scene.syncEnvironment) throw new Error('The frozen scene lacks committed environment synchronization');
  // Undefined deliberately releases the staged scene's binding and restores its own native defaults.
  scene.syncEnvironment(current);
}
