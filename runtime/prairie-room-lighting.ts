import type { World } from '@forgeax/engine/ecs';
import { PointLight } from '@forgeax/engine/render';
import { Transform } from '@forgeax/engine/scene';

const roomLightColor = [1, 0.95, 0.84] as const;
const roomLightSpacing = 0.95;
const roomLightRange = 3.2;

/** Diffuse room fill for the followed floor. The sun remains the shadow source. */
export function createPrairieRoomLighting(world: World) {
  function spawn(x: number, y: number, z: number, intensity: number) {
    return world.spawn(
      { component: Transform, data: { pos: [x, y, z] } },
      { component: PointLight, data: { color: roomLightColor, intensity, range: roomLightRange, decay: 1 } },
    ).unwrap();
  }

  let lights: readonly [ReturnType<typeof spawn>, ReturnType<typeof spawn>] | undefined;
  let previousX = 0;
  let previousY = 0;
  let previousZ = 0;
  let previousIntensity = 0;

  return {
    show(x: number, y: number, z: number, sunIntensity: number) {
      const intensity = Math.min(2.2, sunIntensity * 0.63);
      if (lights) {
        if (x !== previousX || y !== previousY || z !== previousZ) {
          world.set(lights[0], Transform, { pos: [x, y, z - roomLightSpacing] }).unwrap();
          world.set(lights[1], Transform, { pos: [x, y, z + roomLightSpacing] }).unwrap();
        }
        if (intensity !== previousIntensity) {
          world.set(lights[0], PointLight, { intensity }).unwrap();
          world.set(lights[1], PointLight, { intensity }).unwrap();
        }
      } else {
        lights = [spawn(x, y, z - roomLightSpacing, intensity), spawn(x, y, z + roomLightSpacing, intensity)];
      }
      previousX = x;
      previousY = y;
      previousZ = z;
      previousIntensity = intensity;
    },

    hide() {
      if (!lights) return;
      world.despawn(lights[0]).unwrap();
      world.despawn(lights[1]).unwrap();
      lights = undefined;
    },
  };
}
