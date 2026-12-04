import type { PlayerTeleportReplayEvent } from '../../src/contracts/player-teleport-episode.ts';
import type { StoredWorldEpisode } from '../../src/contracts/stored-world-episode.ts';
import type { EditPlanningProvenance } from '../../src/contracts/world-edit-episode.ts';
import type { CapturePlanningRecord } from '../../src/capture/internal/episode.ts';

function plannerRecord(requestId: string, source: EditPlanningProvenance): CapturePlanningRecord {
  const { route, input, rawOutput } = source;
  if (typeof input !== 'string' || typeof rawOutput !== 'string') {
    throw new Error(`Actual planner prompt or output is missing for recorded request ${requestId}`);
  }
  return { requestId, provider: route.kind, model: route.model, route: JSON.stringify(route), prompt: input, output: rawOutput };
}

/** Called only after the episode and optional native teleport companion have been verified. */
export function collectReplayPlanning(transactions: StoredWorldEpisode['transactions'], teleports: readonly PlayerTeleportReplayEvent[] = []) {
  const durableRequests = teleports.length ? new Set(transactions.map(({ requestId }) => requestId)) : undefined;
  const actorPlans: (CapturePlanningRecord & { readonly source: 'player-teleport'; readonly simTick: number })[] = [];
  for (const { requestId, simTick, planning } of teleports) {
    if (durableRequests?.has(requestId)) throw new Error(`Teleport request ${requestId} conflicts with a durable world transaction`);
    if (planning) actorPlans.push({ ...plannerRecord(requestId, planning), source: 'player-teleport', simTick });
  }
  const plans: CapturePlanningRecord[] = [];
  let next = 0;
  for (const { requestId, admittedTick, planning } of transactions) {
    while (actorPlans[next] && actorPlans[next]!.simTick < admittedTick) plans.push(actorPlans[next++]!);
    if (planning) plans.push(plannerRecord(requestId, planning));
  }
  for (; next < actorPlans.length; next++) plans.push(actorPlans[next]!);
  return plans;
}
