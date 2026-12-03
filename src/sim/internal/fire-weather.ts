// @deterministic
import type { Vec3 } from '../../contracts/world.ts';

const gridSize = 25;
const gridCenter = 12;
const centerColumn = gridCenter * gridSize + gridCenter;
const cellCount = gridSize * gridSize;
const sourceLimit = 32;
const waterFlag = 1;
const fireFlag = 2;
const rainSuppression = 0.65;
const tickRate = 60;

type Weather = {
  readonly rainRate: number;
  readonly windSpeedMetersPerSecond: number;
  readonly windYawDegrees: number;
};
type Source = {
  readonly id: string;
  readonly originMeters: Vec3;
  readonly radiusMeters: number;
  readonly depthMeters: number;
  readonly speedMetersPerSecond: number;
};
type Terrain = { readonly groundMeters: Float64Array; readonly present: Uint8Array };
type SourceChange = { readonly kind: 'set'; readonly source: Source; readonly terrain: Terrain } |
  { readonly kind: 'remove'; readonly id: string } |
  { readonly kind: 'terrain'; readonly id: string; readonly terrain: Terrain };
type Change = {
  readonly expectedRevision: number;
  readonly worldRevision: number;
  readonly weather?: Partial<Weather>;
  readonly sources?: readonly SourceChange[];
};
type Config = {
  readonly worldRevision: number;
  readonly weather?: Partial<Weather>;
  readonly sources?: readonly { readonly source: Source; readonly terrain: Terrain }[];
  readonly readWaterSurface: (xMeters: number, zMeters: number) => number;
};
type Archive = {
  readonly schemaVersion: 1;
  readonly worldRevision: number;
  readonly localTick: number;
  readonly ages: readonly { readonly id: string; readonly ageTicks: number }[];
};
type SourceSample = {
  simTick: number;
  worldRevision: number;
  xMeters: number;
  zMeters: number;
  groundMeters: number;
  present: boolean;
  burning: boolean;
  waterCovered: boolean;
};
type PointSample = {
  simTick: number;
  worldRevision: number;
  rainRate: number;
  windSpeedMetersPerSecond: number;
  windYawDegrees: number;
  waterDepthMeters: number;
  burning: boolean;
};
type Failure = { readonly ok: false; readonly reason: 'invalid' | 'stale' | 'busy' | 'missing-source' | 'closed' };
type Handle = { readonly worldRevision: number };

const invalid: Failure = Object.freeze({ ok: false, reason: 'invalid' });
const stale: Failure = Object.freeze({ ok: false, reason: 'stale' });
const missing: Failure = Object.freeze({ ok: false, reason: 'missing-source' });
const busy: Failure = Object.freeze({ ok: false, reason: 'busy' });
const closed: Failure = Object.freeze({ ok: false, reason: 'closed' });
const succeeded = Object.freeze({ ok: true } as const);
const calm: Weather = Object.freeze({ rainRate: 0, windSpeedMetersPerSecond: 0, windYawDegrees: 0 });

function inRange(value: unknown, lower: number, upper: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= lower && value <= upper;
}

function isOrdinal(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/u.test(id);
}

function resolvedWeather(previous: Weather, patch: Partial<Weather> = {}): Weather | undefined {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch) ||
      Object.keys(patch).some(key => !Object.hasOwn(calm, key))) return;
  const weather = { ...previous, ...patch };
  if (!inRange(weather.rainRate, 0, 1) || !inRange(weather.windSpeedMetersPerSecond, 0, 50) ||
      !inRange(weather.windYawDegrees, -360, 360)) return;
  return weather;
}

function validateSource(source: Source): boolean {
  const origin = source?.originMeters;
  return validId(source?.id) && Array.isArray(origin) && origin.length === 3 &&
    inRange(origin[0], -10_000, 10_000) && inRange(origin[1], -10_000, 10_000) &&
    inRange(origin[2], -10_000, 10_000) && inRange(source.radiusMeters, 1, 100) &&
    inRange(source.depthMeters, 0.05, 15) && inRange(source.speedMetersPerSecond, 0.05, 50);
}

