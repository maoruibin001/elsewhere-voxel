import type { CommandEnvelope, CommandReceipt } from '../command.ts';
import { defineService } from '../kernel.ts';
import type { Aabb, ChunkKey, ChunkRecord, EntityRecord, EntitySummary, RayHit, Ref, Vec3, WorldRead } from '../world.ts';

export interface WorldService {
  read(): WorldRead;
  chunk(key: ChunkKey): ChunkRecord | undefined;
  entity(ref: Ref): EntityRecord | undefined;
  raycast(origin: Vec3, direction: Vec3, maxDistanceMeters: number): RayHit | null;
  inBounds(bounds: Aabb, limit: number): readonly EntitySummary[];
}

export interface CommandBus {
  submit(envelope: CommandEnvelope): Promise<CommandReceipt>;
}

export interface StoredWorldHead {
  readonly slot: string;
  readonly schemaVersion: 2;
  readonly writerEpoch: number;
  readonly worldRevision: number;
  readonly checkpointId: string | null;
  readonly logTail: number;
  readonly seed: number;
}

export interface StoreService {
  head(slot: string): Promise<StoredWorldHead | null>;
  loadEpisode(slot: string, episodeId: string): Promise<Blob | null>;
  saveEpisode(slot: string, episodeId: string, data: Blob): Promise<void>;
}

export const WorldService = defineService<WorldService>('world@1');
export const CommandBus = defineService<CommandBus>('command-bus@1');
export const StoreService = defineService<StoreService>('store@1');
