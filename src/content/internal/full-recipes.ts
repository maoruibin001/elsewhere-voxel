// @deterministic
import type { WorldOp } from '../../contracts/command.ts';
import type {
  FullRecipeCatalogService, RecipePlacementOptions, RecipePlacementResult, TownRecipeDefinition,
} from '../../contracts/services/catalog.ts';
import type { Aabb, ChunkKey, MaterialId, PartId } from '../../contracts/world.ts';
import { collectTouchedChunks, subtractCutout } from './structured-lgg.ts';

export const townRecipes: readonly TownRecipeDefinition[] = [
  {
    recipeId: 'house',
    category: 'architecture',
    title: '标准民居小屋',
    aliases: ['小屋', '房子', '房屋', '木屋', '民居', 'house', 'cottage'],
    defaultParams: { floors: 2, widthCells: 36, depthCells: 32, floorHeightCells: 13, wallMaterial: 'plaster', roofMaterial: 'tile', doorMaterial: 'wood' },
    footprintCells: [36, 28, 32],
    requiresSupport: true,
  },
  {
    recipeId: 'pavilion',
    category: 'courtyard',
    title: '四角凉亭',
    aliases: ['凉亭', '亭子', '四角亭', 'pavilion', 'gazebo'],
    defaultParams: { sizeCells: 20, heightCells: 14, pillarMaterial: 'wood', roofMaterial: 'tile' },
    footprintCells: [20, 16, 20],
    requiresSupport: true,
  },
  {
    recipeId: 'tower',
    category: 'architecture',
    title: '石筑瞭望塔',
    aliases: ['高塔', '瞭望塔', '哨塔', '石塔', 'tower', 'watchtower'],
    defaultParams: { widthCells: 24, heightCells: 40, wallMaterial: 'stone', roofMaterial: 'tile' },
    footprintCells: [24, 42, 24],
    requiresSupport: true,
  },
  {
    recipeId: 'bridge',
    category: 'infrastructure',
    title: '拱券石桥',
    aliases: ['桥', '石桥', '木桥', '拱桥', 'bridge'],
    defaultParams: { lengthCells: 40, widthCells: 14, deckHeightCells: 6, material: 'stone' },
    footprintCells: [40, 10, 14],
    requiresSupport: false,
  },
  {
    recipeId: 'courtyard',
    category: 'courtyard',
    title: '折线围合小院',
    aliases: ['小院', '院子', '庭院', '折线小院', 'courtyard'],
    defaultParams: { widthCells: 48, depthCells: 44, wallHeightCells: 10, wallMaterial: 'limestone' },
    footprintCells: [48, 10, 44],
    requiresSupport: true,
  },
  {
    recipeId: 'wall',
    category: 'architecture',
    title: '院墙段',
    aliases: ['墙', '院墙', '短墙', '石墙', 'wall'],
    defaultParams: { lengthCells: 24, thicknessCells: 2, heightCells: 10, material: 'stone' },
    footprintCells: [24, 10, 2],
    requiresSupport: true,
  },
  {
    recipeId: 'gate',
    category: 'architecture',
    title: '门廊牌坊',
    aliases: ['门廊', '大门', '牌坊', '拱门', 'gate', 'archway'],
    defaultParams: { widthCells: 24, depthCells: 8, heightCells: 16, material: 'stone' },
    footprintCells: [24, 16, 8],
    requiresSupport: true,
  },
  {
    recipeId: 'crate',
    category: 'physics',
    title: '可推木箱',
    aliases: ['箱子', '木箱', '可推的箱子', '推箱', 'crate', 'box'],
    defaultParams: { sizeCells: 4, material: 'wood' },
    footprintCells: [4, 4, 4],
    requiresSupport: true,
  },
  {
    recipeId: 'sphere',
    category: 'physics',
    title: '可滚石球',
    aliases: ['球', '石球', '铁球', '滚球', 'sphere', 'ball'],
    defaultParams: { diameterCells: 4, material: 'stone' },
    footprintCells: [4, 4, 4],
    requiresSupport: true,
  },
  {
    recipeId: 'chair',
    category: 'prop',
    title: '靠背木椅',
    aliases: ['椅子', '木椅', '座椅', 'chair'],
    defaultParams: { material: 'wood' },
    footprintCells: [4, 5, 4],
    requiresSupport: true,
  },
  {
    recipeId: 'lamp',
    category: 'prop',
    title: '庭院立灯',
    aliases: ['路灯', '灯架', '立灯', '石灯', 'lamp', 'lantern'],
    defaultParams: { heightCells: 12, postMaterial: 'bronze', headMaterial: 'glass' },
    footprintCells: [3, 12, 3],
    requiresSupport: true,
  },
  {
    recipeId: 'fountain',
    category: 'courtyard',
    title: '庭院喷泉池',
    aliases: ['喷泉', '水池', '喷水池', 'fountain'],
    defaultParams: { sizeCells: 16, rimHeightCells: 3, material: 'limestone' },
    footprintCells: [16, 8, 16],
    requiresSupport: true,
  },
];

