import { Materials } from '@forgeax/engine/render';
import type { AssetHandle } from '@forgeax/engine/types';
import type { SurfaceAppearance, SurfaceCategory } from '../../contracts/services/material.ts';
import type { SurfaceRenderService } from '../../contracts/services/surface-render.ts';

const normalMapSize = 32;
const tau = 2 * Math.PI;
const categories: readonly SurfaceCategory[] = ['stone', 'wood', 'metal', 'cloth', 'glass', 'emissive'];

function inRange(value: number, maximum: number) {
  return Number.isFinite(value) && value >= 0 && value <= maximum;
}

export function validSurfaceAppearance(value: SurfaceAppearance): boolean {
  return !!value && categories.includes(value.category) && Array.isArray(value.tint) && value.tint.length === 3 &&
    value.tint.every(channel => inRange(channel, 1)) && inRange(value.roughness, 1) && inRange(value.metallic, 1) &&
    inRange(value.emissive, 50) && inRange(value.normalStrength, 2) && inRange(value.wetness, 1);
}

export function surfaceMaterialKey(value: SurfaceAppearance): string {
  return [value.category, ...value.tint, value.roughness, value.metallic, value.emissive, value.normalStrength, value.wetness].join('/');
}

function textureHeight(category: SurfaceCategory, u: number, v: number): number {
  const x = u * tau, y = v * tau;
  switch (category) {
    case 'stone': return .6 * Math.sin(3 * x + 2 * y) + .4 * Math.sin(5 * x - 3 * y);
    case 'wood': return Math.sin(5 * y + .5 * Math.sin(x)) + .35 * Math.cos(3 * y + x);
    case 'metal': return .7 * Math.sin(4 * y) + .12 * Math.cos(3 * x - 2 * y);
    case 'cloth': return Math.sin(5 * x) * Math.sin(5 * y);
    case 'glass': return .35 * Math.sin(2 * x + y) + .2 * Math.sin(x - 3 * y);
    case 'emissive': return .45 * Math.cos(2 * x) * Math.cos(2 * y);
  }
}

function normalPixels(category: SurfaceCategory): Uint8Array {
  const data = new Uint8Array(normalMapSize * normalMapSize * 4);
  const step = 1 / normalMapSize;
  for (let y = 0; y < normalMapSize; y++) {
    for (let x = 0; x < normalMapSize; x++) {
      const u = (x + .5) * step, v = (y + .5) * step;
      const dx = (textureHeight(category, u - step, v) - textureHeight(category, u + step, v)) * .4;
      const dy = (textureHeight(category, u, v - step) - textureHeight(category, u, v + step)) * .4;
      const magnitude = Math.hypot(dx, dy, 1);
      const offset = (y * normalMapSize + x) * 4;
      data[offset] = Math.round((.5 + .5 * dx / magnitude) * 255);
      data[offset + 1] = Math.round((.5 + .5 * dy / magnitude) * 255);
      data[offset + 2] = Math.round((.5 + .5 / magnitude) * 255);
      data[offset + 3] = 255;
    }
  }
  return data;
}

export function createSurfaceMaterials(assets: Parameters<SurfaceRenderService['bind']>[0]['assets']) {
  const normals = new Map<SurfaceCategory, AssetHandle<'texture'>>();
  let sampler: AssetHandle<'sampler'> | undefined;

  function normalMap(category: SurfaceCategory) {
    let texture = normals.get(category);
    if (texture === undefined) {
      texture = assets.create({ kind: 'texture', shape: { viewDimension: '2d',
        extent: { width: normalMapSize, height: normalMapSize } }, format: 'rgba8unorm', colorSpace: 'linear',
      data: normalPixels(category), mips: { kind: 'generate' } } as const).unwrap();
      normals.set(category, texture);
    }
    sampler ??= assets.create({ kind: 'sampler', addressModeU: 'repeat', addressModeV: 'repeat',
      magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' } as const).unwrap();
    return { texture, sampler };
  }

  return {
    create(value: SurfaceAppearance) {
      const [r, g, b] = value.tint;
      // A wet surface darkens and smooths without changing its stored dry parameters.
      const damp = 1 - .28 * value.wetness;
      const roughness = value.roughness + (.075 - value.roughness) * .74 * value.wetness;
      return assets.create(Materials.standard({
        baseColor: [r * damp, g * damp, b * damp, 1], roughness, metallic: value.metallic,
        emissive: value.tint, emissiveIntensity: value.emissive,
        normalTexture: normalMap(value.category), normalScale: [value.normalStrength, value.normalStrength],
        triplanar: { space: 'object', scale: 2, sharpness: 4 },
        ...(value.category === 'glass' && { transmission: .88, thickness: .04, ior: 1.45 }),
      })).unwrap();
    },
    dispose() {
      for (const texture of normals.values()) assets.release(texture).unwrap();
      normals.clear();
      if (sampler !== undefined) assets.release(sampler).unwrap();
      sampler = undefined;
    },
  };
}
