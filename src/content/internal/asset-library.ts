// @deterministic
import type {
  AssetLibraryItem, AssetLibraryService, MountedAssetRecord,
} from '../../contracts/services/catalog.ts';
import type { Aabb, ChunkKey } from '../../contracts/world.ts';
import { collectTouchedChunks } from './structured-lgg.ts';

const curatedAssets: readonly AssetLibraryItem[] = [
  {
    assetId: 'prairie-stone-fountain',
    title: '青石双层喷泉',
    category: 'fountain',
    aliases: ['喷泉', '青石喷泉', 'fountain'],
    boundsCells: { min: [0, 0, 0], max: [16, 8, 16] },
    mountSockets: [{ socketId: 'top-finial', localOffsetMeters: [2.0, 2.0, 2.0] }],
  },
  {
    assetId: 'hex-timber-pavilion',
    title: '木构景亭',
    category: 'pavilion',
    aliases: ['景亭', '木亭', 'pavilion'],
    boundsCells: { min: [0, 0, 0], max: [20, 16, 20] },
    mountSockets: [{ socketId: 'ceiling-lantern', localOffsetMeters: [2.5, 3.25, 2.5] }],
  },
  {
    assetId: 'bronze-courtyard-lantern',
    title: '青铜庭院灯',
    category: 'lighting',
    aliases: ['青铜灯', '宫灯', '庭院灯', 'lantern'],
    boundsCells: { min: [0, 0, 0], max: [3, 12, 3] },
    mountSockets: [{ socketId: 'lamp-hook', localOffsetMeters: [0.375, 2.5, 0.375] }],
  },
  {
    assetId: 'old-pine-tree',
    title: '苍松古木',
    category: 'foliage',
    aliases: ['松树', '大树', '古松', 'tree'],
    boundsCells: { min: [0, 0, 0], max: [12, 24, 12] },
    mountSockets: [],
  },
  {
    assetId: 'counterweight-gate-mechanism',
    title: '配重升降闸门机关',
    category: 'mechanism',
    aliases: ['闸门机关', '配重门', '升降机关', 'mechanism'],
    boundsCells: { min: [0, 0, 0], max: [12, 14, 4] },
    mountSockets: [{ socketId: 'sensor-pad', localOffsetMeters: [1.5, 0.0, 2.0] }],
  },
  {
    assetId: 'carved-stone-bench',
    title: '雕花石凳',
    category: 'fixture',
    aliases: ['石凳', '长凳', 'bench'],
    boundsCells: { min: [0, 0, 0], max: [8, 3, 4] },
    mountSockets: [],
  },
];

export function createAssetLibraryService(): AssetLibraryService {
  const mounted = new Map<string, MountedAssetRecord>();

  return {
    listAssets(category) {
      return category ? curatedAssets.filter((item) => item.category === category) : curatedAssets;
    },

    findAsset(idOrAlias) {
      const q = idOrAlias.normalize('NFKC').trim().toLowerCase();
      if (!q) return null;
      return curatedAssets.find(
        (a) => a.assetId === q || a.title.toLowerCase() === q || a.aliases.some((al) => al.toLowerCase() === q),
      ) ?? null;
    },

    placeAsset(request) {
      const item = this.findAsset(request.assetId);
      if (!item) {
        return { ok: false, code: 'NOT_FOUND', message: `Asset not found: ${request.assetId}` };
      }
      if (!request.hasSupport && !request.attachTo) {
        return { ok: false, code: 'UNSUPPORTED_SURFACE', message: 'Asset placement requires ground support or valid mount socket' };
      }
      if (request.attachTo) {
        const hostRecord = mounted.get(request.attachTo.instanceId);
        const hostItem = hostRecord ? this.findAsset(hostRecord.assetId) : null;
        const socket = hostItem?.mountSockets.find((s) => s.socketId === request.attachTo!.socketId);
        if (!hostRecord || !socket) {
          return { ok: false, code: 'INVALID_SOCKET', message: `Invalid host socket ${request.attachTo.socketId}` };
        }
      }

      const ox = Math.round(request.pose.origin[0] / 0.25);
      const oy = Math.round(request.pose.origin[1] / 0.25);
      const oz = Math.round(request.pose.origin[2] / 0.25);
      const worldBox: Aabb = {
        min: [ox + item.boundsCells.min[0], oy + item.boundsCells.min[1], oz + item.boundsCells.min[2]],
        max: [ox + item.boundsCells.max[0], oy + item.boundsCells.max[1], oz + item.boundsCells.max[2]],
      };
      const touched = new Set<ChunkKey>();
      collectTouchedChunks(worldBox, touched);

      const materialByCategory = {
        fountain: 'limestone',
        pavilion: 'wood',
        lighting: 'bronze',
        foliage: 'foliage',
        mechanism: 'metal',
        fixture: 'stone',
      } as const;

      const record: MountedAssetRecord = {
        instanceId: request.instanceId,
        assetId: item.assetId,
        pose: request.pose,
        worldRevision: request.worldRevision,
        ...(request.attachTo ? { attachedTo: request.attachTo } : {}),
      };
      mounted.set(record.instanceId, record);

      return {
        ok: true,
        record,
        patch: {
          ops: [{ type: 'fillBox', aabb: worldBox, materialId: materialByCategory[item.category] }],
          touchedChunks: [...touched].sort(),
          touchedEntities: [],
          dependencies: { worldRevision: request.worldRevision },
        },
      };
    },

    exportSnapshot() {
      return [...mounted.values()].sort((a, b) => a.instanceId.localeCompare(b.instanceId));
    },

    restoreSnapshot(records) {
      mounted.clear();
      for (const r of records) mounted.set(r.instanceId, r);
    },
  };
}