function rotateLocalBox(local: Aabb, sizeX: number, sizeZ: number, yawQuarter: 0 | 1 | 2 | 3): Aabb {
  const [x0, y0, z0] = local.min;
  const [x1, y1, z1] = local.max;
  switch (yawQuarter) {
    case 0:
      return local;
    case 1:
      return { min: [sizeZ - z1, y0, x0], max: [sizeZ - z0, y1, x1] };
    case 2:
      return { min: [sizeX - x1, y0, sizeZ - z1], max: [sizeX - x0, y1, sizeZ - z0] };
    case 3:
      return { min: [z0, y0, sizeX - x1], max: [z1, y1, sizeX - x0] };
  }
}

interface RawPart {
  readonly partId: PartId;
  readonly box: Aabb;
  readonly cutout?: Aabb;
  readonly materialId: MaterialId;
}

function buildSingleInstanceParts(recipe: TownRecipeDefinition, params: Record<string, unknown>): {
  readonly ok: true;
  readonly size: readonly [number, number, number];
  readonly parts: readonly RawPart[];
  readonly doorway?: Aabb;
} | { readonly ok: false; readonly message: string } {
  switch (recipe.recipeId) {
    case 'house': {
      const floors = Number(params.floors ?? 2);
      if (!Number.isInteger(floors) || floors < 1 || floors > 30) {
        return { ok: false, message: 'House floors must be an integer in [1, 30]' };
      }
      const w = Number(params.widthCells ?? 36); // 9.0 m
      const d = Number(params.depthCells ?? 32); // 8.0 m
      const fh = Number(params.floorHeightCells ?? 13); // 3.25 m
      if (!Number.isInteger(w) || !Number.isInteger(d) || !Number.isInteger(fh) || w < 16 || d < 16 || fh < 10) {
        return { ok: false, message: 'House dimensions are invalid' };
      }
      const wallMat = String(params.wallMaterial ?? 'plaster');
      const roofMat = String(params.roofMaterial ?? 'tile');
      const doorMat = String(params.doorMaterial ?? 'wood');
      const parts: RawPart[] = [];
      // Passable front doorway: 6 cells (1.5m) wide, 10 cells (2.5m) tall (>= capsule 0.7m+0.2m & 1.8m+0.1m)
      const doorX0 = Math.floor(w / 2) - 3;
      const doorX1 = doorX0 + 6;
      const doorway: Aabb = { min: [doorX0, 1, 0], max: [doorX1, 11, 1] };

      for (let f = 0; f < floors; f++) {
        const y0 = f * fh;
        const y1 = y0 + fh;
        const stairHole: Aabb | undefined = f > 0 ? { min: [2, y0, 2], max: [8, y0 + 1, 14] } : undefined;
        parts.push({ partId: `floor.${f}`, box: { min: [0, y0, 0], max: [w, y0 + 1, d] }, cutout: stairHole, materialId: 'wood' });

        // Front wall (z = 0..1) with doorway on ground floor or window on upper floors
        const frontCutout: Aabb = f === 0
          ? doorway
          : { min: [doorX0, y0 + 4, 0], max: [doorX1, y0 + 9, 1] };
        parts.push({ partId: `wall.front.${f}`, box: { min: [0, y0 + 1, 0], max: [w, y1, 1] }, cutout: frontCutout, materialId: wallMat });
        if (f === 0) {
          // Door frame lintel trim
          parts.push({ partId: 'door.front', box: { min: [doorX0 - 1, 1, 0], max: [doorX1 + 1, 12, 1] }, cutout: doorway, materialId: doorMat });
        } else {
          parts.push({ partId: `window.front.${f}`, box: frontCutout, materialId: 'glass' });
        }

        // Back wall with automatic per-floor window
        const backWin: Aabb = { min: [Math.floor(w / 2) - 3, y0 + 4, d - 1], max: [Math.floor(w / 2) + 3, y0 + 9, d] };
        parts.push({ partId: `wall.back.${f}`, box: { min: [0, y0 + 1, d - 1], max: [w, y1, d] }, cutout: backWin, materialId: wallMat });
        parts.push({ partId: `window.back.${f}`, box: backWin, materialId: 'glass' });

        // East & West walls
        const westWin: Aabb = { min: [0, y0 + 4, Math.floor(d / 2) - 3], max: [1, y0 + 9, Math.floor(d / 2) + 3] };
        const eastWin: Aabb = { min: [w - 1, y0 + 4, Math.floor(d / 2) - 3], max: [w, y0 + 9, Math.floor(d / 2) + 3] };
        parts.push({ partId: `wall.west.${f}`, box: { min: [0, y0 + 1, 1], max: [1, y1, d - 1] }, cutout: westWin, materialId: wallMat });
        parts.push({ partId: `wall.east.${f}`, box: { min: [w - 1, y0 + 1, 1], max: [w, y1, d - 1] }, cutout: eastWin, materialId: wallMat });

        // Internal stairs connecting floor f to f + 1 (1-cell = 0.25m step rise)
        if (f < floors - 1) {
          for (let s = 0; s < fh - 1; s++) {
            parts.push({
              partId: `stairs.main.${f}.${s}`,
              box: { min: [2, y0 + 1 + s, 2 + s], max: [6, y0 + 2 + s, 4 + s] },
              materialId: 'wood',
            });
          }
        }
      }
      const roofY = floors * fh;
      parts.push({ partId: 'roof', box: { min: [0, roofY, 0], max: [w, roofY + 2, d] }, materialId: roofMat });
      return { ok: true, size: [w, roofY + 2, d], parts, doorway };
    }
    case 'pavilion': {
      const s = Number(params.sizeCells ?? 20);
      const h = Number(params.heightCells ?? 14);
      const parts: RawPart[] = [
        { partId: 'base', box: { min: [0, 0, 0], max: [s, 1, s] }, materialId: 'stone' },
        { partId: 'pillar.nw', box: { min: [1, 1, 1], max: [3, h, 3] }, materialId: 'wood' },
        { partId: 'pillar.ne', box: { min: [s - 3, 1, 1], max: [s - 1, h, 3] }, materialId: 'wood' },
        { partId: 'pillar.sw', box: { min: [1, 1, s - 3], max: [3, h, s - 1] }, materialId: 'wood' },
        { partId: 'pillar.se', box: { min: [s - 3, 1, s - 3], max: [s - 1, h, s - 1] }, materialId: 'wood' },
        { partId: 'roof', box: { min: [0, h, 0], max: [s, h + 2, s] }, materialId: 'tile' },
      ];
      return { ok: true, size: [s, h + 2, s], parts };
    }
    case 'tower': {
      const w = Number(params.widthCells ?? 24);
      const h = Number(params.heightCells ?? 40);
      const door: Aabb = { min: [Math.floor(w / 2) - 3, 1, 0], max: [Math.floor(w / 2) + 3, 11, 2] };
      const parts: RawPart[] = [
        { partId: 'base', box: { min: [0, 0, 0], max: [w, 1, w] }, materialId: 'stone' },
        { partId: 'shaft', box: { min: [0, 1, 0], max: [w, h, w] }, cutout: { min: [2, 1, 2], max: [w - 2, h - 1, w - 2] }, materialId: 'stone' },
        { partId: 'roof', box: { min: [0, h, 0], max: [w, h + 2, w] }, materialId: 'tile' },
      ];
      return { ok: true, size: [w, h + 2, w], parts, doorway: door };
    }
    case 'bridge': {
      const len = Number(params.lengthCells ?? 40);
      const wid = Number(params.widthCells ?? 14);
      const dh = Number(params.deckHeightCells ?? 6);
      const parts: RawPart[] = [
        { partId: 'abutment.west', box: { min: [0, 0, 0], max: [4, dh, wid] }, materialId: 'stone' },
        { partId: 'abutment.east', box: { min: [len - 4, 0, 0], max: [len, dh, wid] }, materialId: 'stone' },
        { partId: 'deck', box: { min: [0, dh, 0], max: [len, dh + 1, wid] }, materialId: 'stone' },
        { partId: 'rail.north', box: { min: [0, dh + 1, 0], max: [len, dh + 4, 1] }, materialId: 'stone' },
        { partId: 'rail.south', box: { min: [0, dh + 1, wid - 1], max: [len, dh + 4, wid] }, materialId: 'stone' },
      ];
      return { ok: true, size: [len, dh + 4, wid], parts };
    }
    case 'courtyard': {
      const w = Number(params.widthCells ?? 48);
      const d = Number(params.depthCells ?? 44);
      const h = Number(params.wallHeightCells ?? 10);
      const frontGate: Aabb = { min: [Math.floor(w / 2) - 4, 0, 0], max: [Math.floor(w / 2) + 4, h, 2] };
      const sideGate: Aabb = { min: [0, 0, Math.floor(d / 2) - 3], max: [2, h, Math.floor(d / 2) + 3] };
      const parts: RawPart[] = [
        { partId: 'wall.front', box: { min: [0, 0, 0], max: [w, h, 2] }, cutout: frontGate, materialId: 'limestone' },
        { partId: 'door.front', box: { min: [frontGate.min[0], h - 2, 0], max: [frontGate.max[0], h, 2] }, materialId: 'brick' },
        { partId: 'wall.west', box: { min: [0, 0, 2], max: [2, h, d - 2] }, cutout: sideGate, materialId: 'limestone' },
        { partId: 'wall.east', box: { min: [w - 2, 0, 2], max: [w, h, d - 2] }, materialId: 'limestone' },
        { partId: 'wall.back', box: { min: [0, 0, d - 2], max: [w, h, d] }, materialId: 'limestone' },
        { partId: 'screen.inner', box: { min: [Math.floor(w / 2) - 8, 0, 12], max: [Math.floor(w / 2) + 8, h - 2, 14] }, materialId: 'plaster' },
      ];
      return { ok: true, size: [w, h, d], parts, doorway: { min: [frontGate.min[0], 0, 0], max: [frontGate.max[0], h - 2, 2] } };
    }
    case 'gate': {
      const w = Number(params.widthCells ?? 24);
      const d = Number(params.depthCells ?? 8);
      const h = Number(params.heightCells ?? 16);
      const opening: Aabb = { min: [6, 0, 0], max: [w - 6, h - 4, d] };
      return {
        ok: true,
        size: [w, h, d],
        parts: [{ partId: 'arch.main', box: { min: [0, 0, 0], max: [w, h, d] }, cutout: opening, materialId: 'stone' }],
        doorway: opening,
      };
    }
    case 'wall': {
      const len = Number(params.lengthCells ?? 24);
      const th = Number(params.thicknessCells ?? 2);
      const h = Number(params.heightCells ?? 10);
      return {
        ok: true,
        size: [len, h, th],
        parts: [{ partId: 'wall.segment', box: { min: [0, 0, 0], max: [len, h, th] }, materialId: String(params.material ?? 'stone') }],
      };
    }
    case 'crate': {
      const s = Number(params.sizeCells ?? 4);
      return {
        ok: true,
        size: [s, s, s],
        parts: [{ partId: 'crate.body', box: { min: [0, 0, 0], max: [s, s, s] }, materialId: String(params.material ?? 'wood') }],
      };
    }
    case 'sphere': {
      const s = Number(params.diameterCells ?? 4);
      return {
        ok: true,
        size: [s, s, s],
        parts: [{ partId: 'sphere.body', box: { min: [0, 0, 0], max: [s, s, s] }, materialId: String(params.material ?? 'stone') }],
      };
    }
    case 'chair': {
      return {
        ok: true,
        size: [4, 5, 4],
        parts: [
          { partId: 'chair.seat', box: { min: [0, 0, 0], max: [4, 2, 4] }, materialId: 'wood' },
          { partId: 'chair.back', box: { min: [0, 2, 3], max: [4, 5, 4] }, materialId: 'wood' },
        ],
      };
    }
    case 'lamp': {
      const h = Number(params.heightCells ?? 12);
      return {
        ok: true,
        size: [3, h, 3],
        parts: [
          { partId: 'lamp.post', box: { min: [1, 0, 1], max: [2, h - 2, 2] }, materialId: 'bronze' },
          { partId: 'lamp.head', box: { min: [0, h - 2, 0], max: [3, h, 3] }, materialId: 'glass' },
        ],
      };
    }
    case 'fountain': {
      const s = Number(params.sizeCells ?? 16);
      return {
        ok: true,
        size: [s, 8, s],
        parts: [
          { partId: 'basin.floor', box: { min: [0, 0, 0], max: [s, 1, s] }, materialId: 'limestone' },
          { partId: 'basin.rim', box: { min: [0, 1, 0], max: [s, 3, s] }, cutout: { min: [2, 1, 2], max: [s - 2, 3, s - 2] }, materialId: 'limestone' },
          { partId: 'basin.water', box: { min: [2, 1, 2], max: [s - 2, 2, s - 2] }, materialId: 'water' },
          { partId: 'column.center', box: { min: [Math.floor(s / 2) - 1, 1, Math.floor(s / 2) - 1], max: [Math.floor(s / 2) + 1, 8, Math.floor(s / 2) + 1] }, materialId: 'stone' },
        ],
      };
    }
    default:
      return { ok: false, message: `Unsupported recipe ${recipe.recipeId}` };
  }
}