function validateTerrain(terrain: Terrain): boolean {
  if (!(terrain?.groundMeters instanceof Float64Array) || !(terrain.present instanceof Uint8Array) ||
      terrain.groundMeters.length !== cellCount || terrain.present.length !== cellCount) return false;
  for (let index = 0; index < cellCount; index++) {
    const present = terrain.present[index];
    if (present !== 0 && (present !== 1 || !inRange(terrain.groundMeters[index], -10_000, 10_000))) return false;
  }
  return true;
}

function reachability(present: Uint8Array): Int16Array {
  const distance = new Int16Array(cellCount).fill(-1);
  if (!present[centerColumn]) return distance;
  const queue = new Uint16Array(cellCount);
  queue[0] = centerColumn;
  distance[centerColumn] = 0;
  let head = 0;
  let end = 1;
  const offer = (x: number, z: number, steps: number) => {
    if (x < 0 || z < 0 || x >= gridSize || z >= gridSize ||
        (x - gridCenter) ** 2 + (z - gridCenter) ** 2 > gridCenter ** 2) return;
    const cell = z * gridSize + x;
    if (!present[cell] || distance[cell] !== -1) return;
    distance[cell] = steps;
    queue[end++] = cell;
  };
  while (head < end) {
    const current = queue[head++]!;
    const x = current % gridSize;
    const z = Math.floor(current / gridSize);
    const nextDistance = distance[current]! + 1;
    offer(x, z + 1, nextDistance);
    offer(x, z - 1, nextDistance);
    offer(x + 1, z, nextDistance);
    offer(x - 1, z, nextDistance);
  }
  return distance;
}

const directionX = new Float64Array(cellCount);
const directionZ = new Float64Array(cellCount);
for (let cell = 0; cell < cellCount; cell++) {
  const x = cell % gridSize - gridCenter;
  const z = Math.floor(cell / gridSize) - gridCenter;
  const length = Math.hypot(x, z);
  if (length === 0) continue;
  directionX[cell] = x / length;
  directionZ[cell] = z / length;
}

function createSource(input: Source, terrain: Terrain) {
  const source: Source = { ...input, originMeters: [input.originMeters[0], input.originMeters[1], input.originMeters[2]] };
  const present = terrain.present.slice();
  const ground = terrain.groundMeters.slice();
  const distance = reachability(present);
  const states = new Uint8Array(cellCount);
  const size = source.radiusMeters / gridCenter;
  const xMeters = new Float64Array(gridSize);
  const zMeters = new Float64Array(gridSize);
  for (let axis = 0; axis < gridSize; axis++) {
    xMeters[axis] = source.originMeters[0] + (axis - gridCenter) * size;
    zMeters[axis] = source.originMeters[2] + (axis - gridCenter) * size;
  }
  let ageTicks = 0;
  let burningCells = 0;
  let waterCoveredCells = 0;

  function solve(rain: number, windX: number, windZ: number, readWaterSurface: Config['readWaterSurface']) {
    const rangeMeters = ageTicks * source.speedMetersPerSecond / tickRate;
    const rainAllowsFire = rain < rainSuppression;
    burningCells = 0;
    waterCoveredCells = 0;
    for (let z = 0; z < gridSize; z++) {
      const worldZ = zMeters[z]!;
      for (let x = 0; x < gridSize; x++) {
        const index = z * gridSize + x;
        if (!present[index]) continue;
        const water = readWaterSurface(xMeters[x]!, worldZ);
        const wet = Number.isFinite(water) && water > ground[index]!;
        let flags = 0;
        if (wet) {
          flags = waterFlag;
          waterCoveredCells++;
        } else if (rainAllowsFire && distance[index]! >= 0) {
          const wind = Math.max(0.25, Math.min(3, 1 + windX * directionX[index]! + windZ * directionZ[index]!));
          if (distance[index]! * size <= rangeMeters * wind) {
            flags = fireFlag;
            burningCells++;
          }
        }
        states[index] = flags;
      }
    }
  }

  return {
    source,
    set age(value: number) { ageTicks = value; },
    get age() { return ageTicks; },
    get burningCells() { return burningCells; },
    get waterCoveredCells() { return waterCoveredCells; },
    get seedHasTerrain() { return present[centerColumn] === 1; },
    solve,
    sample(x: number, z: number, out: SourceSample) {
      const index = z * gridSize + x;
      const state = states[index]!;
      out.xMeters = xMeters[x]!;
      out.zMeters = zMeters[z]!;
      out.present = present[index] === 1;
      out.groundMeters = out.present ? ground[index]! : 0;
      out.burning = (state & fireFlag) !== 0;
      out.waterCovered = (state & waterFlag) !== 0;
    },
    burningAt(xMeters: number, yMeters: number, zMeters: number) {
      const x = Math.round((xMeters - source.originMeters[0]) / size) + gridCenter;
      const z = Math.round((zMeters - source.originMeters[2]) / size) + gridCenter;
      if (x < 0 || z < 0 || x >= gridSize || z >= gridSize) return false;
      const index = z * gridSize + x;
      if ((states[index]! & fireFlag) === 0) return false;
      const surface = ground[index]!;
      return yMeters >= surface - 0.5 && yMeters < surface + size * 2;
    },
  };
}

