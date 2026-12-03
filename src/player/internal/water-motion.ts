import type { PlayerMotionPort } from '../../contracts/services/player-input.ts';
import type { WaterImmersionSample } from '../../contracts/services/water-world.ts';

export function createWaterMotionSampler() {
  const feet: [number, number, number] = [0, 0, 0];
  const sample: WaterImmersionSample = {
    simTick: 0, worldRevision: 0, depthUnits: 0, depthMeters: 0, wet: false,
    blocked: false, floorMeters: 0, surfaceMeters: 0, firstWetTick: -1,
    immersionMeters: 0, immersionRatio: 0, speedScale: 1, contact: 'dry',
  };

  /** @hot */
  function readHorizontalScale(motion: Pick<PlayerMotionPort, 'readWaterBody' | 'readWaterWorld'> | undefined): number {
    if (!motion?.readWaterBody) return 1;
    const field = motion.readWaterWorld?.();
    if (!field) return 1;
    const bodyHeight = motion.readWaterBody(feet);
    if (!Number.isFinite(bodyHeight) || bodyHeight <= 0) return 1;
    // Reused result storage must never make a missing write look like this step's sample.
    sample.speedScale = NaN;
    if (!field.sampleImmersion(feet, bodyHeight, sample)) return 1;
    const scale = sample.speedScale;
    return scale >= 0 && scale <= 1 ? scale : 1;
  }
  return readHorizontalScale;
}