export const fullRecipeCatalog: FullRecipeCatalogService = {
  listRecipes() {
    return townRecipes;
  },

  resolveAlias(query) {
    const normalized = query.normalize('NFKC').trim().toLowerCase();
    if (!normalized) return null;
    for (const r of townRecipes) {
      if (r.recipeId === normalized || r.title.toLowerCase() === normalized) return r;
      if (r.aliases.some((alias) => alias.toLowerCase() === normalized)) return r;
    }
    return null;
  },

  compilePlacement(options: RecipePlacementOptions): RecipePlacementResult {
    const recipe = this.resolveAlias(options.recipeOrAlias);
    if (!recipe) {
      return { ok: false, code: 'UNKNOWN_RECIPE', message: `Unknown recipe or alias: ${options.recipeOrAlias}` };
    }
    const count = options.arrayCount ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 32) {
      return { ok: false, code: 'INVALID_PARAMS', message: 'arrayCount must be an integer in [1, 32]' };
    }
    const built = buildSingleInstanceParts(recipe, { ...recipe.defaultParams, ...(options.params ?? {}) });
    if (!built.ok) return { ok: false, code: 'INVALID_PARAMS', message: built.message };

    const yaw = options.yawQuarter ?? 0;
    const rotSizeX = yaw % 2 === 0 ? built.size[0] : built.size[2];
    const rotSizeZ = yaw % 2 === 0 ? built.size[2] : built.size[0];
    const step = options.arrayStepCells ?? [rotSizeX + 4, 0, 0];

    const ops: WorldOp[] = [];
    const touchedChunks = new Set<ChunkKey>();
    const outParts: { readonly partId: PartId; readonly boundsCells: Aabb; readonly materialId: MaterialId }[] = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let firstDoorway: Aabb | undefined;

    for (let idx = 0; idx < count; idx++) {
      const ox = options.originCells[0] + step[0] * idx;
      const oy = options.originCells[1] + step[1] * idx;
      const oz = options.originCells[2] + step[2] * idx;
      const baseFootprint: Aabb = { min: [ox, oy - 1, oz], max: [ox + rotSizeX, oy, oz + rotSizeZ] };
      if (recipe.requiresSupport && options.hasSupport && !options.hasSupport(baseFootprint)) {
        return { ok: false, code: 'UNSUPPORTED_PLACEMENT', message: `Placement at [${ox},${oy},${oz}] lacks solid ground support` };
      }

      if (idx === 0 && built.doorway) {
        const rd = rotateLocalBox(built.doorway, built.size[0], built.size[2], yaw);
        firstDoorway = { min: [rd.min[0] + ox, rd.min[1] + oy, rd.min[2] + oz], max: [rd.max[0] + ox, rd.max[1] + oy, rd.max[2] + oz] };
      }

      for (const part of built.parts) {
        const rb = rotateLocalBox(part.box, built.size[0], built.size[2], yaw);
        const worldBox: Aabb = { min: [rb.min[0] + ox, rb.min[1] + oy, rb.min[2] + oz], max: [rb.max[0] + ox, rb.max[1] + oy, rb.max[2] + oz] };
        let worldCut: Aabb | undefined;
        if (part.cutout) {
          const rc = rotateLocalBox(part.cutout, built.size[0], built.size[2], yaw);
          worldCut = { min: [rc.min[0] + ox, rc.min[1] + oy, rc.min[2] + oz], max: [rc.max[0] + ox, rc.max[1] + oy, rc.max[2] + oz] };
        }
        const pieces = subtractCutout(worldBox, worldCut);
        const partId = count === 1 ? part.partId : `${part.partId}@${idx}`;
        outParts.push({ partId, boundsCells: worldBox, materialId: part.materialId });
        minX = Math.min(minX, worldBox.min[0]); minY = Math.min(minY, worldBox.min[1]); minZ = Math.min(minZ, worldBox.min[2]);
        maxX = Math.max(maxX, worldBox.max[0]); maxY = Math.max(maxY, worldBox.max[1]); maxZ = Math.max(maxZ, worldBox.max[2]);
        for (const piece of pieces) {
          ops.push({ type: 'fillBox', aabb: piece, materialId: part.materialId });
          collectTouchedChunks(piece, touchedChunks);
        }
      }
    }

    if (ops.length > 4096 || touchedChunks.size > 256) {
      return { ok: false, code: 'RESOURCE_LIMIT', message: 'Recipe expansion exceeded single-transaction chunk/box budget' };
    }

    return {
      ok: true,
      recipeId: recipe.recipeId,
      patch: {
        ops,
        touchedChunks: [...touchedChunks].sort(),
        touchedEntities: [],
        dependencies: { worldRevision: options.worldRevision },
      },
      boundsCells: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      parts: outParts,
      ...(firstDoorway ? { doorwayCells: firstDoorway } : {}),
    };
  },
};
