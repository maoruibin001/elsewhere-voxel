import type { Aabb, MaterialId, Vec3 } from './world.ts';

export const aircraftTemplateId = 'aircraft-v1' as const;

export interface AircraftPartSpec {
  readonly id: string;
  readonly min: Vec3;
  readonly max: Vec3;
  readonly materialId: MaterialId;
}

/** Bounding box in quarter-metre cells for the compact propeller airplane template. */
export const aircraftTemplateBounds: Aabb = {
  min: [-6, 0, -5],
  max: [7, 4, 6],
};

/**
 * Canonical disjoint quarter-metre boxes for the small propeller airplane (`aircraft-v1`).
 * Nose points toward +Z; wings span X; tail fin rises along +Y.
 */
export const aircraftGeometry: readonly AircraftPartSpec[] = [
  { id: 'fuselage', min: [0, 1, -4], max: [1, 2, 3], materialId: 'plaster' },
  { id: 'nose', min: [0, 1, 3], max: [1, 2, 5], materialId: 'metal' },
  { id: 'cockpit', min: [0, 2, -1], max: [1, 3, 2], materialId: 'blue-glass' },
  { id: 'left-wing', min: [-6, 1, -1], max: [0, 2, 1], materialId: 'blue-stone' },
  { id: 'right-wing', min: [1, 1, -1], max: [7, 2, 1], materialId: 'blue-stone' },
  { id: 'tail-fin', min: [0, 2, -5], max: [1, 4, -3], materialId: 'brick' },
  { id: 'left-tail', min: [-2, 1, -5], max: [0, 2, -4], materialId: 'plaster' },
  { id: 'right-tail', min: [1, 1, -5], max: [3, 2, -4], materialId: 'plaster' },
  { id: 'propeller-hub', min: [0, 1, 5], max: [1, 2, 6], materialId: 'brass' },
  { id: 'propeller-blade-top', min: [0, 2, 5], max: [1, 4, 6], materialId: 'slate' },
  { id: 'propeller-blade-bottom', min: [0, 0, 5], max: [1, 1, 6], materialId: 'slate' },
] as const;
