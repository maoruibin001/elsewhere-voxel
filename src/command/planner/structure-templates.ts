import { aircraftGeometry, aircraftTemplateId, aircraftTemplateBounds } from '../../contracts/aircraft.ts';
import {
  birdGeometry, birdMotionModes, birdTemplateBounds, birdTemplateId,
  defaultBirdFlightIntent, defaultPonyTrotIntent, defaultPonyWalkIntent, defaultStaticMotionIntent,
  ponyGeometry, ponyMotionModes, ponyStandardX, ponyStandardY, ponyStandardZ,
  ponyTemplateId, ponyV2Bounds, ponyV2Geometries, ponyV2TemplateId,
} from '../../contracts/autonomous-motion.ts';
import type { LggModule, LggPlan } from '../../contracts/command.ts';
import type { Vec3 } from '../../contracts/world.ts';
import { isRecord } from './json.ts';

export { aircraftTemplateId, birdMotionModes, birdTemplateId, ponyMotionModes, ponyTemplateId, ponyV2TemplateId };
export const ponySizes = ['small', 'standard'] as const;
export const ponyCoats = ['chestnut', 'dark', 'light'] as const;

const aircraftAirframeModules = ['nose', 'left-wing', 'right-wing', 'cockpit', 'tail-fin', 'left-tail', 'right-tail'] as const;

const paletteV1 = {
  chestnut: { body: 'clay', mane: 'soil', muzzle: 'wood' },
  dark: { body: 'soil', mane: 'slate', muzzle: 'wood' },
  light: { body: 'plaster', mane: 'wood', muzzle: 'clay' },
} as const;

const paletteV2 = {
  chestnut: { body: 'clay', mane: 'soil', muzzle: 'sandstone', hoof: 'slate' },
  dark: { body: 'soil', mane: 'slate', muzzle: 'wood', hoof: 'slate' },
  light: { body: 'plaster', mane: 'sandstone', muzzle: 'limestone', hoof: 'slate' },
} as const;

export function expandStructureTemplate(value: unknown): { plan: LggPlan; modules: readonly LggModule[] } | undefined {
  if (!isRecord(value)) return undefined;
  if (value.template === aircraftTemplateId && Object.keys(value).length === 1) {
    return {
      plan: {
        planId: aircraftTemplateId, title: '飞机', mobility: 'flying',
        bounds: aircraftTemplateBounds,
        modules: aircraftGeometry.map(({ id: moduleId, min, max }) => ({
          moduleId, bounds: { min: [...min], max: [...max] },
          dependsOn: moduleId === 'fuselage' ? [] :
            moduleId.startsWith('propeller') ? aircraftAirframeModules : ['fuselage'],
        })),
      },
      modules: aircraftGeometry.map(({ id: moduleId, materialId }) => ({
        moduleId, revision: 1, description: { kind: 'grid-box-v1', materialId },
      })),
    };
  }
  if (value.template === birdTemplateId && Object.keys(value).length === 2) {
    const birdMotion = birdMotionModes.find(mode => mode === value.motion);
    if (!birdMotion) return undefined;
    const isStatic = birdMotion === 'static';
    return {
      plan: {
        planId: birdTemplateId,
        title: '小鸟',
        mobility: isStatic ? 'static' : 'flying',
        motionIntent: isStatic ? defaultStaticMotionIntent : { ...defaultBirdFlightIntent, pattern: birdMotion },
        bounds: birdTemplateBounds,
        modules: birdGeometry.map(({ id: moduleId, min, max }) => ({
          moduleId, bounds: { min: [...min], max: [...max] }, dependsOn: moduleId === 'torso' ? [] : ['torso'],
        })),
      },
      modules: birdGeometry.map(({ id: moduleId, materialId }) => ({
        moduleId, revision: 1, description: { kind: 'grid-box-v1', materialId },
      })),
    };
  }
  const keyCount = Object.keys(value).length;
  if ((keyCount !== 3 && keyCount !== 4) || (value.template !== ponyTemplateId && value.template !== ponyV2TemplateId)) {
    return undefined;
  }
  const size = ponySizes.find(size => size === value.size);
  const coat = ponyCoats.find(coat => coat === value.coat);
  const motion = keyCount === 4 ? ponyMotionModes.find(mode => mode === value.motion) : 'static';
  if (!size || !coat || !motion) return undefined;

  const motionIntentField = motion === 'walk'
    ? { motionIntent: defaultPonyWalkIntent }
    : motion === 'trot'
      ? { motionIntent: defaultPonyTrotIntent }
      : {};

  if (value.template === ponyV2TemplateId) {
    const parts = ponyV2Geometries[size];
    const colors = paletteV2[coat];
    const bounds = ponyV2Bounds[size];
    return {
      plan: {
        planId: ponyV2TemplateId,
        title: '小马',
        mobility: 'static',
        ...motionIntentField,
        bounds: { min: [...bounds.min], max: [...bounds.max] },
        modules: parts.map(({ id: moduleId, min, max }) => ({
          moduleId, bounds: { min: [...min], max: [...max] }, dependsOn: [],
        })),
      },
      modules: parts.map(({ id: moduleId, role }) => ({
        moduleId,
        revision: 1,
        description: { kind: 'grid-box-v1', materialId: colors[role] },
      })),
    };
  }

  function coordinates(point: Vec3): Vec3 {
    if (size === 'small') return [...point];
    return [ponyStandardX[point[0] + 1]!, ponyStandardY[point[1]]!, ponyStandardZ[point[2] + 4]!];
  }

  const colors = paletteV1[coat];
  return {
    plan: {
      planId: ponyTemplateId,
      title: '小马',
      mobility: 'static',
      ...motionIntentField,
      bounds: { min: coordinates([-1, 0, -4]), max: coordinates([2, 6, 4]) },
      modules: ponyGeometry.map(({ id: moduleId, min, max }) => ({
        moduleId, bounds: { min: coordinates(min), max: coordinates(max) }, dependsOn: [],
      })),
    },
    modules: ponyGeometry.map(({ id: moduleId }) => ({
      moduleId,
      revision: 1,
      description: {
        kind: 'grid-box-v1',
        materialId: moduleId === 'mane' || moduleId === 'tail' ? colors.mane
          : moduleId === 'muzzle' ? colors.muzzle : colors.body,
      },
    })),
  };
}
