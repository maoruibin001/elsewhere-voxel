import type { LevelCatalogEntry, LevelSaveSelection, LevelService, LevelSwitchHead } from './src/contracts/services/levels.ts';
import type { StoredStructureService } from './src/contracts/services/stored-structures.ts';
import type { BrowserWorldStore, OpenWorldOptions, StoreService } from './src/contracts/services/world.ts';
import { mechanicsDemoLevelId, mechanicsDemoSlotId } from './game-mechanics-demo.ts';

const prairieSelection = { id: 'prairie', revision: 1, slotId: 'default' } as const;

const ALL_LEVEL_MATERIALS = [
  'stone', 'limestone', 'brick', 'wood', 'metal', 'plaster', 'water',
  'clay', 'bronze', 'brass', 'sandstone', 'terracotta', 'slate', 'steel',
  'glass', 'grass', 'soil', 'concrete', 'armor', 'emissive', 'fabric',
  'blue-stone', 'blue-glass',
] as const;

const ALL_LEVEL_PANELS = [
  'arena-hud', 'robocraft-hud', 'web-rts', 'mechanics-hud',
] as const;

function choicesFor(level: LevelCatalogEntry) {
  const slots = level.id === prairieSelection.id ? ['default']
    : level.id === mechanicsDemoLevelId ? ['A', 'B', mechanicsDemoSlotId] : ['A', 'B'];
  return slots.map(slotId => ({
    key: `${level.id}@${level.revision}/${slotId}`,
    label: slotId === 'default' ? level.title :
      slotId === mechanicsDemoSlotId ? `${level.title} · 机关与动态测试` : `${level.title} · ${slotId} 档`,
    selection: { id: level.id, revision: level.revision, slotId },
  }));
}

export function createPrairieLevelHost(
  levels: LevelService,
  stores: StoreService,
  structures: StoredStructureService,
  defaults: OpenWorldOptions,
  head: LevelSwitchHead,
  chunkPatchServiceId: string,
  extraServiceIds: readonly string[] = [
    'arena@1', 'robocraft@1', 'web-sandbox@1', 'behavior@1', 'dynamics@1', 'rules@1',
  ],
) {
  if (!levels.createSession) return undefined;
  const session = levels.createSession({ selection: prairieSelection, head });
  const context = {
    services: new Set([chunkPatchServiceId, ...extraServiceIds]),
    materials: new Set<string>(ALL_LEVEL_MATERIALS),
    rules: new Set<string>(['periodic-trigger']),
    panels: new Set<string>(ALL_LEVEL_PANELS),
  };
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

export function createPrairieLevelConversation(log: HTMLElement, input: HTMLInputElement, initialSlot: string) {
  const drafts = new Map<string, { messages: ChildNode[]; value: string; scrollTop: number;
    selection: readonly [number, number, 'forward' | 'backward' | 'none'] }>();
  let slot = initialSlot;
  return function switchConversation(nextSlot: string, welcome: string) {
    if (nextSlot === slot) return;
    drafts.set(slot, { messages: Array.from(log.childNodes), value: input.value, scrollTop: log.scrollTop,
      selection: [input.selectionStart ?? 0, input.selectionEnd ?? 0, input.selectionDirection ?? 'none'] });
    const next = drafts.get(nextSlot);
    if (next) log.replaceChildren(...next.messages);
    else {
      const firstMessage = log.ownerDocument.createElement('p');
      firstMessage.dataset.kind = 'mimi';
      firstMessage.textContent = welcome;
      log.replaceChildren(firstMessage);
    }
    log.scrollTop = next?.scrollTop ?? 0;
    input.value = next?.value ?? '';
    if (next) input.setSelectionRange(...next.selection);
    slot = nextSlot;
  };
}
