import type { ModuleDef } from '../contracts/kernel.ts';
import { StoreService } from '../contracts/services/world.ts';
import { EPISODES, HEADS, openDatabase, requestResult, transact } from './internal/database.ts';
import { saveEpisodeParts } from './internal/episode-parts.ts';
import { checkHead } from './internal/records.ts';
import { openWorld } from './internal/world-store.ts';

export const module: ModuleDef = {
  id: 'store',
  provides: [StoreService],

  install(ctx) {
    ctx.provide(StoreService, {
      openWorld,
      saveEpisodeParts,

      async head(slot) {
        const db = await openDatabase();
        try {
          return await transact(db, [HEADS], 'readonly', async transaction => {
            const value: unknown = await requestResult(transaction.objectStore(HEADS).get(slot));
            return value === undefined ? null : checkHead(value, slot);
          });
        } finally {
          db.close();
        }
      },

      async loadEpisode(slot, episodeId) {
        const db = await openDatabase();
        try {
          return await transact(db, [EPISODES], 'readonly', async transaction => {
            const value: unknown = await requestResult(transaction.objectStore(EPISODES).get([slot, episodeId]));
            return value instanceof Blob ? value : null;
          });
        } finally {
          db.close();
        }
      },

      async saveEpisode(slot, episodeId, data) {
        const db = await openDatabase();
        try {
          await transact(db, [EPISODES], 'readwrite', async transaction => {
            await requestResult(transaction.objectStore(EPISODES).put(data, [slot, episodeId]));
          });
        } finally {
          db.close();
        }
      },
    });
  },
};
