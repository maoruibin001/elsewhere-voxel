import type { EnvironmentState, Vec3 } from '../contracts/world.ts';

const defaultFogFalloff = 0.02 * Math.LN2;

function record(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) return null;
  const keys = Reflect.ownKeys(value);
  if (!required.every(key => keys.includes(key)) || !keys.every(key => typeof key === 'string' &&
    (required.includes(key) || optional.includes(key)) && Object.getOwnPropertyDescriptor(value, key)?.enumerable === true &&
    'value' in Object.getOwnPropertyDescriptor(value, key)!)) return null;
  return value as Record<string, unknown>;
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function color(value: unknown): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3 || Reflect.ownKeys(value).length !== 4 ||
      !inRange(value[0], 0, 1) || !inRange(value[1], 0, 1) || !inRange(value[2], 0, 1)) return null;
  return Object.freeze([value[0], value[1], value[2]] as const);
}

/** Converts density at the authored height to the fixed renderer's height-zero reference. */
export function environmentFogDensityAtZero(fog: EnvironmentState['fog']): number {
  return fog.density === 0 ? 0 : fog.density * Math.exp(fog.height * environmentFogFalloff(fog));
}

export function environmentFogFalloff(fog: EnvironmentState['fog']): number {
  return fog.falloff ?? defaultFogFalloff;
}

export function normalizeEnvironmentState(value: unknown): EnvironmentState | null {
  const input = record(value, ['preset', 'sunAzimuth', 'sunElevation', 'fog', 'exposure', 'sky'], ['sunIntensity', 'sunColor']);
  if (!input) return null;
  const { preset, sunAzimuth, sunElevation, exposure, sky, sunIntensity } = input;
  if (typeof preset !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/u.test(preset) ||
      !inRange(sunAzimuth, -2 * Math.PI, 2 * Math.PI) || !inRange(sunElevation, -Math.PI / 2, Math.PI / 2) ||
      !inRange(exposure, -10, 10) || (sky !== 'clear' && sky !== 'atmosphere') ||
      (Object.hasOwn(input, 'sunIntensity') && !inRange(sunIntensity, 0, 150_000))) return null;
  const sunColor = Object.hasOwn(input, 'sunColor') ? color(input.sunColor) : undefined;
  if (sunColor === null) return null;

  const fogInput = record(input.fog, ['density', 'height'], ['falloff', 'color']);
  if (!fogInput) return null;
  const { density, height, falloff } = fogInput;
  if (!inRange(density, 0, 0.1) || !inRange(height, -1000, 1000) ||
      (Object.hasOwn(fogInput, 'falloff') && !inRange(falloff, 0.001, 2))) return null;
  const fogColor = Object.hasOwn(fogInput, 'color') ? color(fogInput.color) : undefined;
  if (fogColor === null) return null;
  const fog = Object.freeze({ density, height, ...(typeof falloff === 'number' ? { falloff } : {}),
    ...(fogColor ? { color: fogColor } : {}) });
  const effectiveFog = environmentFogDensityAtZero(fog);
  if (!Number.isFinite(effectiveFog) || effectiveFog > 1e35 || (density > 0 && Math.fround(effectiveFog) === 0)) return null;

  return Object.freeze({ preset, sunAzimuth, sunElevation, fog, exposure, sky,
    ...(typeof sunIntensity === 'number' ? { sunIntensity } : {}), ...(sunColor ? { sunColor } : {}) });
}
