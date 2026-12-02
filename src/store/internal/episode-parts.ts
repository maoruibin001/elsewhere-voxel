import type { EpisodePart } from '../../contracts/services/world.ts';
import { EPISODES, openDatabase, requestResult, storageError, transact } from './database.ts';

const safeId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

export async function saveEpisodeParts(slot: string, parts: readonly EpisodePart[]): Promise<void> {
  if (typeof slot !== 'string' || !slot || !Array.isArray(parts) || parts.length === 0) {
    throw storageError('INVALID_EPISODE_PART', '请提供存档槽和至少一个归档部件。');
  }

  const files = new Map<string, Blob>();
  for (const part of parts) {
    const id = part?.id;
    const blob = part?.blob;
    if (typeof id !== 'string' || !safeId.test(id) || !(blob instanceof Blob)) {
      throw storageError('INVALID_EPISODE_PART', '归档部件需要安全的 ID 和 Blob。');
    }
    if (files.has(id)) throw storageError('INVALID_EPISODE_PART', '一组归档部件的 ID 不能重复。');
    files.set(id, blob);
  }

  const db = await openDatabase();
  try {
    await transact(db, [EPISODES], 'readwrite', async transaction => {
      const rows = transaction.objectStore(EPISODES);
      for (const [id, blob] of files) await requestResult(rows.add(blob, [slot, id]));
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'ConstraintError') {
      throw storageError('EPISODE_PART_EXISTS', '归档部件已存在，整组未写入。', error);
    }
    throw error;
  } finally {
    db.close();
  }
}
