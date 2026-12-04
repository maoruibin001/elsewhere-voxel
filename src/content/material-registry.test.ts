import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleDef } from '../contracts/kernel.ts';
import { MaterialRegistry, SurfacePresets, type SurfacePatch, type SurfaceScope,
  type SurfaceSelection } from '../contracts/services/material.ts';
import { CommandBus } from '../contracts/services/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';

const scope = { worldId: 'test-court', sessionEpoch: 4, worldRevision: 12, selectionToken: 'court-surfaces' } satisfies SurfaceScope;
const pillar = { worldId: scope.worldId, entityId: 'pillar', partId: 'shaft' };
const floor = { worldId: scope.worldId, entityId: 'floor' };
const limestone = { id: 'stone-limestone', revision: 1 };
const brass = { id: 'metal-brass', revision: 1 };
const expectedIds = [
  'cloth-blue', 'cloth-linen', 'cloth-red', 'emissive-cool', 'emissive-green', 'emissive-warm',
  'glass-amber', 'glass-clear', 'glass-frosted', 'metal-brass', 'metal-bronze', 'metal-rust', 'metal-steel',
  'stone-brick', 'stone-limestone', 'stone-slate', 'wood-oak', 'wood-painted', 'wood-walnut',
];

test('the module exposes all named presets, physical materials and an independent historical revision', async (t) => {
  const extension: ModuleDef = { id: 'surface-test-revision', requires: [MaterialRegistry], install(ctx) {
    const prior = ctx.use(MaterialRegistry).read({ id: 'stone-slate', revision: 1 });
    assert.ok(prior);
    const next = { id: prior.id, revision: 2 };
    ctx.extend(SurfacePresets, 'stone-slate@2', {
      ...prior, ...next, material: { ...prior.material, density: 2750 },
      appearance: { ...prior.appearance, preset: next },
    });
  } };
  const host = await bootstrap([extension, module]);
  t.after(host.dispose);
  const catalog = host.read(MaterialRegistry);
  assert.deepEqual(catalog.list().filter(preset => preset.revision === 1).map(preset => preset.id), expectedIds);
  assert.equal(new Set(catalog.list().map(preset => preset.appearance.category)).size, 6);
  assert.ok(catalog.list().every(preset => preset.material.density > 0 && preset.material.semanticClass.startsWith('surface/')));
  assert.equal(catalog.read({ id: 'stone-slate', revision: 1 })?.material.density, 2780);
  assert.equal(catalog.material('stone-slate')?.density, 2750);
  assert.equal(catalog.material('stone')?.roughness, 0.88);
  assert.equal(catalog.read({ id: 'stone-slate', revision: 99 }), undefined);
  const tinted = catalog.read(brass)!.appearance;
  assert.ok(tinted.tint[0] > tinted.tint[1] && tinted.tint[1] > tinted.tint[2]);
  assert.equal(tinted.metallic, 1);
  assert.equal(Reflect.set(tinted.tint, '0', 0), false);
});

test('the shared catalog gives bronze, brass and limestone distinct exact names and preview appearances', async (t) => {
  const host = await bootstrap([module]);
  t.after(host.dispose);
  const catalog = host.read(MaterialRegistry);
  const named = new Map(catalog.list().map(preset => [preset.name, preset]));
  const bronze = named.get('青铜');
  const brassPreset = named.get('黄铜');
  const limestonePreset = named.get('石灰石');
  assert.ok(bronze && brassPreset && limestonePreset);
  assert.deepEqual(bronze.appearance.preset, { id: 'metal-bronze', revision: 1 });
  assert.deepEqual(brassPreset.appearance.preset, brass);
  assert.deepEqual(limestonePreset.appearance.preset, limestone);
  assert.equal(catalog.material('metal-bronze')?.density, 8800);
  assert.equal(catalog.material('metal-brass')?.density, 8500);
  assert.equal(bronze.appearance.metallic, 1);
  assert.equal(bronze.appearance.roughness, 0.43);
  assert.notDeepEqual(bronze.appearance.tint, brassPreset.appearance.tint);

  const pillarPreview = catalog.bindPreview(() => ({ scope, targets: [{ ref: pillar, appearance: null }] }));
  const floorPreview = catalog.bindPreview(() => ({ scope, targets: [{ ref: floor, appearance: null }] }));
  const pillarResult = pillarPreview.preview(scope, { preset: bronze.appearance.preset });
  const floorResult = floorPreview.preview(scope, { preset: limestonePreset.appearance.preset });
  assert.ok(pillarResult.ok && floorResult.ok);
  assert.deepEqual(pillarResult.plan.changes, [{ ref: pillar, appearance: bronze.appearance }]);
  assert.deepEqual(floorResult.plan.changes, [{ ref: floor, appearance: limestonePreset.appearance }]);
  pillarPreview.cancel();
  assert.equal(pillarPreview.read(), null);
  assert.ok(floorPreview.prepareCommit(floorResult.previewRevision).ok);
});

