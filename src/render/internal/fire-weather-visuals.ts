import { createConeGeometry, createMeshBuilder } from '@forgeax/engine/geometry';
import type { Vec3 } from '../../contracts/world.ts';

export const fireSide = 25;
export const fireCells = fireSide * fireSide;
export const rainLimit = 160;
export const instanceStride = 16;
const fall = 19;
const rainSpan = 17;
const rainHeight = 8.5;

export function createGroundFlameMesh() {
  const outer = createConeGeometry(.41, 1, 4).unwrap();
  const core = createConeGeometry(.23, .65, 4).unwrap();
  function section(shape: typeof outer, materialSlot: number, z: number, y: number) {
    const position = shape.attributes.position;
    if (!(position instanceof Float32Array) || !shape.indices) throw new Error('The flame mesh requires indexed f32 positions');
    return { materialSlot, indices: shape.indices,
      attributes: { ...shape.attributes, position: Float32Array.from(position, (value, index) =>
        value + (index % 3 === 1 ? y : index % 3 === 2 ? z : 0)) } };
  }
  return createMeshBuilder({ sections: [section(outer, 0, 0, .5), section(core, 1, .22, .325)],
    materialSlots: [{ slotName: 'flame-envelope', sourceKey: 'flame-envelope' },
      { slotName: 'flame-core', sourceKey: 'flame-core' }] }).build().unwrap();
}

export function createInstanceRows(count: number) {
  const rows = new Float32Array(count * instanceStride);
  for (let offset = 15; offset < rows.length; offset += instanceStride) rows[offset] = 1;
  return rows;
}

/** An inactive row retains its index for subsequent native motion pairing and emits no geometry. */
export function setFireCell(rows: Float32Array, index: number, cellWidth: number, x: number, y: number, z: number) {
  const base = index * instanceStride;
  const height = cellWidth === 0 ? 0 : Math.min(2, cellWidth * 1.4);
  const width = Math.fround(cellWidth);
  const h = Math.fround(height);
  const px = Math.fround(x), py = Math.fround(y), pz = Math.fround(z);
  if (rows[base] === width && rows[base + 5] === h && rows[base + 10] === width &&
      rows[base + 12] === px && rows[base + 13] === py && rows[base + 14] === pz) return false;
  rows[base] = rows[base + 10] = width;
  rows[base + 5] = h;
  rows[base + 12] = px;
  rows[base + 13] = py;
  rows[base + 14] = pz;
  return true;
}

const wrap = (value: number, span: number) => value - Math.floor(value / span) * span;

export function createRainDrops(seed: number) {
  const startX = new Float64Array(rainLimit);
  const startY = new Float64Array(rainLimit);
  const startZ = new Float64Array(rainLimit);
  // A low-discrepancy distribution with a seed phase avoids wall-clock and random-number dependence.
  const phase = wrap(seed, 997) / 997;
  for (let index = 0; index < rainLimit; index++) {
    startX[index] = wrap(phase + (index + .5) * .6180339887498949, 1) * rainSpan;
    startY[index] = wrap(phase + (index + .5) * .4142135623730951, 1) * rainHeight;
    startZ[index] = wrap(phase + (index + .5) * .7320508075688772, 1) * rainSpan;
  }
  return function write(rows: Float32Array, count: number, tick: number, focus: Vec3, speed: number, yawDegrees: number) {
    const yaw = yawDegrees * Math.PI / 180;
    const vx = Math.cos(yaw) * speed * .6, vz = Math.sin(yaw) * speed * .6;
    const velocity = Math.hypot(vx, fall, vz);
    const ux = vx / velocity, uy = -fall / velocity, uz = vz / velocity;
    const horizontal = Math.hypot(uy, ux);
    const rx = -uy / horizontal, ry = ux / horizontal;
    const seconds = tick / 60;
    for (let index = 0; index < rainLimit; index++) {
      const base = index * instanceStride;
      if (index >= count) {
        rows.fill(0, base, base + 15);
        continue;
      }
      rows[base] = rx;
      rows[base + 1] = ry;
      rows[base + 4] = ux;
      rows[base + 5] = uy;
      rows[base + 6] = uz;
      rows[base + 8] = ry * uz;
      rows[base + 9] = -rx * uz;
      rows[base + 10] = rx * uy - ry * ux;
      rows[base + 12] = focus[0] + wrap(startX[index]! + seconds * vx - focus[0], rainSpan) - rainSpan / 2;
      rows[base + 13] = focus[1] + wrap(startY[index]! - seconds * fall - focus[1], rainHeight) - 1;
      rows[base + 14] = focus[2] + wrap(startZ[index]! + seconds * vz - focus[2], rainSpan) - rainSpan / 2;
    }
  };
}
