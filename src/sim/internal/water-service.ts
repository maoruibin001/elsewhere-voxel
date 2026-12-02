import type { ModuleContext } from '../../contracts/kernel.ts';
import { FieldKinds, FieldService, type WaterRegionConfig, type WaterSample } from '../../contracts/services/field.ts';
import { createWaterField, maxWaterDepthUnits, waterStepBudgetMs } from './water-field.ts';

interface ActiveWaterRegion {
  readonly id: string;
  readonly originX: number;
  readonly originZ: number;
  readonly width: number;
  readonly height: number;
  readonly metersPerUnit: number;
  readonly revision: number;
  readonly initialTick: number;
  readonly solver: ReturnType<typeof createWaterField>;
}

function prepareRegion(config: WaterRegionConfig): ActiveWaterRegion {
  if (!config || typeof config.regionId !== 'string' || !config.regionId.trim()) {
    throw new TypeError('Water region requires an ID');
  }
  const { regionId, originCellX, originCellZ, width, height, metersPerHeightUnit, worldRevision } = config;
  if (!Number.isSafeInteger(originCellX) || !Number.isSafeInteger(originCellZ) ||
      !Number.isSafeInteger(originCellX + (width - 1)) || !Number.isSafeInteger(originCellZ + (height - 1)) ||
      !Number.isSafeInteger(worldRevision) || worldRevision < 0 ||
      !Number.isFinite(metersPerHeightUnit) || metersPerHeightUnit <= 0 ||
      !Number.isFinite(maxWaterDepthUnits * metersPerHeightUnit)) {
    throw new RangeError('Invalid water region coordinates, revision or height scale');
  }
  const solver = createWaterField(config);
  return { id: regionId, originX: originCellX, originZ: originCellZ, width, height, metersPerUnit: metersPerHeightUnit,
    revision: worldRevision, initialTick: solver.simTick, solver };
}

export function installWaterService(ctx: ModuleContext) {
  let started = false;
  let region: ActiveWaterRegion | undefined;

  /** @hot */
  function readWater(regionId: string, cellX: number, cellZ: number, target: WaterSample): boolean {
    if (!region || region.id !== regionId || !Number.isSafeInteger(cellX) || !Number.isSafeInteger(cellZ)) return false;
    const x = cellX - region.originX;
    const z = cellZ - region.originZ;
    if (x < 0 || x >= region.width || z < 0 || z >= region.height) return false;
    const depthUnits = region.solver.depthAt(x, z);
    target.simTick = region.solver.simTick;
    target.worldRevision = region.revision;
    target.depthUnits = depthUnits;
    target.depthMeters = depthUnits * region.metersPerUnit;
    target.wet = depthUnits > 0;
    return true;
  }

  ctx.extend(FieldKinds, 'water', {
    kind: 'water',
    create(options) {
      const { step, depthAt, account } = createWaterField(options);
      return { step, depthAt, account };
    },
  });
  ctx.provide(FieldService, {
    configureWater(config) {
      if (started) throw new Error('Water region configuration closes at the first simulation step');
      region = prepareRegion(config);
    },
    readWater,
    waterAccount(regionId) {
      if (!region || region.id !== regionId) return null;
      return { ...region.solver.account(), worldRevision: region.revision };
    },
  });
  ctx.schedule({
    id: 'sim.water', phase: 'sim', budgetMs: waterStepBudgetMs,
    /** @hot */
    run({ simTick }) {
      started = true;
      // The host clock starts at zero. The field clock starts at its configured seed tick.
      if (region) region.solver.step(region.initialTick + simTick);
    },
  });
  return () => {
    started = true;
    region = undefined;
  };
}