type RuntimeSource = ReturnType<typeof createSource>;
type Plan = {
  readonly revision: number;
  readonly expectedRevision: number;
  readonly nextWeather: Weather;
  readonly sources: Map<string, RuntimeSource>;
  readonly ordered: readonly RuntimeSource[];
  readonly preservedAges: readonly { readonly previous: RuntimeSource; readonly next: RuntimeSource }[];
};

function stableSources(sources: Map<string, RuntimeSource>) {
  return new Map([...sources].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

export function createFireWeatherField(config: Config, archive: Archive | undefined, readAdmitTick: () => number) {
  let revision = config.worldRevision;
  let localTick = archive?.localTick ?? 0;
  const initialWeather = resolvedWeather(calm, config.weather);
  if (!initialWeather || !isOrdinal(revision) || !isOrdinal(localTick) || typeof config.readWaterSurface !== 'function' ||
      (config.sources !== undefined && !Array.isArray(config.sources)) ||
      (config.sources?.length ?? 0) > sourceLimit || (archive && (archive.schemaVersion !== 1 || archive.worldRevision !== revision ||
        !Array.isArray(archive.ages) || archive.ages.length !== (config.sources?.length ?? 0)))) {
    throw new RangeError('Invalid fire/weather region configuration or archive');
  }
  let weather: Weather = initialWeather;
  const ages = new Map<string, number>();
  for (const row of archive?.ages ?? []) {
    if (!validId(row?.id) || !isOrdinal(row.ageTicks) || row.ageTicks > localTick || ages.has(row.id)) {
      throw new RangeError('Invalid fire source age');
    }
    ages.set(row.id, row.ageTicks);
  }
  let sources = new Map<string, RuntimeSource>();
  for (const row of config.sources ?? []) {
    const { source, terrain } = row;
    if (!validateSource(source) || !validateTerrain(terrain) || sources.has(source.id) || (archive && !ages.has(source.id))) {
      throw new RangeError('Invalid fire source and terrain');
    }
    const runtime = createSource(source, terrain);
    runtime.age = ages.get(source.id) ?? 0;
    sources.set(source.id, runtime);
  }
  sources = stableSources(sources);
  let ordered: readonly RuntimeSource[] = [...sources.values()];

  const candidates = new WeakMap<Handle, Plan>();
  let pending: Plan | undefined;
  let disposed = false;
  let windX = 0;
  let windZ = 0;

  function setDirection(current: Weather) {
    const radians = current.windYawDegrees * Math.PI / 180;
    windX = 0.04 * current.windSpeedMetersPerSecond * Math.cos(radians);
    windZ = 0.04 * current.windSpeedMetersPerSecond * Math.sin(radians);
  }

  const readWaterSurface = config.readWaterSurface;
  setDirection(weather);
  for (let index = 0; index < ordered.length; index++) {
    ordered[index]!.solve(weather.rainRate, windX, windZ, readWaterSurface);
  }

  return {
    prepare(change: Change): { readonly ok: true; readonly prepared: Handle } | Failure {
      if (disposed) return closed;
      if (pending) return busy;
      if (change?.expectedRevision !== revision) return stale;
      if (!isOrdinal(change.worldRevision) || change.worldRevision <= revision ||
          (change.sources !== undefined && !Array.isArray(change.sources)) ||
          (change.sources?.length ?? 0) > sourceLimit) return invalid;
      const nextWeather = resolvedWeather(weather, change.weather);
      if (!nextWeather) return invalid;
      const target = new Map(sources);
      const edits = new Set<string>();
      const preservedAges: Plan['preservedAges'][number][] = [];
      for (const edit of change.sources ?? []) {
        if (!edit || (edit.kind !== 'set' && edit.kind !== 'remove' && edit.kind !== 'terrain')) return invalid;
        const id: string = edit.kind === 'set' ? edit.source?.id : edit.id;
        if (!validId(id) || edits.has(id)) return invalid;
        edits.add(id);
        const previous = target.get(id);
        if (edit.kind === 'remove') {
          if (!target.delete(id)) return missing;
          continue;
        }
        if (!validateTerrain(edit.terrain)) return invalid;
        if (edit.kind === 'terrain') {
          if (!previous) return missing;
          const next = createSource(previous.source, edit.terrain);
          target.set(id, next);
          preservedAges.push({ previous, next });
          continue;
        }
        if (!validateSource(edit.source) || edit.terrain.present[centerColumn] !== 1) return invalid;
        target.set(id, createSource(edit.source, edit.terrain));
      }
      if (target.size > sourceLimit) return invalid;
      const prepared = Object.freeze({ worldRevision: change.worldRevision });
      const sorted = stableSources(target);
      candidates.set(prepared, { revision: change.worldRevision, expectedRevision: revision,
        nextWeather, sources: sorted, ordered: [...sorted.values()], preservedAges });
      return { ok: true, prepared };
    },
    publish(prepared: Handle, simTick: number): typeof succeeded | Failure {
      if (disposed) return closed;
      if (pending) return busy;
      const plan = candidates.get(prepared);
      if (!plan || plan.expectedRevision !== revision || simTick < 1 || simTick !== readAdmitTick()) return stale;
      pending = plan;
      candidates.delete(prepared);
      return succeeded;
    },
    step() {
      if (disposed) return;
      if (pending) {
        for (let index = 0; index < pending.preservedAges.length; index++) {
          const { previous, next } = pending.preservedAges[index]!;
          next.age = previous.age;
        }
        revision = pending.revision;
        weather = pending.nextWeather;
        setDirection(weather);
        sources = pending.sources;
        ordered = pending.ordered;
        pending = undefined;
      }
      localTick++;
      for (let index = 0; index < ordered.length; index++) {
        const source = ordered[index]!;
        source.age++;
        source.solve(weather.rainRate, windX, windZ, readWaterSurface);
      }
    },
    read() {
      return disposed ? null : {
        simTick: localTick,
        worldRevision: revision,
        weather: { ...weather },
        sources: ordered.map(entry => ({
          id: entry.source.id,
          ageTicks: entry.age,
          burningCells: entry.burningCells,
          waterCoveredCells: entry.waterCoveredCells,
          seedHasTerrain: entry.seedHasTerrain,
        })),
      };
    },
    sampleSource(id: string, cellX: number, cellZ: number, out: SourceSample) {
      const source = sources.get(id);
      if (disposed || !source || !Number.isInteger(cellX) || !Number.isInteger(cellZ) ||
          cellX < 0 || cellZ < 0 || cellX >= gridSize || cellZ >= gridSize) return false;
      out.simTick = localTick;
      out.worldRevision = revision;
      source.sample(cellX, cellZ, out);
      return true;
    },
    sampleAt(xMeters: number, yMeters: number, zMeters: number, out: PointSample) {
      if (disposed || !inRange(xMeters, -10_100, 10_100) || !inRange(yMeters, -10_100, 10_100) ||
          !inRange(zMeters, -10_100, 10_100)) return false;
      const water = readWaterSurface(xMeters, zMeters);
      out.simTick = localTick;
      out.worldRevision = revision;
      out.rainRate = weather.rainRate;
      out.windSpeedMetersPerSecond = weather.windSpeedMetersPerSecond;
      out.windYawDegrees = weather.windYawDegrees;
      out.waterDepthMeters = Number.isFinite(water) ? Math.max(0, water - yMeters) : 0;
      out.burning = false;
      for (let index = 0; index < ordered.length; index++) {
        if (ordered[index]!.burningAt(xMeters, yMeters, zMeters)) {
          out.burning = true;
          break;
        }
      }
      return true;
    },
    exportState(): Archive | null {
      return disposed || pending ? null : { schemaVersion: 1, worldRevision: revision, localTick,
        ages: ordered.map(entry => ({ id: entry.source.id, ageTicks: entry.age })) };
    },
    close() { disposed = true; pending = undefined; },
  };
}
