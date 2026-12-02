import type { WorldOp } from '../../src/contracts/command.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import type { Pose } from '../../src/contracts/world.ts';
import type { WorldRenderTimelineInput } from './replay-world-timeline.ts';

/** The W archive extension is absent from older frozen stage type declarations. */
export interface ReplayLevelBase {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly revision: number;
  readonly spawn: Pose;
  readonly ops: readonly Extract<WorldOp, { type: 'fillBox' }>[];
}

export function replayLevelBase(state: BrowserWorldState): ReplayLevelBase | undefined {
  const level = (state as BrowserWorldState & { readonly levelBase?: ReplayLevelBase }).levelBase;
  if (level !== undefined && (!level || level.schemaVersion !== 1 || typeof level.id !== 'string' || !level.id ||
      !Number.isSafeInteger(level.revision) || level.revision < 1 || !Array.isArray(level.ops) ||
      !Array.isArray(level.spawn?.origin) || level.spawn.origin.length !== 3 || !level.spawn.origin.every(Number.isFinite) ||
      ![0, 1, 2, 3].includes(level.spawn.yawQuarter))) throw new Error('Invalid stored level base for offline replay');
  return level;
}

export function hasReplayStructureLayer(state: BrowserWorldState): boolean {
  return state.structureState !== undefined || replayLevelBase(state) !== undefined;
}

function canonicalLevel(level: ReplayLevelBase | undefined) {
  return JSON.stringify(level, (_, value) => value && typeof value === 'object' && !Array.isArray(value) ?
    Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

/** One episode stays in its original world slot. The staged C service validates terrain operations. */
export function verifyReplaySingleLevel(episode: WorldRenderTimelineInput): ReplayLevelBase | undefined {
  const level = replayLevelBase(episode.initialState.world);
  const expected = canonicalLevel(level);
  const matches = (state: BrowserWorldState) => canonicalLevel(replayLevelBase(state)) === expected;
  if (episode.initialState.checkpoints.some(record => !matches(record.state)) || episode.transactions.some(record =>
    record.kind === 'commit' && 'state' in record.payload && !matches(record.payload.state))) {
    throw new Error('Offline replay requires one immutable level base throughout the episode');
  }
  return level;
}
