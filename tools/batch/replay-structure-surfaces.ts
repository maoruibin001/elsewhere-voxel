import { rawMetadataLimit, type RawEpisodeIdMap } from '../../src/capture/raw-episode-format.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';
import type { WorldRenderTimelineInput } from './replay-world-timeline.ts';
import { hasReplayStructureLayer } from './replay-level-base.ts';

const kinds = ['instance', 'part', 'semantic'] as const;

/** Only active journal snapshots can contribute structure surfaces to rendered frames. */
export function structureReplayStates(episode: WorldRenderTimelineInput): readonly BrowserWorldState[] {
  const states: BrowserWorldState[] = [];
  if (hasReplayStructureLayer(episode.initialState.world)) states.push(episode.initialState.world);
  for (const edit of episode.transactions) {
    if (edit.kind === 'commit' && 'state' in edit.payload && edit.payload.state.structureState !== undefined) {
      states.push(edit.payload.state);
    }
  }
  return states;
}

/** Freeze an episode-wide lookup before the first shard. Removed or occluded surfaces keep their IDs. */
export function mergeReplaySurfaceMaps(maps: readonly RawEpisodeIdMap[]): RawEpisodeIdMap {
  const merged = { instance: {}, part: {}, semantic: {} } as Record<keyof RawEpisodeIdMap, Record<number, string>>;
  for (const kind of kinds) {
    const byName = new Map<string, number>();
    for (const map of maps) {
      for (const [index, name] of Object.entries(map[kind])) {
        const id = Number(index);
        if (!Number.isSafeInteger(id) || id < 1 || id > 0xffffffff || String(id) !== index ||
            typeof name !== 'string' || !name.trim() || name.length > 256 || name.includes('\0')) {
          throw new Error(`Invalid replay ${kind} ID registration`);
        }
        const registeredName = merged[kind][id];
        const registeredId = byName.get(name);
        if ((registeredName !== undefined && registeredName !== name) || (registeredId !== undefined && registeredId !== id)) {
          throw new Error(`Conflicting replay ${kind} ID registration`);
        }
        merged[kind][id] = name;
        byName.set(name, id);
      }
    }
    Object.freeze(merged[kind]);
  }
  if (new TextEncoder().encode(JSON.stringify(merged)).byteLength > rawMetadataLimit) throw new Error('Replay ID map exceeds the archive metadata limit');
  return Object.freeze(merged);
}

export function verifyReplaySurfaceMap(archive: RawEpisodeIdMap, active: RawEpisodeIdMap, allowSubset: boolean): void {
  for (const kind of kinds) {
    const expected = archive[kind];
    const actual = Object.entries(active[kind]);
    if ((!allowSubset && Object.keys(expected).length !== actual.length) ||
        actual.some(([id, name]) => !Object.hasOwn(expected, id) || expected[Number(id)] !== name)) {
      throw new Error(`World replay changed the episode's ${kind} ID map`);
    }
  }
}
