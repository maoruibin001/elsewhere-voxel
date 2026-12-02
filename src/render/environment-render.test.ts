import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { Atmosphere, Camera, DirectionalLight, Fog, TONEMAP_ACES_FILMIC, TONEMAP_LINEAR, TONEMAP_NONE } from '@forgeax/engine/render';
import { scenePlugin, Transform } from '@forgeax/engine/scene';
import { EnvironmentRenderService } from '../contracts/services/environment.ts';
import type { EnvironmentState } from '../contracts/world.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';

const baseline: EnvironmentState = {
  preset: 'custom', sunAzimuth: 0, sunElevation: Math.PI / 2, fog: { density: 0, height: 0 }, exposure: 0, sky: 'clear',
};

async function fixture(tonemap: number = TONEMAP_NONE) {
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const sun = world.spawn({ component: DirectionalLight, data: { direction: [-1, 0, 0], intensity: 3, castShadow: true } }).unwrap();
  const camera = world.spawn({ component: Transform, data: { pos: [0, 1, 4] } },
    { component: Camera, data: { fov: 1.25, near: 0.1, far: 100, exposure: 2, tonemap } }).unwrap();
  const runtime = await bootstrap([module]);
  const service = runtime.read(EnvironmentRenderService);
  const session = service.bind({ world, sun, camera }, baseline);
  return { world, sun, camera, service, session, close() { session.dispose(); runtime.dispose(); } };
}

test('native Fog, Atmosphere, sun and camera columns reflect a preview and exactly restore on cancel', async () => {
  const app = await fixture();
  try {
    const initial = app.session.read();
    assert.deepEqual(initial.committed, baseline);
    assert.equal([...app.world.query({ read: [Atmosphere] }).unwrap()].length, 0);
    const set = app.session.preview({ preset: 'golden-hour', exposure: 2, fog: { density: 0.02, height: 3, falloff: 0.1 } });
    assert.ok(set.ok && set.snapshot.previewRevision !== null);
    assert.deepEqual(set.snapshot.committed, initial.committed);
    assert.equal([...app.world.query({ read: [Atmosphere] }).unwrap()].length, 1);
    const authoredFog = [...app.world.query({ read: [Fog] }).unwrap()][0]!.get(Fog);
    assert.ok(Math.abs(authoredFog.density - 0.02 * Math.exp(0.3)) < 0.000001);
    const lit = app.world.get(app.sun, DirectionalLight).unwrap();
    assert.equal(lit.intensity, 2);
    assert.equal(lit.castShadow, true);
    const lens = app.world.get(app.camera, Camera).unwrap();
    assert.equal(lens.exposure, 4);
    assert.equal(lens.tonemap, TONEMAP_LINEAR);
    assert.equal(lens.fov, 1.25);

    assert.ok(app.session.cancel().ok);
    assert.deepEqual(app.session.read(), initial);
    assert.equal([...app.world.query({ read: [Atmosphere] }).unwrap()].length, 0);
    assert.equal(app.world.get(app.camera, Camera).unwrap().exposure, 1);
    assert.equal(app.world.get(app.camera, Camera).unwrap().tonemap, TONEMAP_NONE);
    assert.equal(app.world.get(app.sun, DirectionalLight).unwrap().intensity, 3);
  } finally {
    app.close();
    assert.equal([...app.world.query({ read: [Fog] }).unwrap()].length, 0);
    assert.equal(app.world.get(app.camera, Camera).unwrap().exposure, 2);
    assert.equal(app.world.get(app.camera, Camera).unwrap().tonemap, TONEMAP_NONE);
  }
});

test('invalid parameters leave the old preview, and only a matching preview version can be committed', async () => {
  const app = await fixture();
  try {
    const night = app.session.preview({ preset: 'night' });
    assert.ok(night.ok && night.snapshot.previewRevision !== null);
    const invalid = app.session.preview({ fog: { height: 950, density: 0.09, falloff: 2 } });
    assert.ok(!invalid.ok && invalid.reason === 'INVALID_INPUT');
    assert.equal(app.session.read(), night.snapshot);
    const missing = app.session.preview({ preset: 'nonexistent-preset' });
    assert.ok(!missing.ok && missing.reason === 'PRESET_NOT_FOUND');
    const next = app.session.preview({ exposure: -2 });
    assert.ok(next.ok && next.snapshot.previewRevision !== null);
    const old = app.session.prepareCommit(night.snapshot.previewRevision);
    assert.ok(!old.ok && old.reason === 'CONFLICT');
    const prepared = app.session.prepareCommit(next.snapshot.previewRevision);
    assert.ok(prepared.ok);
    assert.equal(app.session.read().committed.exposure, 0);
    assert.ok(app.session.syncCommitted(prepared.environment).ok);
    assert.equal(app.session.read().committed.exposure, -2);
    assert.equal(app.session.read().previewRevision, null);
  } finally {
    app.close();
  }
});

test('previewing a complete saved setting replaces optional fields and cancel restores the durable setting', async () => {
  const app = await fixture();
  try {
    const night = app.service.presets().find(preset => preset.id === 'night')!.environment;
    assert.ok(app.session.syncCommitted(night).ok);
    assert.equal(app.world.get(app.camera, Camera).unwrap().exposure, Math.fround(2 ** night.exposure));
    const saved = { ...baseline, preset: 'garden', exposure: 0.5 };
    const recalled = app.session.previewState(saved);
    assert.ok(recalled.ok);
    assert.deepEqual(recalled.snapshot.visible, saved);
    assert.deepEqual(recalled.snapshot.committed, night);
    assert.equal(app.world.get(app.sun, DirectionalLight).unwrap().intensity, 3);
    assert.equal([...app.world.query({ read: [Atmosphere] }).unwrap()].length, 0);
    assert.ok(app.session.cancel().ok);
    assert.deepEqual(app.session.read().visible, night);
    assert.equal([...app.world.query({ read: [Atmosphere] }).unwrap()].length, 1);
  } finally {
    app.close();
  }
});

test('manual exposure preserves an existing tone map and zero EV preserves the original camera graph', async () => {
  const app = await fixture(TONEMAP_ACES_FILMIC);
  try {
    assert.ok(app.session.preview({ exposure: 10 }).ok);
    assert.equal(app.world.get(app.camera, Camera).unwrap().exposure, 1024);
    assert.equal(app.world.get(app.camera, Camera).unwrap().tonemap, TONEMAP_ACES_FILMIC);
    assert.ok(app.session.preview({ exposure: 0 }).ok);
    assert.equal(app.world.get(app.camera, Camera).unwrap().exposure, 1);
    assert.equal(app.world.get(app.camera, Camera).unwrap().tonemap, TONEMAP_ACES_FILMIC);
  } finally {
    app.close();
    assert.equal(app.world.get(app.camera, Camera).unwrap().tonemap, TONEMAP_ACES_FILMIC);
  }
});
