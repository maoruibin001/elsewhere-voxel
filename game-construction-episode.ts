import type {
  ConstructionPresentationRow, ConstructionPresentationRun, ConstructionPresentationTrace,
} from './src/contracts/construction-presentation.ts';
import type { ConstructionHandle } from './src/contracts/services/presenter.ts';
import type { Vec3 } from './src/contracts/world.ts';

const phases = ['preview', 'building', 'completed'] as const;
const skippedFlag = 4;
const maxModules = 64;

interface OpenPresentation {
  readonly requestId: string;
  readonly anchorMeters: Vec3;
  readonly handle: ConstructionHandle;
  readonly startTick: number;
  lastTick: number;
  geometry?: ConstructionPresentationRun['geometry'];
}

interface SavedPresentation {
  readonly requestId: string;
  readonly planId: string;
  readonly anchorMeters: Vec3;
  readonly bounds: ConstructionPresentationRun['bounds'];
  readonly modules: ConstructionPresentationRun['modules'];
  readonly startTick: number;
  readonly endTick: number;
  readonly geometry?: ConstructionPresentationRun['geometry'];
  readonly outcome: ConstructionPresentationRun['outcome'];
}

export function createPrairieConstructionEpisode(candidateId: string, firstTick: number, endTick: number) {
  const ticks = endTick - firstTick + 1;
  if (!Number.isSafeInteger(firstTick) || firstTick < 1 || !Number.isSafeInteger(endTick) || ticks < 1 || ticks > 36_000) {
    throw new RangeError('Invalid construction episode tick range');
  }
  const flags = new Uint8Array(ticks);
  const progress = new Float64Array(ticks * maxModules);
  const runs: SavedPresentation[] = [];
  let active: OpenPresentation | undefined;

  function open(requestId: string, anchorMeters: Vec3, handle: ConstructionHandle, startTick: number) {
    if (active || startTick < firstTick || startTick > endTick || handle.modules.length > maxModules ||
        runs.some(run => run.requestId === requestId)) {
      throw new Error('Invalid construction slot for the open world episode');
    }
    active = { requestId, anchorMeters, handle, startTick, lastTick: startTick - 1 };
  }

  function setGeometry(geometry: NonNullable<ConstructionPresentationRun['geometry']>) {
    if (!active || active.geometry) throw new Error('Construction episode geometry already set or unavailable');
    active.geometry = geometry;
  }

  function record(simTick: number) {
    const run = active;
    if (!run || simTick < run.startTick || simTick > endTick || run.handle.phase === 'cancelled') return;
    if (simTick !== run.lastTick + 1) throw new Error('Construction episode missed a fixed render slot');
    const index = simTick - firstTick;
    const phase = phases.indexOf(run.handle.phase);
    let anyProgress = false;
    for (let module = 0; module < run.handle.modules.length; module++) {
      const value = run.handle.modules[module].progress;
      if (value > 0) anyProgress = true;
      progress[index * maxModules + module] = value;
    }
    if ((phase !== 0 || anyProgress) && (!run.geometry || simTick < run.geometry.availableTick)) {
      throw new Error('Construction module grew before recorded geometry was available');
    }
    flags[index] = phase | (run.handle.skipped ? skippedFlag : 0);
    run.lastTick = simTick;
  }

  function close(outcome: ConstructionPresentationRun['outcome']) {
    const run = active;
    if (!run) return;
    active = undefined;
    const exclusiveTick = run.lastTick + 1;
    const { planId, bounds, modules } = run.handle;
    const geometry = run.geometry && run.geometry.availableTick <= exclusiveTick ? run.geometry : undefined;
    if (outcome.kind === 'committed' && (outcome.admittedTick < exclusiveTick || !geometry ||
        run.lastTick < run.startTick || (flags[run.lastTick - firstTick] & ~skippedFlag) !== 2)) {
      throw new Error('World admission does not follow the completed recorded presentation');
    }
    runs.push({ requestId: run.requestId, anchorMeters: run.anchorMeters, planId, bounds,
      modules: modules.map(({ moduleId, bounds }) => ({ moduleId, bounds })), startTick: run.startTick,
      endTick: exclusiveTick, geometry, outcome });
  }

  async function finish(worldFile: Blob): Promise<Blob | undefined> {
    if (active || runs.some(run => run.endTick > endTick)) throw new Error('World episode ended during a construction presentation');
    if (runs.length === 0) return undefined;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await worldFile.arrayBuffer()));
    const trace: ConstructionPresentationTrace = {
      kind: 'construction-presentation-trace', schemaVersion: 1, candidateId, tickRateHz: 60,
      sourceWorldSha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''),
      initialTick: firstTick - 1, endTick,
      presentations: runs.map(run => {
        const rows: ConstructionPresentationRow[] = [];
        for (let simTick = run.startTick; simTick < run.endTick; simTick++) {
          const index = simTick - firstTick;
          const flagsAtTick = flags[index];
          const offset = index * maxModules;
          rows.push({ simTick, phase: phases[flagsAtTick & ~skippedFlag], skipped: (flagsAtTick & skippedFlag) !== 0,
            progress: Array.from(progress.subarray(offset, offset + run.modules.length)) });
        }
        return { ...run, rows };
      }),
    };
    return new Blob([JSON.stringify(trace)], { type: 'application/json' });
  }

  return { open, setGeometry, record, close, finish };
}
