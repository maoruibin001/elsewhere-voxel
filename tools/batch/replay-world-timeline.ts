import type { StoredWorldEpisode, StoredWorldEpisodeSnapshot } from '../../src/contracts/stored-world-episode.ts';
import type { BrowserWorldState } from '../../src/contracts/services/world.ts';

export type WorldRenderTimelineInput = Pick<StoredWorldEpisode, 'metadata' | 'initialState' | 'transactions'>;
type WorldRenderCommit = WorldRenderTimelineInput['transactions'][number];

function assertReplayFieldState(state: BrowserWorldState, location: string): void {
  if (state.waterState !== undefined) {
    throw new Error(`Offline WebDataset cannot render water ${location} without a verified water replay`);
  }
  if (state.fireWeatherState !== undefined) {
    throw new Error(`Offline WebDataset cannot render authored fire and weather ${location} without the F field replay companion`);
  }
}

/** Reject active field state before rendering. Dormant checkpoints only matter when applied. */
export function assertSupportedFieldReplay(episode: WorldRenderTimelineInput): void {
  assertReplayFieldState(episode.initialState.world, 'in the initial world');
  for (const transaction of episode.transactions) {
    if (transaction.kind === 'commit' && 'state' in transaction.payload) {
      assertReplayFieldState(transaction.payload.state, `in world revision ${transaction.worldRevision} at tick ${transaction.admittedTick}`);
    }
  }
}

/** Apply durable publications in journal order before the kernel consumes their admitted input tick. */
export function createWorldRenderTimeline(episode: WorldRenderTimelineInput, host: {
  stepTo(tick: number, worldRevision: number): void | Promise<void>;
  apply(before: BrowserWorldState, after: BrowserWorldState, commit: WorldRenderCommit): Promise<void>;
}) {
  const { firstTick, endTick, initialRevision } = episode.metadata;
  let tick = firstTick - 1;
  let next = 0;
  let applying = false;
  let failed = false;
  let world = episode.initialState.world;
  const checkpoints = new Map(episode.initialState.checkpoints.map(({ name, state }) => [name, state]));
  if (world.revision !== initialRevision) throw new Error('Initial scene revision does not match the replay log');

  return {
    get current(): StoredWorldEpisodeSnapshot {
      return { world, checkpoints: [...checkpoints].map(([name, state]) => ({ name, state })) };
    },
    async stepTo(target: number): Promise<number> {
      if (failed || applying || !Number.isSafeInteger(target) || target < tick || target > endTick) {
        throw new Error(`Cannot advance the offline world from tick ${tick} to ${target}`);
      }
      applying = true;
      try {
        let record = episode.transactions[next];
        while (record && record.admittedTick <= target) {
          const admitted = record.admittedTick;
          if (admitted <= tick) throw new Error(`Late durable publication at tick ${admitted}`);
          if (admitted - 1 > tick) await host.stepTo(admitted - 1, world.revision);
          do {
            const { kind, payload, sequence, worldRevision, baseRevision, requestId } = record;
            if (sequence !== next || baseRevision !== world.revision) throw new Error(`Out of order durable publication at tick ${admitted}`);
            if (kind === 'commit' && 'state' in payload && payload.state.revision === worldRevision) {
              try {
                await host.apply(world, payload.state, record);
              } catch (error) {
                throw new Error(`Scene apply failed for ${requestId} at admitted tick ${admitted}`, { cause: error });
              }
              world = payload.state;
            } else if (kind === 'checkpoint' && 'checkpoint' in payload && worldRevision === world.revision &&
                payload.checkpoint.revision === world.revision && !checkpoints.has(payload.checkpoint.name)) {
              checkpoints.set(payload.checkpoint.name, world);
            } else {
              throw new Error(`Invalid durable publication at tick ${admitted}`);
            }
            record = episode.transactions[++next];
          } while (record?.admittedTick === admitted);
          await host.stepTo(admitted, world.revision);
          tick = admitted;
        }
        if (target > tick) await host.stepTo(target, world.revision);
        tick = target;
        return world.revision;
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        applying = false;
      }
    },
  };
}