test('preview, explicit commit preparation and cancellation do not publish or mutate the source', async (t) => {
  let publications = 0;
  const writer: ModuleDef = { id: 'surface-test-writer', provides: [CommandBus], install(ctx) {
    ctx.provide(CommandBus, { async submit() { publications++; throw new Error('preview unexpectedly wrote'); } });
  } };
  const host = await bootstrap([module, writer]);
  t.after(host.dispose);
  const catalog = host.read(MaterialRegistry);
  const selection: SurfaceSelection = { scope, targets: [{ ref: pillar, appearance: null },
    { ref: floor, appearance: catalog.read(limestone)!.appearance }] };
  const before = structuredClone(selection);
  const preview = catalog.bindPreview(() => selection);
  const tint = [0.88, 0.5, 0.12] as [number, number, number];
  const edited = preview.preview(scope, { preset: brass, values: { tint, roughness: 0.19 } });
  assert.ok(edited.ok);
  tint[0] = 0;
  assert.deepEqual(edited.plan.changes.map(change => change.ref), [floor, pillar]);
  assert.deepEqual(edited.plan.changes[1]?.appearance.tint, [0.88, 0.5, 0.12]);
  assert.equal(edited.plan.changes[0]?.appearance.metallic, 1);
  assert.equal(edited.plan.changes[0]?.appearance.roughness, 0.19);
  assert.equal(Reflect.set(edited.plan.changes[0]!.ref, 'entityId', 'stranger'), false);
  assert.equal(Reflect.set(edited.plan.scope, 'worldRevision', 0), false);
  assert.deepEqual(selection, before);
  assert.deepEqual(preview.prepareCommit(edited.previewRevision), { ok: true, plan: edited.plan });
  preview.cancel();
  assert.equal(preview.read(), null);
  assert.match(JSON.stringify(preview.prepareCommit(edited.previewRevision)), /STALE_PREVIEW/);
  assert.deepEqual(selection, before);
  assert.equal(publications, 0);
});

test('a mixed group keeps the old valid overlay when any material value is invalid', async (t) => {
  const host = await bootstrap([module]);
  t.after(host.dispose);
  const catalog = host.read(MaterialRegistry);
  const selection = { scope, targets: [{ ref: floor, appearance: catalog.read(limestone)!.appearance },
    { ref: pillar, appearance: catalog.read(brass)!.appearance }] };
  const preview = catalog.bindPreview(() => selection);
  const valid = preview.preview(scope, { values: { wetness: 0.2 } });
  assert.ok(valid.ok);
  const previous = preview.read();
  for (const values of [
    { category: 'stone' }, { preset: 'stone-limestone' }, { roughness: -1 }, { metallic: 2 }, { wetness: 2 },
    { emissive: 51 }, { normalStrength: 3 }, { normalStrength: Number.NaN }, { tint: [0, 0, 2] },
    { tint: [0, 1] }, { tint: [0, undefined, 1] }, { texture: 'invalid.png' },
    { roughness: Number.POSITIVE_INFINITY }, { metallic: '0.2' }, { roughness: undefined }, {},
  ]) {
    const answer = preview.preview(scope, { values } as SurfacePatch);
    assert.ok(!answer.ok);
    assert.equal(answer.code, 'INVALID_INPUT');
    assert.equal(preview.read(), previous);
  }
  const missing = preview.preview(scope, { preset: { id: 'metal-brass', revision: 99 } });
  assert.ok(!missing.ok);
  assert.equal(missing.code, 'UNKNOWN_PRESET');
  assert.equal(preview.read(), previous);
  const next = preview.preview(scope, { preset: limestone, values: { normalStrength: 2, emissive: 50, tint: [1, 0, 0] } });
  assert.ok(next.ok);
  assert.match(JSON.stringify(preview.prepareCommit(valid.previewRevision)), /STALE_PREVIEW/);
  assert.ok(preview.prepareCommit(next.previewRevision).ok);
});

test('same-revision selection changes and stale world scope never grant a commit', async (t) => {
  const host = await bootstrap([module]);
  t.after(host.dispose);
  let selection: SurfaceSelection | undefined = { scope, targets: [{ ref: pillar, appearance: null }] };
  const preview = host.read(MaterialRegistry).bindPreview(() => selection);
  const valid = preview.preview(scope, { preset: brass });
  assert.ok(valid.ok);
  assert.match(JSON.stringify(preview.preview({ ...scope, worldId: 'wrong-world' }, { preset: brass })), /STALE_SCOPE/);
  assert.match(JSON.stringify(preview.preview({ ...scope, selectionToken: 'forged' }, { preset: brass })), /STALE_SCOPE/);
  selection = { scope, targets: [{ ref: floor, appearance: null }] };
  assert.match(JSON.stringify(preview.prepareCommit(valid.previewRevision)), /STALE_SCOPE/);
  for (const changed of [{ worldRevision: 13 }, { sessionEpoch: 5 }, { selectionToken: 'newer-selection' }]) {
    selection = { scope: { ...scope, ...changed }, targets: [{ ref: pillar, appearance: null }] };
    assert.match(JSON.stringify(preview.prepareCommit(valid.previewRevision)), /STALE_SCOPE/);
  }
  selection = { scope, targets: [] };
  assert.match(JSON.stringify(preview.preview(scope, { preset: brass })), /EMPTY_SELECTION/);
  selection = { scope, targets: [{ ref: pillar, appearance: null }, { ref: pillar, appearance: null }] };
  assert.match(JSON.stringify(preview.preview(scope, { preset: brass })), /INVALID_INPUT/);
  selection = undefined;
  assert.match(JSON.stringify(preview.prepareCommit(valid.previewRevision)), /STALE_SCOPE/);
});
