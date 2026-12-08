import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeWorldEditEpisode } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/src/kernel/index.ts';
import { decodeConstructionPresentationTrace } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/tools/batch/construction-presentation-trace.ts';
import { createConstructionPresentationReplay } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/tools/batch/construction-presentation-replay.ts';

const folder = process.argv[2];
assert.ok(folder);
const [bytes, archive, observed] = await Promise.all([
  readFile(join(folder, 'world-episode.json')),
  readFile(join(folder, 'construction-presentation.json')),
  readFile(join(folder, 'online-readback.json'), 'utf8').then(JSON.parse),
]);
const world = await decodeWorldEditEpisode(new Blob([new Uint8Array(bytes)]));
const trace = decodeConstructionPresentationTrace(archive, {
  world,
  worldSha256: createHash('sha256').update(bytes).digest('hex'),
});
assert.equal(trace.candidateId, observed.candidate);
const events = [];
const offline = createConstructionPresentationReplay(trace, {
  open(view) {
    events.push({ event:'open', tick:view.tick, planId:view.planId });
    return {
      setModuleBoxes() {},
      sync() { return true; },
      close() { events.push({ event:'close', tick:view.tick, planId:view.planId }); },
    };
  },
});
const selected = Object.fromEntries(Object.entries(observed.online).map(([name,{tickBefore,tickAfter}]) => {
  const ticks = Array.from({length: tickAfter-tickBefore+1},(_,i)=>tickBefore+i);
  return [name, ticks];
}));
const observations = {};
for (const tick of [...new Set(Object.values(selected).flat())].sort((a,b)=>a-b)) {
  offline.beforeWorldAdmission(tick);
  const row = offline.renderAt(tick);
  observations[tick] = row ? {phase:row.phase, requestId:offline.activeLease()?.requestId} : null;
}
offline.close();
console.log(JSON.stringify({
  candidate: trace.candidateId,
  episodeTickCount: world.playerInput.samples.length,
  firstTick: world.metadata.firstTick,
  worldCommits: world.transactions.filter(t => t.kind==='commit').map(t=>({requestId:t.requestId, tick:t.admittedTick, revision:t.worldRevision})),
  runs: trace.presentations.map(r=>({requestId:r.requestId, startTick:r.startTick, endTick:r.endTick, outcome:r.outcome.kind})),
  windows: Object.fromEntries(Object.entries(selected).map(([name,ticks])=>[name,{
    from:ticks[0], through:ticks.at(-1),
    replayCoarseTicks:ticks.filter(tick=>observations[tick]?.phase==='preview'),
  }])),
  events,
},null,2));
