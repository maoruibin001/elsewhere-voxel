import { createHash } from 'node:crypto';
import { digestPattern } from '../../src/capture/internal/episode.ts';

// The EWPS v1 wire format is the D2-04 player trace carried in the public player input service.
const magic = 0x45575053;
const version = 1;
const headerBytes = 24;
const scalarBytes = Float64Array.BYTES_PER_ELEMENT;
const groundedOffset = 10 * scalarBytes;
const rowBytes = groundedOffset + 1;
const maxRows = 36_001;
export const maxPlayerStateBytes = headerBytes + maxRows * rowBytes;
export const maxPlayerProofBytes = 64 * 1024;
const proofScope = 'actual on-screen player trace compared against two offline Rapier scene replays';
const sha256 = (body: Uint8Array) => createHash('sha256').update(body).digest('hex');

interface ExpectedPlayerReplay {
  readonly candidateId: string;
  readonly sdkSha256: string;
  readonly sourceWorldSha256: string;
  readonly initialTick: number;
  readonly endTick: number;
  readonly worldRows: number;
}

interface ReportedRun {
  readonly comparison?: { readonly equal?: boolean; readonly comparedTicks?: number };
  readonly traceSha256?: string;
  readonly finalRevision?: number;
  readonly finalPosition?: { readonly x: number; readonly y: number; readonly z: number };
}

interface ReportedEvidence {
  readonly scope?: string;
  readonly candidate?: string;
  readonly sdkSha256?: string;
  readonly chrome?: string;
  readonly sourcePoseSha256?: string;
  readonly sourceWorldSha256?: string;
  readonly hashRows?: number;
  readonly teleportTraceSha256?: string;
  readonly worldId?: string;
  readonly sessionEpoch?: number;
  readonly first?: ReportedRun;
  readonly second?: ReportedRun;
}

/** Validate the original on-screen EWPS bytes and H's two byte-exact replay results. */
export function validatePlayerKinematicEvidence(poses: Uint8Array, proof: Uint8Array, expected: ExpectedPlayerReplay) {
  const { initialTick, endTick, worldRows, candidateId, sdkSha256, sourceWorldSha256 } = expected;
  const count = endTick - initialTick + 1;
  if (!Number.isSafeInteger(initialTick) || initialTick < 0 || !Number.isSafeInteger(endTick) ||
      count < 1 || count > maxRows || count !== worldRows) throw new Error('Invalid authoritative tick window for player kinematic evidence');
  if (poses.byteLength !== headerBytes + count * rowBytes) throw new Error('EWPS length does not cover every authoritative tick');
  const data = new DataView(poses.buffer, poses.byteOffset, poses.byteLength);
  if (data.getUint32(0) !== magic || data.getUint16(4, true) !== version || data.getUint16(6, true) !== rowBytes) {
    throw new Error('Invalid EWPS v1 header');
  }
  if (data.getFloat64(8, true) !== initialTick || data.getFloat64(16, true) !== endTick) {
    throw new Error('EWPS absolute ticks do not match the world replay');
  }
  for (let row = headerBytes; row < data.byteLength; row += rowBytes) {
    for (let offset = 0; offset < groundedOffset; offset += scalarBytes) {
      if (!Number.isFinite(data.getFloat64(row + offset, true))) throw new Error('EWPS contains a nonfinite scalar');
    }
    if (data.getUint8(row + groundedOffset) > 1) throw new Error('EWPS contains an invalid grounded flag');
  }

  if (proof.byteLength < 2 || proof.byteLength > maxPlayerProofBytes) throw new Error('Invalid player replay proof size');
  const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(proof)) as ReportedEvidence | null;
  if (!report || report.scope !== proofScope || report.candidate !== candidateId || report.sdkSha256 !== sdkSha256 ||
      !digestPattern.test(sourceWorldSha256) || report.sourceWorldSha256 !== sourceWorldSha256 || report.hashRows !== worldRows ||
      typeof report.chrome !== 'string' || !/^\d+(?:\.\d+){3}$/.test(report.chrome)) {
    throw new Error('Player replay proof does not identify the same world, candidate, SDK and tick count');
  }
  const sourcePoseSha256 = sha256(poses);
  if (report.sourcePoseSha256 !== sourcePoseSha256) throw new Error('Player replay proof does not identify the supplied EWPS bytes');
  const { teleportTraceSha256, worldId, sessionEpoch } = report;
  let teleport: { traceSha256: string; worldId: string; sessionEpoch: number } | undefined;
  if (teleportTraceSha256 !== undefined) {
    if (typeof teleportTraceSha256 !== 'string' || !digestPattern.test(teleportTraceSha256) ||
        typeof worldId !== 'string' || !worldId || worldId.length > 128 || worldId.trim() !== worldId ||
        /[\u0000-\u001f\u007f]/u.test(worldId) || typeof sessionEpoch !== 'number' || !Number.isSafeInteger(sessionEpoch) || sessionEpoch < 1) {
      throw new Error('Player replay proof has an invalid teleport digest or original writer scope');
    }
    teleport = { traceSha256: teleportTraceSha256, worldId, sessionEpoch };
  }

  const last = data.byteLength - rowBytes;
  const runs = [report.first, report.second].map(run => {
    if (run?.comparison?.equal !== true || run.comparison.comparedTicks !== count || run.traceSha256 !== sourcePoseSha256) {
      throw new Error('Player replay proof requires two exact comparisons covering every EWPS tick');
    }
    if (typeof run.finalRevision !== 'number' || !Number.isSafeInteger(run.finalRevision) || run.finalRevision < 0 || !run.finalPosition ||
        run.finalPosition.x !== data.getFloat64(last, true) || run.finalPosition.y !== data.getFloat64(last + scalarBytes, true) ||
        run.finalPosition.z !== data.getFloat64(last + 2 * scalarBytes, true)) {
      throw new Error('Player replay proof result does not match the final EWPS pose');
    }
    return { finalRevision: run.finalRevision, traceSha256: run.traceSha256 };
  });
  if (runs[0].finalRevision !== runs[1].finalRevision) throw new Error('Player replay proof revisions differ');
  return {
    status: 'verified' as const, format: 'EWPS v1' as const, method: 'two-offline-replays' as const,
    initialTick, endTick, comparedTicks: count, sourceWorldSha256, sourcePoseSha256, proofSha256: sha256(proof),
    chrome: report.chrome, finalRevision: runs[0].finalRevision,
    replayTraceSha256: [runs[0].traceSha256, runs[1].traceSha256] as const,
    ...(teleport ? { teleport } : {}),
  };
}
