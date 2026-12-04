import type { FullMaterialSpec } from '../../contracts/services/catalog.ts';

export const fullMaterialCatalog: readonly FullMaterialSpec[] = [
  { id: 'grass', label: '草原草皮', baseColor: '#4d8a3f', roughness: 0.88, metallic: 0.0, semanticClass: 'grass', densityKgPerM3: 1150, flammable: true },
  { id: 'dirt', label: '壤土', baseColor: '#6d5138', roughness: 0.92, metallic: 0.0, semanticClass: 'dirt', densityKgPerM3: 1500, flammable: false },
  { id: 'wood', label: '杉木', baseColor: '#995d39', roughness: 0.72, metallic: 0.0, semanticClass: 'wood', densityKgPerM3: 620, flammable: true },
  { id: 'stone', label: '青石', baseColor: '#7b8084', roughness: 0.84, metallic: 0.02, semanticClass: 'stone', densityKgPerM3: 2550, flammable: false },
  { id: 'brick', label: '红砖', baseColor: '#a44a38', roughness: 0.82, metallic: 0.0, semanticClass: 'stone', densityKgPerM3: 1920, flammable: false },
  { id: 'plaster', label: '白灰粉墙', baseColor: '#e4dfd5', roughness: 0.78, metallic: 0.0, semanticClass: 'stone', densityKgPerM3: 1650, flammable: false },
  { id: 'tile', label: '黛瓦', baseColor: '#3a424c', roughness: 0.65, metallic: 0.05, semanticClass: 'stone', densityKgPerM3: 2100, flammable: false },
  { id: 'limestone', label: '石灰石', baseColor: '#cfc8b8', roughness: 0.76, metallic: 0.0, semanticClass: 'stone', densityKgPerM3: 2400, flammable: false },
  { id: 'glass', label: '清玻', baseColor: '#a8d0e6', roughness: 0.08, metallic: 0.0, semanticClass: 'glass', densityKgPerM3: 2500, flammable: false },
  { id: 'metal', label: '锻钢', baseColor: '#68717a', roughness: 0.32, metallic: 0.92, semanticClass: 'metal', densityKgPerM3: 7850, flammable: false },
  { id: 'bronze', label: '古青铜', baseColor: '#8d6b3f', roughness: 0.36, metallic: 0.88, semanticClass: 'metal', densityKgPerM3: 8700, flammable: false },
  { id: 'rusted-iron', label: '锈铁', baseColor: '#7a442d', roughness: 0.82, metallic: 0.55, semanticClass: 'metal', densityKgPerM3: 7400, flammable: false },
  { id: 'water', label: '清水', baseColor: '#2c6ea3', roughness: 0.05, metallic: 0.0, semanticClass: 'water', densityKgPerM3: 1000, flammable: false },
  { id: 'fabric', label: '织物布幔', baseColor: '#b5463a', roughness: 0.9, metallic: 0.0, semanticClass: 'fabric', densityKgPerM3: 320, flammable: true },
  { id: 'foliage', label: '树冠枝叶', baseColor: '#3b7334', roughness: 0.86, metallic: 0.0, semanticClass: 'grass', densityKgPerM3: 420, flammable: true },
  { id: 'sand', label: '细砂砾', baseColor: '#c9b27e', roughness: 0.9, metallic: 0.0, semanticClass: 'dirt', densityKgPerM3: 1600, flammable: false },
];
