import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldContext, World } from '@forgeax/engine/ecs';
import { vec3 } from '@forgeax/engine/math';
import { Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue } from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { scenePlugin, Transform } from '@forgeax/engine/scene';
import {
  SceneReviewService, type SceneReviewCamera, type SceneReviewHost, type SceneReviewStamp,
} from '../contracts/services/scene-review.ts';
import { bootstrap } from '../kernel/index.ts';
import { module } from './index.ts';

const camera: SceneReviewCamera = {
  positionMeters: [0, 1, 0], orientation: [0, 0, 0, 1], verticalFovRadians: Math.PI / 3,
  nearMeters: 0.1, farMeters: 30, width: 1, height: 1,
};
const stamp: SceneReviewStamp = { candidateId: 'fixture-candidate', worldId: 'fixture', sessionEpoch: 1, worldRevision: 3, simTick: 9 };
const png = new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nCQAAAAASUVORK5CYII=', 'base64')],
  { type: 'image/png' });

function host(overrides: Partial<SceneReviewHost> = {}): SceneReviewHost {
  return {
    observe: () => ({ ok: true, stamp, camera }),
    raycast: () => ({ ok: true, hit: null }),
    async capture(requested) { return { stamp, frameId: 41, camera: requested, png }; },
    ...overrides,
  };
}

test('fixed SDK Rapier resolves actual blocked and clear rays, excluding the player', async () => {
  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
  const world = new World();
  await createWorldContext(world, [scenePlugin()]);
  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const releasePhysics = registerPhysicsSystems(world);
  const runtime = await bootstrap([module]);
  try {
    function box(x: number) {
      return world.spawn({ component: Transform, data: { pos: [x, 1, 0] } },
        { component: RigidBody, data: { type: RigidBodyTypeValue.static } },
        { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [0.5, 0.5, 0.5] } }).unwrap();
    }
    const avatar = box(1);
    const wall = box(3);
    world.update(1 / 60);
    const service = runtime.read(SceneReviewService).bind(host({
      capture() { throw new Error('This native fixture has no GPU.'); },
      raycast({ fromMeters, direction, distanceMeters }) {
        const hit = physics.raycast(vec3.create(...fromMeters), vec3.create(...direction), distanceMeters,
          undefined, { excludeEntities: [avatar] });
        if (!hit) return { ok: true, hit: null };
        assert.equal(hit.entity, wall);
        return { ok: true, hit: { pointMeters: [hit.point[0]!, hit.point[1]!, hit.point[2]!],
          distanceMeters: hit.timeOfImpact, ref: { worldId: stamp.worldId, entityId: 'fixture-wall' } } };
      },
    }));
    const blocked = service.sightline({ toMeters: [5, 1, 0] });
    assert.ok(blocked.ok && blocked.blocked && !blocked.visible);
    assert.deepEqual(blocked.pointMeters, [2.5, 1, 0]);
    assert.equal(blocked.distanceMeters, 2.5);
    assert.equal(blocked.ref?.entityId, 'fixture-wall');
    const visible = service.sightline({ toMeters: [5, 1, 2] });
    assert.ok(visible.ok && visible.visible && !visible.blocked);
    assert.deepEqual(visible.pointMeters, [5, 1, 2]);
    assert.equal(visible.distanceMeters, Math.hypot(5, 2));
    assert.equal(visible.ref, null);
  } finally {
    runtime.dispose();
    releasePhysics();
  }
});

test('busy, broken and stale native ray input returns explicit failure', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(SceneReviewService);
    const trace = { toMeters: [4, 1, 0] } as const;
    let revision = 3;
    const cases = [
      [host({ observe: () => ({ ok: false, reason: 'BUSY', message: 'preview' }) }), 'BUSY'],
      [host({ raycast() { throw new Error('fixture'); } }), 'RAYCAST_FAILED'],
      [host({ raycast: () => ({ ok: true, hit: { pointMeters: [2, 2, 0], distanceMeters: 2, ref: null } }) }), 'INVALID_READBACK'],
      [host({ observe: () => ({ ok: true, stamp: { ...stamp, worldRevision: revision }, camera }),
        raycast() { revision++; return { ok: true, hit: null }; } }), 'STALE_VIEW'],
    ] as const;
    for (const [source, reason] of cases) {
      const result = service.bind(source).sightline(trace);
      assert.ok(!result.ok && result.reason === reason);
    }
    const toSelf = service.bind(host()).sightline({ toMeters: camera.positionMeters });
    assert.ok(!toSelf.ok && toSelf.reason === 'INVALID_INPUT');
  } finally {
    runtime.dispose();
  }
});

test('completed PNG fixtures compare only when the actual fixed projections agree', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(SceneReviewService).bind(host());
    const first = await service.capture({ requestId: 'a' });
    const second = await service.capture({ requestId: 'b', camera: { ...camera, orientation: [0, 0, 0, -1] } });
    const different = await service.capture({ requestId: 'c', camera: { ...camera, verticalFovRadians: 0.5 } });
    assert.ok(first.ok && second.ok && different.ok);
    assert.equal(first.capture.frameId, 41);
    assert.equal(first.capture.cameraKey, second.capture.cameraKey);
    assert.equal(service.compare(first.capture, second.capture).ok, true);
    const mismatch = service.compare(first.capture, different.capture);
    assert.ok(!mismatch.ok && mismatch.reason === 'CAMERA_MISMATCH');
    assert.equal(service.compare(first.capture, { ...second.capture }).ok, false);
  } finally {
    runtime.dispose();
  }
});

test('capture does not publish malformed, stale, mismatched or cancelled frames', async () => {
  const runtime = await bootstrap([module]);
  try {
    const service = runtime.read(SceneReviewService);
    const abort = new AbortController();
    const cases = [
      [host({ async capture(requested) { return { stamp, camera: requested, frameId: 41, png: png.slice(0, 24, 'image/png') }; } }), 'INVALID_READBACK'],
      [host({ async capture() { return { stamp: { ...stamp, sessionEpoch: 77 }, frameId: 41, camera, png }; } }), 'STALE_VIEW'],
      [host({ async capture() { return { stamp, frameId: 41, camera: { ...camera, nearMeters: 0.2 }, png }; } }), 'CAMERA_MISMATCH'],
      [host({ async capture() { abort.abort(); return { stamp, frameId: 41, camera, png }; } }), 'CANCELLED'],
    ] as const;
    for (const [source, reason] of cases) {
      const result = await service.bind(source).capture({ requestId: 'fixture', signal: abort.signal });
      assert.ok(!result.ok && result.reason === reason);
    }
  } finally {
    runtime.dispose();
  }
});
