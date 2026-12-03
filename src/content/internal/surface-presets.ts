import type { MaterialDef, Vec3 } from '../../contracts/world.ts';
import type { SurfaceCategory, SurfacePreset } from '../../contracts/services/material.ts';
import { bronzeSurfacePresetData } from './surface-presets/bronze.ts';

type PresetData = readonly [
  id: string, name: string, category: SurfaceCategory, color: string,
  roughness: number, metallic: number, density: number, emissive?: number,
];

const palette: readonly PresetData[] = [
  ['stone-limestone', '石灰石', 'stone', '#b3a280', 0.76, 0, 2500],
  ['stone-slate', '板岩', 'stone', '#344451', 0.72, 0, 2780],
  ['stone-brick', '红砖', 'stone', '#9e4b37', 0.86, 0, 1880],
  ['wood-oak', '橡木', 'wood', '#96744d', 0.63, 0, 710],
  ['wood-walnut', '胡桃木', 'wood', '#563826', 0.56, 0, 640],
  ['wood-painted', '漆木', 'wood', '#497678', 0.46, 0, 680],
  ['metal-steel', '钢', 'metal', '#a3acba', 0.24, 1, 7850],
  ['metal-brass', '黄铜', 'metal', '#c99452', 0.33, 1, 8500],
  bronzeSurfacePresetData,
  ['metal-rust', '锈铁', 'metal', '#8e5033', 0.81, 0.52, 7700],
  ['cloth-linen', '亚麻', 'cloth', '#c4b597', 0.96, 0, 290],
  ['cloth-red', '红布', 'cloth', '#a33145', 0.92, 0, 320],
  ['cloth-blue', '蓝布', 'cloth', '#305182', 0.91, 0, 320],
  ['glass-clear', '透明玻璃', 'glass', '#d6edf2', 0.07, 0, 2480],
  ['glass-amber', '琥珀玻璃', 'glass', '#e0a15d', 0.18, 0, 2520],
  ['glass-frosted', '磨砂玻璃', 'glass', '#bad0d9', 0.44, 0, 2500],
  ['emissive-warm', '暖色发光', 'emissive', '#ff914a', 0.35, 0, 2250, 5],
  ['emissive-cool', '冷色发光', 'emissive', '#52bfff', 0.36, 0, 2250, 5],
  ['emissive-green', '绿色发光', 'emissive', '#61ed9b', 0.36, 0, 2250, 5],
];

function linearChannel(color: string, offset: number): number {
  const srgb = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export const surfacePresets: readonly SurfacePreset[] = Object.freeze(palette.map((row) => {
  const [id, name, category, baseColor, roughness, metallic, density, emissive = 0] = row;
  const tint: Vec3 = Object.freeze([
    linearChannel(baseColor, 1), linearChannel(baseColor, 3), linearChannel(baseColor, 5),
  ] as const);
  const preset = Object.freeze({ id, revision: 1 });
  const material: MaterialDef = Object.freeze({
    id, baseColor, roughness, metallic, density, semanticClass: 'surface/' + category,
    flammable: category === 'wood' || category === 'cloth',
  });
  return Object.freeze({
    ...preset, name, material,
    appearance: Object.freeze({ preset, category, tint, roughness, metallic, emissive, normalStrength: 0.25, wetness: 0 }),
  });
}));

export const legacyStoneMaterial: MaterialDef = Object.freeze({
  id: 'stone', baseColor: '#8f8a7d', roughness: 0.88, metallic: 0, density: 2500, semanticClass: 'surface/stone',
});
