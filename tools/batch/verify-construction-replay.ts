import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import type { StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from '../../src/contracts/stored-world-episode.ts';
import { decodeWorldEditEpisode, replayStoredWorldEpisode } from '../../src/kernel/index.ts';
import { decodeConstructionPresentationTrace, maxConstructionTraceBytes } from './construction-presentation-trace.ts';
import { compareConstructionRenderEvidence, maxConstructionEvidenceBytes, type ConstructionRenderEvidence } from './construction-render-evidence.ts';

const [worldPath, tracePath, ...args] = process.argv.slice(2);
if (!worldPath || !tracePath || (args.length && (args[0] !== '--evidence' || args.length !== 4))) {
  throw new Error('Use: node tools/batch/verify-construction-replay.ts WORLD TRACE [--evidence ONLINE OFFLINE_FIRST OFFLINE_SECOND]');
}
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const pinnedSdk = '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b';

async function boundedFile(path: string, limit: number) {
  const file = await stat(path);
  if (!file.isFile() || file.size < 2 || file.size > limit) throw new Error(`Invalid replay artifact size: ${path}`);
  const bytes = await readFile(path);
  if (bytes.length !== file.size) throw new Error(`Replay artifact changed while reading: ${path}`);
  return bytes;
}

const worldBytes = await readFile(worldPath);
const source = new Blob([worldBytes]);
const world = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(source);
const hashes = await replayStoredWorldEpisode(source);
const worldSha256 = sha256(worldBytes);
const traceBytes = await boundedFile(tracePath, maxConstructionTraceBytes);
const traceSha256 = sha256(traceBytes);
const trace = decodeConstructionPresentationTrace(traceBytes, { world, worldSha256 });
let renderDigests: ReturnType<typeof compareConstructionRenderEvidence> | undefined;
if (args.length) {
  const records = [];
  for (const path of args.slice(1)) records.push(JSON.parse((await boundedFile(path, maxConstructionEvidenceBytes)).toString()) as ConstructionRenderEvidence);
  renderDigests = compareConstructionRenderEvidence(records, { world, trace, traceSha256, sdkSha256: pinnedSdk });
}
process.stdout.write(JSON.stringify({ candidateId: trace.candidateId, worldSha256, constructionTraceSha256: traceSha256,
  authoritativeHashRows: hashes.length, initialTick: trace.initialTick, endTick: trace.endTick,
  presentations: trace.presentations.map(value => ({ requestId: value.requestId, startTick: value.startTick, endTick: value.endTick,
    outcome: value.outcome.kind })), ...(renderDigests ? { renderDigests } : {}),
  dataUse: { status: 'internal-evaluation-only', decision: 'D-29', legalReview: 'pending' },
}) + '\n');
