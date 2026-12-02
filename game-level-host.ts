import type { LevelCatalogEntry, LevelSaveSelection, LevelService, LevelSwitchHead } from './src/contracts/services/levels.ts';
import type { StoredStructureService } from './src/contracts/services/stored-structures.ts';
import type { BrowserWorldStore, OpenWorldOptions, StoreService } from './src/contracts/services/world.ts';

const prairieSelection = { id: 'prairie', revision: 1, slotId: 'default' } as const;

function choicesFor(level: LevelCatalogEntry) {
  const slots = level.id === prairieSelection.id ? ['default'] : ['A', 'B'];
  return slots.map(slotId => ({
    key: `${level.id}@${level.revision}/${slotId}`,
    label: slotId === 'default' ? level.title : `${level.title} · ${slotId} 档`,
    selection: { id: level.id, revision: level.revision, slotId },
  }));
}

export function createPrairieLevelHost(levels: LevelService, stores: StoreService, structures: StoredStructureService,
  defaults: OpenWorldOptions, head: LevelSwitchHead, chunkPatchServiceId: string) {
  if (!levels.createSession) return undefined;
  const session = levels.createSession({ selection: prairieSelection, head });
  const context = { services: new Set([chunkPatchServiceId]), materials: new Set(['stone']),
    rules: new Set<string>(), panels: new Set<string>() };
  const choices = levels.list().flatMap(choicesFor);

  async function prepare(selection: LevelSaveSelection) {
    const setup = session.prepare(selection, context);
    if (!setup.ok) throw new Error(setup.message);
    const { candidate } = setup;
    let store: BrowserWorldStore | undefined;
    try {
      let initialState = defaults.initialState;
      if (candidate.target.storageSlot !== 'prairie') {
        const prepared = structures.prepareLevelInitialState(initialState, candidate.target.level, candidate.initialTerrain);
        if (!prepared.ok) throw new Error(prepared.message);
        initialState = prepared.state;
      }
      store = await stores.openWorld({ ...defaults, slot: candidate.target.storageSlot, initialState });
      const authoritative = await store.readAuthoritativeReplayBase();
      return { store, candidate, head: authoritative.head, state: authoritative.state };
    } catch (error) {
      session.cancel(candidate);
      await store?.close();
      throw error;
    }
  }

  return { session, choices, prepare };
}
