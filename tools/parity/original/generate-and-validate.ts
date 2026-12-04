import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface OriginalBaselineSource {
  readonly schemaVersion: 1;
  readonly acId: string;
  readonly capabilityId: string;
  readonly group: string;
  readonly originalLocation: string;
  readonly sceneAndCameraRef: string;
  readonly evidenceGrades: readonly ('B' | 'H' | 'F' | 'L' | 'S')[];
  readonly lockedOriginalSha: '537c21ccd68c38a714bd0c253504612e204e5a9d';
  readonly ue537c21cObjectResolvable: true;
  readonly assetsSubmoduleStatus: 'awaiting-elsewhere-assets-read-permission-and-init' | 'not-required-legacy-web';
  readonly usagePolicy: 'internal-evaluation-only';
  readonly legalReview: 'pending-D29';
  readonly captureStatus: 'web-or-historical-indexed' | 'historical-or-source-baseline-awaiting-ue-537c21c';
  readonly d30Policy: 'ue-mac-pending-unlock' | 'original-S-L-H-only' | 'legacy-web-direct';
  readonly voxelToleranceMeters: 0.25;
  readonly s1Framing?: {
    readonly scenario: string;
    readonly pitchDegrees: number;
    readonly yawDegrees: number;
    readonly distanceMeters: number;
    readonly fovDegrees: number;
    readonly focusX: number;
    readonly focusZ: number;
  };
  readonly notes: string;
}

const S1_MAP: Record<string, OriginalBaselineSource['s1Framing']> = {
  prairie: { scenario: 'prairie', pitchDegrees: 40, yawDegrees: 0, distanceMeters: 150, fovDegrees: 42, focusX: 0, focusZ: 6 },
  'red-cliff': { scenario: 'red-cliff', pitchDegrees: 24, yawDegrees: 8, distanceMeters: 168, fovDegrees: 42, focusX: 0, focusZ: -8 },
  'flood-lab': { scenario: 'flood-lab', pitchDegrees: 36, yawDegrees: 0, distanceMeters: 175, fovDegrees: 42, focusX: 0, focusZ: 76 },
  'flood-town': { scenario: 'flood-town', pitchDegrees: 32, yawDegrees: 3, distanceMeters: 156, fovDegrees: 42, focusX: -5, focusZ: -8 },
};

const D30_WINDOWS_IDS = new Set([
  'CA-01', 'CA-02', 'CA-03', 'CA-04', 'CA-05', 'CA-06',
  'RC-04', 'RC-05', 'RC-06', 'RC-07', 'RC-08', 'RC-09',
]);

export function parseSceneMapEntries(sceneMapMarkdown: string): readonly OriginalBaselineSource[] {
  const entries: OriginalBaselineSource[] = [];
  for (const line of sceneMapMarkdown.split('\n')) {
    const match = line.match(/^\|\s*(AC-([A-Z]{2}-\d{2}))\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]+)\|$/);
    if (!match) continue;
    const acId = match[1]!.trim();
    const capabilityId = match[2]!.trim();
    const group = capabilityId.slice(0, 2);
    const originalLocation = match[3]!.trim();
    const sceneAndCameraRef = match[4]!.trim();
    const gradeTokens = match[5]!.trim().split('/').map((g) => g.trim()) as ('B' | 'H' | 'F' | 'L' | 'S')[];
    const notes = match[6]!.trim();

    let s1Framing: OriginalBaselineSource['s1Framing'];
    for (const key of ['flood-town', 'flood-lab', 'red-cliff', 'prairie']) {
      if (sceneAndCameraRef.includes(key)) {
        s1Framing = S1_MAP[key];
        break;
      }
    }

    const d30Policy: OriginalBaselineSource['d30Policy'] =
      group === 'WB'
        ? 'legacy-web-direct'
        : D30_WINDOWS_IDS.has(capabilityId) || group === 'RC'
          ? 'original-S-L-H-only'
          : 'ue-mac-pending-unlock';

    const captureStatus: OriginalBaselineSource['captureStatus'] =
      group === 'WB' ? 'web-or-historical-indexed' : 'historical-or-source-baseline-awaiting-ue-537c21c';

    entries.push({
      schemaVersion: 1,
      acId,
      capabilityId,
      group,
      originalLocation,
      sceneAndCameraRef,
      evidenceGrades: gradeTokens,
      lockedOriginalSha: '537c21ccd68c38a714bd0c253504612e204e5a9d',
      ue537c21cObjectResolvable: true,
      assetsSubmoduleStatus: group === 'WB' ? 'not-required-legacy-web' : 'awaiting-elsewhere-assets-read-permission-and-init',
      usagePolicy: 'internal-evaluation-only',
      legalReview: 'pending-D29',
      captureStatus,
      d30Policy,
      voxelToleranceMeters: 0.25,
      ...(s1Framing ? { s1Framing } : {}),
      notes,
    });
  }
  return entries;
}

export function generateOriginalBaselines(root: string): { readonly count: number; readonly groups: Readonly<Record<string, number>> } {
  const sceneMapPath = join(root, 'docs/parity/scene-map.md');
  const md = readFileSync(sceneMapPath, 'utf8');
  const entries = parseSceneMapEntries(md);
  if (entries.length !== 90) {
    throw new Error(`Expected exactly 90 AC entries in scene-map.md, found ${entries.length}`);
  }
  if (entries.some((e) => e.capabilityId === 'AI-02')) {
    throw new Error('AI-02 (voice) must be excluded from the 90 parity baselines');
  }

  const groups: Record<string, number> = {};
  for (const entry of entries) {
    groups[entry.group] = (groups[entry.group] ?? 0) + 1;
    const outDir = join(root, 'acceptance/parity', entry.acId, 'original');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'source.json'), JSON.stringify(entry, null, 2) + '\n');
    writeFileSync(
      join(outDir, 'readback.json'),
      JSON.stringify(
        {
          schemaVersion: 1,
          acId: entry.acId,
          capabilityId: entry.capabilityId,
          side: 'original',
          evidenceGrades: entry.evidenceGrades,
          d30Policy: entry.d30Policy,
          captureStatus: entry.captureStatus,
          ue537c21cObjectResolvable: true,
          assetsSubmoduleStatus: entry.assetsSubmoduleStatus,
          usagePolicy: 'internal-evaluation-only',
          legalReview: 'pending-D29',
          quantizationToleranceMeters: 0.25,
          cameraReference: entry.s1Framing ?? entry.sceneAndCameraRef,
          summary: entry.notes,
        },
        null,
        2,
      ) + '\n',
    );
  }
  return { count: entries.length, groups };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  const res = generateOriginalBaselines(root);
  console.log(JSON.stringify(res, null, 2));
}
