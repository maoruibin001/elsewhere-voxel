import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AssetLibraryService, FullRecipeCatalogService, Materials, Recipes, StructuredLggCompilerService,
} from '../contracts/services/catalog.ts';
import { bootstrap } from '../kernel/index.ts';
import { module as contentModule } from './index.ts';

test('BL-03 structured LGG compiler expands define/use, repeat, and doorway cutouts with stable member paths', async () => {
  const rt = await bootstrap([contentModule], { seed: 0 });
  const lgg = rt.read(StructuredLggCompilerService);
  const allowed = new Set(['stone', 'wood', 'limestone', 'brick', 'plaster', 'tile', 'glass']);

  const res = lgg.compileTree(
    'arcade-plan',
    { min: [0, 0, 0], max: [32, 16, 12] },
    [
      {
        moduleId: 'arcade',
        boundsCells: { min: [0, 0, 0], max: [32, 16, 12] },
        dependsOn: [],
        root: {
          kind: 'group',
          id: 'main',
          children: [
            {
              kind: 'define',
              templateId: 'arch-bay',
              body: {
                kind: 'leaf',
                id: 'bay-wall',
                boundsCells: { min: [0, 0, 0], max: [8, 12, 4] },
                cutoutCells: { min: [2, 0, 0], max: [6, 9, 4] },
                materialId: 'stone',
                semanticRole: 'archway',
              },
            },
            {
              kind: 'repeat',
              id: 'bays',
              count: 3,
              stepCells: [10, 1, 0],
              body: { kind: 'use', id: 'inst', templateId: 'arch-bay' },
            },
          ],
        },
      },
    ],
    { worldRevision: 3, allowedMaterials: allowed },
  );

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.members.length, 3);
    assert.equal(res.members[0]!.memberPath, 'arcade/main/bays[0]/inst/bay-wall');
    assert.ok(res.patch.ops.length >= 9);
    assert.equal(res.moduleRanges.length, 1);
  }
});

test('BL-05 full town recipe catalog compiles 1-30 floor houses, aliases, arrays, and rejects unsupported air placement', async () => {
  let matCount = 0;
  let recCount = 0;
  const rt = await bootstrap([
    contentModule,
    {
      id: 'z-catalog-probe', requires: [FullRecipeCatalogService],
      install(ctx) {
        matCount = ctx.registry(Materials).list().length;
        recCount = ctx.registry(Recipes).list().length;
      },
    },
  ], { seed: 0 });
  const catalog = rt.read(FullRecipeCatalogService);
  assert.equal(catalog.listRecipes().length, 12);
  assert.equal(recCount, 12);
  assert.equal(matCount, 16);

  const tallHouse = catalog.compilePlacement({
    recipeOrAlias: '小屋',
    params: { floors: 30 },
    originCells: [0, 0, 0],
    worldRevision: 1,
    hasSupport: () => true,
  });
  assert.equal(tallHouse.ok, true);
  if (tallHouse.ok) {
    assert.equal(tallHouse.boundsCells.max[1], 30 * 13 + 2);
    assert.ok(tallHouse.doorwayCells);
  }

  const unsupported = catalog.compilePlacement({
    recipeOrAlias: '凉亭',
    originCells: [0, 20, 0],
    worldRevision: 1,
    hasSupport: () => false,
  });
  assert.equal(unsupported.ok, false);
  if (!unsupported.ok) assert.equal(unsupported.code, 'UNSUPPORTED_PLACEMENT');
});

test('BL-07 asset library validates support, socket mounting, and snapshot restore', async () => {
  const rt = await bootstrap([contentModule], { seed: 0 });
  const lib = rt.read(AssetLibraryService);
  assert.ok(lib.listAssets().length >= 6);

  const noSupport = lib.placeAsset({
    instanceId: 'fountain-bad',
    assetId: '喷泉',
    pose: { origin: [0, 5, 0], yawQuarter: 0 },
    worldRevision: 2,
    hasSupport: false,
  });
  assert.equal(noSupport.ok, false);

  const fountain = lib.placeAsset({
    instanceId: 'fountain-1',
    assetId: '喷泉',
    pose: { origin: [4, 0, 4], yawQuarter: 0 },
    worldRevision: 2,
    hasSupport: true,
  });
  assert.equal(fountain.ok, true);

  const lanternOnTop = lib.placeAsset({
    instanceId: 'lantern-top',
    assetId: '青铜灯',
    pose: { origin: [6, 2, 6], yawQuarter: 0 },
    worldRevision: 3,
    hasSupport: false,
    attachTo: { instanceId: 'fountain-1', socketId: 'top-finial' },
  });
  assert.equal(lanternOnTop.ok, true);
  assert.equal(lib.exportSnapshot().length, 2);
});
