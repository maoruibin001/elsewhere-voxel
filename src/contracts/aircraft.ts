import type { Aabb } from './world.ts';

export const aircraftTemplateId = 'aircraft-v1';
export const aircraftTemplateBounds: Aabb = { min: [-7, -1, -4], max: [7, 4, 7] };

/** Canonical v1 layout shared by model expansion and old-save part recovery. */
export const aircraftGeometry = [
  { id: 'fuselage', min: [-1, 0, -4], max: [1, 2, 5], materialId: 'steel' },
  { id: 'nose', min: [-1, 0, 5], max: [1, 1, 6], materialId: 'metal' },
  { id: 'propeller', min: [0, -1, 6], max: [1, 3, 7], materialId: 'armor' },
  { id: 'propeller-left', min: [-3, 0, 6], max: [0, 1, 7], materialId: 'armor' },
  { id: 'propeller-right', min: [1, 0, 6], max: [4, 1, 7], materialId: 'armor' },
  { id: 'left-wing', min: [-7, 0, -1], max: [-1, 1, 2], materialId: 'steel' },
  { id: 'right-wing', min: [1, 0, -1], max: [7, 1, 2], materialId: 'steel' },
  { id: 'cockpit', min: [-1, 2, 1], max: [1, 3, 4], materialId: 'glass' },
  { id: 'tail-fin', min: [0, 2, -4], max: [1, 4, -3], materialId: 'steel' },
  { id: 'left-tail', min: [-4, 1, -4], max: [-1, 2, -2], materialId: 'steel' },
  { id: 'right-tail', min: [1, 1, -4], max: [4, 2, -2], materialId: 'steel' },
] as const;
