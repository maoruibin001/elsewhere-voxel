import type { PlayerTeleportEpisodeMetadata, PlayerTeleportReplayEvent } from './src/contracts/player-teleport-episode.ts';
import { encodePlayerTeleportEpisodeCompanion, validatePlayerTeleportEpisodeCompanion } from './src/kernel/index.ts';

type RecordingMetadata = Omit<PlayerTeleportEpisodeMetadata, 'sourceWorldSha256' | 'sourcePoseSha256'>;
export type PendingTeleportEvent = Omit<PlayerTeleportReplayEvent, 'simTick' | 'centerMeters' | 'landedFeetMeters' | 'rotation' | 'grounded'> & {
  simTick: number;
  centerMeters: [number, number, number];
  landedFeetMeters: [number, number, number];
  rotation: [number, number, number, number];
  grounded: boolean;
};

async function hash(blob: Blob) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
}

export function createPrairieTeleportEpisode(metadata: RecordingMetadata) {
  const events = new Array<PlayerTeleportReplayEvent>(metadata.endTick - metadata.firstTick + 1);
  let pending: PendingTeleportEvent | undefined;
  let count = 0;
  return {
    admit(event: PendingTeleportEvent): boolean {
      if (pending) return false;
      pending = event;
      return true;
    },
    record(simTick: number) {
      if (!pending) return;
      if (simTick >= metadata.firstTick && simTick <= metadata.endTick) {
        pending.simTick = simTick;
        events[count++] = pending;
      }
      pending = undefined;
    },
    async finish(world: Blob, poses: Blob) {
      if (pending) throw new Error('传送记录缺少固定步姿态。');
      if (count === 0) return null;
      const [sourceWorldSha256, sourcePoseSha256] = await Promise.all([hash(world), hash(poses)]);
      const verified = await validatePlayerTeleportEpisodeCompanion({
        schemaVersion: 1,
        kind: 'player-teleport-episode',
        metadata: { ...metadata, sourceWorldSha256, sourcePoseSha256 },
        events: events.slice(0, count),
      }, { world, poses, identity: metadata });
      return encodePlayerTeleportEpisodeCompanion(verified);
    },
  };
}
