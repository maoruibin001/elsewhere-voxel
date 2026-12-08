import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, FixedTime, World } from '@forgeax/engine/ecs';
import { createBoxGeometry, createMeshBuilder, meshFromInterleaved, unpackMeshBin } from '@forgeax/engine/geometry';
import { vec3 } from '@forgeax/engine/math';
import {
  CharacterController, Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue,
} from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import {
  Camera, DirectionalLight, DirectionalShadowFilterValue, Materials, MeshFilter, MeshRenderer, ShadowParticipation,
} from '@forgeax/engine/render';
import { ChildOf, Transform, propagateTransforms, scenePlugin } from '@forgeax/engine/scene';
import { err, ok } from '@forgeax/engine/types';
import { drawReadyFrame } from './ready-render-frame.mjs';
import { createPrairieRoomLighting } from './runtime/prairie-room-lighting.js';
import { propellerQuaternion, splitAircraftPropeller } from './runtime/aircraft-propeller.js';
import { eulerYXZQuat, evaluatePlayerIdlePose } from './runtime/player-idle-motion.js';
import { createAutonomousMotionHost } from './runtime/autonomous-motion-host.js';
import { birdCorridorBounds } from './src/contracts/autonomous-motion.js';
import {
  computePushableImpulse, PUSHABLE_AWAKE_SPEED_EPSILON, PUSHABLE_SETTLE_DISPLACEMENT_EPSILON, pushableBodyTuning,
} from './runtime/pushable-prop.js';
import { aircraftCorridorBounds, aircraftOrbitPeriodTicks, aircraftOrbitRadiusMeters } from './src/contracts/services/stored-structures.js';

const cell = 0.25;
const floorCells = 9;
const defaultSunIntensity = 3.3;
const start = [0.125, 0.54, 6.5];
const playerCapsule = { radiusMeters: 0.23, halfSegmentMeters: 0.26 };
const followFov = Math.PI / 3.15;
const placeholder = [[-1, -100, -1, 0, -99, 0]];
const prairieTrees = [
  [-5.5, 1, 1.2], [6, -1, 0.8], [-8, -6, 1.4], [7, -9, 1.2], [11, -13, 1], [-12, -15, 1.35],
];
const houseWalls = [
  { id: 'wall-north', name: '北墙', regions: [0] },
  { id: 'wall-west', name: '西墙', regions: [1] },
  { id: 'wall-east', name: '东墙', regions: [2] },
  { id: 'wall-south', name: '南墙', regions: [3, 4, 5] },
];
const houseMaterialParts = [
  ...houseWalls,
  { id: 'roof', name: '屋顶', regions: [6] },
  { id: 'floor-and-stairs', name: '楼板和楼梯' },
];
const houseMaterialSlots = houseMaterialParts.map(({ id, name }) => ({ sourceKey: id, slotName: name }));
function regionsForHouse(floors) {
  const height = floorCells * floors;
  const boxes = [
    [-10, 0, -11, 10, height, -10],
    [-10, 0, -10, -9, height, 10],
    [9, 0, -10, 10, height, 10],
    [-10, 0, 10, -2, height, 11],
    [3, 0, 10, 10, height, 11],
    [-2, 8, 10, 3, height, 11],
    [-10, height, -11, 10, height + 1, 11],
  ];
  if (floors > 1) {
    const slab = floorCells - 1;
    boxes.push(
      [-9, slab, -10, 3, floorCells, 10],
      [8, slab, -10, 9, floorCells, 10],
      [3, slab, 8, 8, floorCells, 10],
    );
    for (let step = 1; step <= floorCells; step++) {
      const edge = 8 - step * 2;
      boxes.push([3, 0, edge, 8, step, edge + 2]);
    }
  }
  return boxes;
}

function surfaceMesh(regions) {
  const vertices = [];
  const indices = [];
  for (const [xmin, ymin, zmin, xmax, ymax, zmax] of regions) {
    const dimensions = [(xmax - xmin) * cell, (ymax - ymin) * cell, (zmax - zmin) * cell];
    const [cx, cy, cz] = [(xmin + xmax) * cell / 2, (ymin + ymax) * cell / 2, (zmin + zmax) * cell / 2];
    const geometry = createBoxGeometry(...dimensions).unwrap();
    const { position, normal, uv } = geometry.attributes;
    const offset = vertices.length / 8;
    for (let i = 0; i < position.length / 3; i++) {
      vertices.push(
        position[i * 3] + cx, position[i * 3 + 1] + cy, position[i * 3 + 2] + cz,
        normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2], uv[i * 2], uv[i * 2 + 1],
      );
    }
    for (const index of geometry.indices) indices.push(index + offset);
  }
  return meshFromInterleaved(Float32Array.from(vertices), Uint16Array.from(indices)).unwrap();
}

function materialShell(regions) {
  const sections = houseMaterialParts.map((part, materialSlot) => {
    const section = part.regions ? part.regions.map(index => regions[index]).filter(Boolean) : regions.slice(7);
    if (!section.length) return { materialSlot };
    const position = [], normal = [], uv = [], indices = [];
    for (const [xmin, ymin, zmin, xmax, ymax, zmax] of section) {
      const offset = position.length / 3;
      const center = [(xmin + xmax) * cell / 2, (ymin + ymax) * cell / 2, (zmin + zmax) * cell / 2];
      const box = createBoxGeometry((xmax - xmin) * cell, (ymax - ymin) * cell, (zmax - zmin) * cell).unwrap();
      for (const [index, value] of box.attributes.position.entries()) position.push(value + center[index % 3]);
      normal.push(...box.attributes.normal);
      uv.push(...box.attributes.uv);
      for (const index of box.indices) indices.push(index + offset);
    }
    return { materialSlot, indices, attributes: { position: Float32Array.from(position), normal: Float32Array.from(normal),
      uv: Float32Array.from(uv) } };
  });
  return createMeshBuilder({ sections, materialSlots: houseMaterialSlots }).build().unwrap();
}

function boundsForRegions(regions, house) {
  const offset = [house.x, 0, house.z];
  const min = offset.map((value, axis) => value + cell * Math.min(...regions.map(region => region[axis])));
  const max = offset.map((value, axis) => value + cell * Math.max(...regions.map(region => region[axis + 3])));
  return { min, max };
}

function boundsForStructureOps(ops) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const op of ops) {
    minX = Math.min(minX, op.aabb.min[0] * cell);
    minY = Math.min(minY, op.aabb.min[1] * cell);
    minZ = Math.min(minZ, op.aabb.min[2] * cell);
    maxX = Math.max(maxX, op.aabb.max[0] * cell);
    maxY = Math.max(maxY, op.aabb.max[1] * cell);
    maxZ = Math.max(maxZ, op.aabb.max[2] * cell);
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

const pitch = angle => [Math.sin(angle / 2), 0, 0, Math.cos(angle / 2)];
const yawQuat = angle => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
function wrapAngleDiff(target, current) {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}
const doorCenter = [0.125, 0, 2.66];
function cameraRotation(angle, yaw) {
  const half = angle / 2, cos = Math.cos(yaw / 2), sin = Math.sin(yaw / 2);
  return [Math.sin(half) * cos, Math.cos(half) * sin, -Math.sin(half) * sin, Math.cos(half) * cos];
}

let doorwayGeometryPromise;
function loadDoorwayGeometry() {
  doorwayGeometryPromise ??= (async () => {
    const response = await fetch('/doorway.meshbin');
    if (!response.ok) throw new Error('固定 Modeling 门框资产未找到');
    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
    if (digest !== '61294e53caaaa35a29c11099db4e3d83be7b9a567b29af12c64045fde2d33774')
      throw new Error('Modeling 门框版本不匹配');
    return unpackMeshBin(bytes, 'mesh/doorway').unwrap();
  })();
  return doorwayGeometryPromise;
}

let rapierPromise;
function loadRapierModule() {
  rapierPromise ??= loadRapier3D().then(loaded => {
    if ('code' in loaded) throw loaded;
    return loaded;
  });
  return rapierPromise;
}

function createPrairieRenderer(canvas, attachmentCapture) {
  return createRenderer(canvas, { renderBackend: 'webgpu', ...attachmentCapture?.rendererOptions }, {
    shaderManifestUrl: '/shaders/manifest.json',
  }).then(result => result.unwrap());
}

export function preloadPrairieResources(canvas, { preloadRenderer = false } = {}) {
  const doorway = loadDoorwayGeometry();
  const rapier = loadRapierModule();
  const renderer = preloadRenderer ? createPrairieRenderer(canvas) : undefined;
  doorway.catch(() => {});
  rapier.catch(() => {});
  renderer?.catch(() => {});
  let consumed = false;
  return {
    consume() {
      if (consumed) return undefined;
      consumed = true;
      return { doorway, rapier, renderer };
    },
    dispose() {
      if (consumed || !renderer) return;
      consumed = true;
      void renderer.then(instance => {
        try { instance.dispose(); }
        catch (error) { console.error('清理预加载草原渲染器失败', error); }
      }, () => {});
    },
  };
}

export async function createPrairieScene(canvas, createCaptureSource, fullCaptureHost, structureHost, previewService, levelBase,
  environmentService, surfaceRenderService, preloaded, motionService, motionOptions) {
  const attachmentCapture = fullCaptureHost?.createAttachments({ width: canvas.width, height: canvas.height });
  const reused = preloaded?.consume();
  let rendererPromise;
  if (reused?.renderer) {
    if (attachmentCapture) {
      void reused.renderer.then(instance => {
        try { instance.dispose(); }
        catch (error) { console.error('清理未使用的预加载渲染器失败', error); }
      }, () => {});
      rendererPromise = createPrairieRenderer(canvas, attachmentCapture);
    } else {
      rendererPromise = reused.renderer;
    }
  } else {
    rendererPromise = createPrairieRenderer(canvas, attachmentCapture);
  }
  const [doorwayGeometry, renderer, rapier] = await Promise.all([
    reused?.doorway ?? loadDoorwayGeometry(),
    rendererPromise,
    reused?.rapier ?? loadRapierModule(),
  ]);
  const world = new World();
  const worldContext = await createWorldContext(world, [scenePlugin()]);
  const assets = new AssetRegistry();
  for (const { kind, decoder } of defaultAssetDecoderContributions) assets.installDecoder(kind, decoder);
  world.bindAssets(assets).unwrap();

  const physics = createRapier3DPhysicsWorld(rapier);
  world.insertResource(PhysicsWorldResource, physics);
  const releasePhysics = registerPhysicsSystems(world);
  let renderError;
  renderer.subscribe(event => {
    if (event.kind === 'error') renderError = event.error.code;
  });

  const shape = geometry => assets.create(geometry).unwrap();
  const box = (x, y, z) => shape(createBoxGeometry(x, y, z).unwrap());
  const material = (baseColor, roughness = 0.85) => assets.create(
    Materials.standard({ baseColor, metallic: 0, roughness }),
  ).unwrap();
  const dirt = material([0.21, 0.27, 0.13, 1]);
  const grass = material([0.2, 0.38, 0.19, 1]);
  const trail = material([0.43, 0.35, 0.2, 1]);
  const trunk = material([0.30, 0.14, 0.065, 1]);
  const foliage = material([0.17, 0.36, 0.23, 1]);
  const wall = material([0.62, 0.42, 0.23, 1]);
  const beam = material([0.69, 0.42, 0.16, 1]);
  const materialScene = surfaceRenderService?.bind({ world, assets });
  const shellMaterials = materialScene ? houseMaterialSlots.map(() => wall) : [wall];
  const clothes = material([0.95, 0.42, 0.18, 1]);
  const doorMaterials = new Map();
  function doorTint(value) {
    if (!doorMaterials.has(value))
      doorMaterials.set(value, material([...value.slice(1).match(/../g).map(hex => parseInt(hex, 16) / 255), 1]));
    return doorMaterials.get(value);
  }

  const surfaceLabels = attachmentCapture ? new Map() : undefined;
  let surfaceSnapshot;
  let waterSurface;
  let fireWeatherSurface;
  let boundFireField;
  let drawnFireWeather;
  const weatherFocus = [0, 0, 0];
  function spawnVisual(handle, materials, pos, components, instance, part, semantic, draws) {
    const entity = world.spawn(
      { component: Transform, data: { pos } },
      { component: MeshFilter, data: { assetHandle: handle } },
      { component: MeshRenderer, data: { materials, ...(materialScene && { preparePipelines: true }) } },
      ...components,
    ).unwrap();
    if (surfaceLabels) {
      surfaceLabels.set(entity, { entityKey: entity, instance, part, semantic, draws });
      surfaceSnapshot = undefined;
    }
    return entity;
  }
  const fixedBody = { component: RigidBody, data: { type: RigidBodyTypeValue.static } };
  const receiveShadowOnly = { component: ShadowParticipation, data: { cast: false, receive: true } };
  const groundTop = levelBase ? -0.75 : 0;
  const terrain = spawnVisual(box(128, 0.25, 128), [dirt], [0, groundTop - 0.125, 0], [
    fixedBody,
    receiveShadowOnly,
    { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [64, 0.125, 64] } },
  ], 'prairie/ground', 'prairie/ground/surface', 'terrain/soil');
  if (!levelBase) {
    const turf = box(44, 0.02, 58);
    spawnVisual(turf, [grass], [-23, 0.001, -17], [receiveShadowOnly], 'prairie/west-lawn', 'prairie/west-lawn/surface', 'terrain/grass');
    spawnVisual(turf, [grass], [23, 0.001, -17], [receiveShadowOnly], 'prairie/east-lawn', 'prairie/east-lawn/surface', 'terrain/grass');
    spawnVisual(box(1.65, 0.019, 35), [trail], [0.125, 0.002, 13.1], [receiveShadowOnly], 'prairie/trail', 'prairie/trail/surface', 'terrain/path');
    const woodShape = box(0.35, 1.6, 0.35);
    const leavesShape = box(1.34, 1.12, 1.34);
    for (const [x, z, height] of prairieTrees) {
      const tree = `prairie/tree/${x},${z}`;
      spawnVisual(woodShape, [trunk], [x, 0.79, z], [
        fixedBody,
        { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [0.18, 0.8, 0.18] } },
      ], tree, `${tree}/trunk`, 'vegetation/trunk');
      spawnVisual(leavesShape, [foliage], [x, 1.2 + height, z], [], tree, `${tree}/crown`, 'vegetation/leaves');
      spawnVisual(leavesShape, [foliage], [x + 0.28, 0.65 + height, z - 0.2], [], tree, `${tree}/branch`, 'vegetation/leaves');
    }
  }
  const doorway = shape({ kind: 'mesh', ...doorwayGeometry });
  const hidden = shape(surfaceMesh(placeholder));

  // Authoritative Rapier KCC capsule body + 14-part articulated shadow-casting voxel humanoid
  const player = world.spawn(
    { component: Transform, data: { pos: [...start] } },
    { component: MeshFilter, data: { assetHandle: hidden } },
    { component: MeshRenderer, data: { materials: [clothes] } },
    { component: ShadowParticipation, data: { cast: false, receive: false } },
    { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
    { component: Collider, data: { shape: ColliderShapeValue.capsule,
      radius: playerCapsule.radiusMeters, halfHeight: playerCapsule.halfSegmentMeters } },
    { component: CharacterController, data: {} },
  ).unwrap();

  const skinMat = material([0.93, 0.76, 0.62, 1], 0.72);
  const hairMat = material([0.23, 0.14, 0.09, 1], 0.82);
  const eyeMat = material([0.10, 0.13, 0.18, 1], 0.35);
  const jacketMat = material([0.17, 0.46, 0.79, 1], 0.68);
  const packMat = material([0.72, 0.44, 0.19, 1], 0.74);
  const bedrollMat = material([0.89, 0.82, 0.64, 1], 0.86);
  const beltMat = material([0.26, 0.17, 0.11, 1], 0.65);
  const pantsMat = material([0.20, 0.26, 0.36, 1], 0.80);
  const bootMat = material([0.32, 0.19, 0.10, 1], 0.70);
  const playerFootOffset = -(playerCapsule.radiusMeters + playerCapsule.halfSegmentMeters);
  const playerRig = world.spawn(
    { component: Transform, data: { pos: [0, playerFootOffset, 0], quat: [0, 0, 0, 1] } },
    { component: ChildOf, data: { parent: player } },
  ).unwrap();
  function spawnHumanoidPart(parent, dims, mat, pos, partName) {
    return spawnVisual(box(dims[0], dims[1], dims[2]), [mat], pos, [
      { component: ChildOf, data: { parent } },
    ], 'prairie/player', `prairie/player/${partName}`, 'player/body');
  }
  spawnHumanoidPart(playerRig, [0.30, 0.33, 0.18], jacketMat, [0, 0.545, 0], 'torso');
  spawnHumanoidPart(playerRig, [0.31, 0.05, 0.19], beltMat, [0, 0.37, 0], 'belt');
  spawnHumanoidPart(playerRig, [0.23, 0.25, 0.10], packMat, [0, 0.56, 0.135], 'backpack');
  spawnHumanoidPart(playerRig, [0.25, 0.07, 0.08], bedrollMat, [0, 0.705, 0.135], 'bedroll');
  spawnHumanoidPart(playerRig, [0.11, 0.06, 0.11], skinMat, [0, 0.73, 0], 'neck');
  const playerHeadPivot = world.spawn(
    { component: Transform, data: { pos: [0, 0.865, 0], quat: [0, 0, 0, 1] } },
    { component: ChildOf, data: { parent: playerRig } },
  ).unwrap();
  spawnHumanoidPart(playerHeadPivot, [0.24, 0.23, 0.23], skinMat, [0, 0, 0], 'head');
  spawnHumanoidPart(playerHeadPivot, [0.26, 0.08, 0.26], hairMat, [0, 0.115, 0.01], 'cap');
  spawnHumanoidPart(playerHeadPivot, [0.22, 0.035, 0.09], hairMat, [0, 0.085, -0.14], 'visor');
  spawnHumanoidPart(playerHeadPivot, [0.042, 0.042, 0.02], eyeMat, [-0.055, 0.015, -0.118], 'eye-left');
  spawnHumanoidPart(playerHeadPivot, [0.042, 0.042, 0.02], eyeMat, [0.055, 0.015, -0.118], 'eye-right');
  const leftArmPivot = world.spawn(
    { component: Transform, data: { pos: [-0.205, 0.685, 0], quat: [0, 0, 0, 1] } },
    { component: ChildOf, data: { parent: playerRig } },
  ).unwrap();
  spawnHumanoidPart(leftArmPivot, [0.095, 0.23, 0.095], jacketMat, [0, -0.115, 0], 'arm-left');
  spawnHumanoidPart(leftArmPivot, [0.085, 0.08, 0.085], skinMat, [0, -0.26, 0], 'hand-left');
  const rightArmPivot = world.spawn(
    { component: Transform, data: { pos: [0.205, 0.685, 0], quat: [0, 0, 0, 1] } },
    { component: ChildOf, data: { parent: playerRig } },
  ).unwrap();
  spawnHumanoidPart(rightArmPivot, [0.095, 0.23, 0.095], jacketMat, [0, -0.115, 0], 'arm-right');
  spawnHumanoidPart(rightArmPivot, [0.085, 0.08, 0.085], skinMat, [0, -0.26, 0], 'hand-right');
  const leftLegPivot = world.spawn(
    { component: Transform, data: { pos: [-0.082, 0.35, 0], quat: [0, 0, 0, 1] } },
    { component: ChildOf, data: { parent: playerRig } },
  ).unwrap();
  spawnHumanoidPart(leftLegPivot, [0.112, 0.24, 0.115], pantsMat, [0, -0.12, 0], 'leg-left');
  spawnHumanoidPart(leftLegPivot, [0.122, 0.10, 0.155], bootMat, [0, -0.29, -0.015], 'boot-left');
  const rightLegPivot = world.spawn(
    { component: Transform, data: { pos: [0.082, 0.35, 0], quat: [0, 0, 0, 1] } },
    { component: ChildOf, data: { parent: playerRig } },
  ).unwrap();
  spawnHumanoidPart(rightLegPivot, [0.112, 0.24, 0.115], pantsMat, [0, -0.12, 0], 'leg-right');
  spawnHumanoidPart(rightLegPivot, [0.122, 0.10, 0.155], bootMat, [0, -0.29, -0.015], 'boot-right');
  const humanoidPartCount = 14;

  const cameraSettings = { fov: followFov, aspect: canvas.width / canvas.height,
    near: 0.065, far: 140, clearColor: [0.38, 0.57, 0.68, 1] };
  const camera = world.spawn(
    { component: Transform, data: { pos: [0.125, 2.55, 10.3], quat: pitch(-0.23) } },
    { component: Camera, data: cameraSettings },
  ).unwrap();
  const sunShadowConfig = {
    castShadow: true,
    cascadeCount: 3,
    splitLambda: 0.52,
    cascadeBlend: 0.2,
    mapSize: 2048,
    shadowDistance: 72,
    shadowFilter: DirectionalShadowFilterValue.pcfVogel,
    contactShadowLength: 0.14,
  };
  const sun = world.spawn({
    component: DirectionalLight,
    data: { direction: [-0.52, -0.84, -0.43], color: [1, 0.98, 0.94], intensity: defaultSunIntensity, ...sunShadowConfig },
  }).unwrap();
  world.spawn({
    component: DirectionalLight,
    data: { direction: [0.6, -0.48, 0.68], color: [0.82, 0.90, 1.0], intensity: 0.72, castShadow: false },
  }).unwrap();
  const roomLighting = createPrairieRoomLighting(world);
  const indoorFillA = world.spawn({ component: DirectionalLight, data: {
    direction: [-0.55, -0.42, -0.72], color: [1.0, 0.95, 0.88], intensity: 0, castShadow: false,
  } }).unwrap();
  const indoorFillB = world.spawn({ component: DirectionalLight, data: {
    direction: [0.35, 0.82, -0.45], color: [0.92, 0.90, 0.86], intensity: 0, castShadow: false,
  } }).unwrap();
  let indoorLightingActive = false;
  let environmentSession, storedEnvironment;
  function readNativeEnvironment() {
    const light = world.get(sun, DirectionalLight).unwrap();
    const [x, y, z] = light.direction;
    const exposure = world.get(camera, Camera).unwrap().exposure;
    return { preset: 'default', sky: 'clear', sunAzimuth: Math.atan2(-z, -x), sunElevation: Math.asin(-y / Math.hypot(x, y, z)),
      sunIntensity: light.intensity, sunColor: [...light.color], fog: { density: 0, height: 0 }, exposure: Math.log2(exposure || 1) };
  }
  const baselineEnvironment = environmentService ? readNativeEnvironment() : undefined;
  function readEnvironment() {
    return environmentSession?.read() ?? { committed: baselineEnvironment, visible: baselineEnvironment, previewRevision: null };
  }
  function previewEnvironment(change, full = false) {
    if (!environmentService) throw new Error('此场景没有环境预览。');
    const created = !environmentSession;
    environmentSession ??= environmentService.bind({ world, sun, camera }, baselineEnvironment);
    const result = full ? environmentSession.previewState(change) : environmentSession.preview(change);
    if (created && !result.ok) {
      environmentSession.dispose();
      environmentSession = undefined;
    }
    return result;
  }
  function syncEnvironment(environment) {
    if (!environmentService) return;
    if (!environment) {
      environmentSession?.dispose();
      environmentSession = undefined;
    } else if (!environmentSession) environmentSession = environmentService.bind({ world, sun, camera }, environment);
    else {
      const result = environmentSession.syncCommitted(environment);
      if (!result.ok) throw new Error(result.message);
    }
    storedEnvironment = environment;
  }
  function cancelEnvironment() {
    if (storedEnvironment) return environmentSession.cancel();
    syncEnvironment(undefined);
    return { ok: true, snapshot: readEnvironment() };
  }
  const source = renderer.attach(world).unwrap();
  const handles = new Map();
  const structureEntities = new Map();
  const step = () => world.update(1 / 60).unwrap();
  let revision = 0;
  let lastPublication = [];
  let verticalSpeed = 0;
  let lookingYaw = 0;
  let pointerPitch = 0;
  let playerCamera;
  let aircraftViewId;
  let currentFov = followFov;
  const overviewPose = { x: 0, y: 0, z: 0, yawRadians: 0, pitchRadians: 0, horizontalFovRadians: 0 };
  let pending = false;
  let liveChanges = [];
  let houses = [];
  let structureBounds = [];
  let hasPresented = false;
  let stone;
  let characterYaw = 0;
  let walkPhase = 0;
  let locomotionState = 'idle';
  let idleTicks = 0;
  let idleAction = 'breathe';
  let lastHorizontalSpeedMps = 0;
  let wasGrounded = true;
  let landingTicksRemaining = 0;
  let swimPhase = 0;
  let waterInteractionState = { inWater: false, mode: 'dry', depthMeters: 0, surfaceY: -Infinity };
  function updatePlayerRig(dx, dz, grounded, vSpeed, waterMode = 'dry') {
    const moveMag = Math.hypot(dx, dz);
    lastHorizontalSpeedMps = moveMag * 60;
    if (!wasGrounded && grounded) landingTicksRemaining = 8;
    else if (landingTicksRemaining > 0) landingTicksRemaining--;
    wasGrounded = grounded;
    const isSwimming = waterMode === 'swimming';
    if (isSwimming) {
      locomotionState = 'swimming';
    } else if (!grounded) {
      locomotionState = vSpeed > 0.6 ? 'jump-takeoff' : 'airborne';
    } else if (landingTicksRemaining > 0) {
      locomotionState = 'landing';
    } else if (moveMag > 1e-4) {
      locomotionState = waterMode === 'wading' ? 'wading' : 'walk';
    } else {
      locomotionState = 'idle';
    }
    if (moveMag > 1e-4) {
      const targetYaw = Math.atan2(-dx, -dz);
      characterYaw += wrapAngleDiff(targetYaw, characterYaw) * 0.28;
      walkPhase = (walkPhase + moveMag * 5.2) % (Math.PI * 2);
      idleTicks = 0;
      idleAction = 'breathe';
    } else {
      characterYaw += wrapAngleDiff(lookingYaw, characterYaw) * 0.16;
      walkPhase *= 0.78;
      if (locomotionState === 'idle' && grounded && waterMode === 'dry') {
        idleTicks++;
      } else {
        idleTicks = 0;
        idleAction = 'breathe';
      }
    }
    if (isSwimming) {
      swimPhase = (swimPhase + (moveMag > 1e-4 ? 0.16 : 0.06)) % (Math.PI * 2);
    }
    const headYawDelta = Math.max(-0.45, Math.min(0.45, wrapAngleDiff(lookingYaw, characterYaw) * 0.55));
    if (locomotionState === 'idle' && grounded && waterMode === 'dry' && idleTicks > 0) {
      const idle = evaluatePlayerIdlePose(idleTicks);
      idleAction = idle.action;
      world.set(playerRig, Transform, {
        pos: [0, playerFootOffset + idle.rigYOffset, 0],
        quat: eulerYXZQuat(characterYaw, idle.rigPitch, idle.rigRoll),
      }).unwrap();
      world.set(playerHeadPivot, Transform, {
        pos: [0, 0.865, 0],
        quat: eulerYXZQuat(headYawDelta + idle.headYaw, pointerPitch * 0.45 + idle.headPitch, idle.headRoll),
      }).unwrap();
      world.set(leftArmPivot, Transform, {
        pos: [-0.205, 0.685, 0],
        quat: eulerYXZQuat(0, idle.leftArmPitch, idle.leftArmRoll),
      }).unwrap();
      world.set(rightArmPivot, Transform, {
        pos: [0.205, 0.685, 0],
        quat: eulerYXZQuat(0, idle.rightArmPitch, idle.rightArmRoll),
      }).unwrap();
      world.set(leftLegPivot, Transform, {
        pos: [-0.082, 0.35, 0],
        quat: eulerYXZQuat(0, idle.leftLegPitch, idle.leftLegRoll),
      }).unwrap();
      world.set(rightLegPivot, Transform, {
        pos: [0.082, 0.35, 0],
        quat: eulerYXZQuat(0, idle.rightLegPitch, idle.rightLegRoll),
      }).unwrap();
      return;
    }
    const landingDip = !isSwimming && landingTicksRemaining > 0 ? -0.032 * (landingTicksRemaining / 8) : 0;
    const swing = !grounded ? 0.42 : (moveMag > 1e-4 ? Math.sin(walkPhase) * 0.62 : 0);
    const armLift = isSwimming
      ? -1.05 + Math.sin(swimPhase) * 0.48
      : (!grounded ? (vSpeed > 0.6 ? -0.78 : -0.38) : (landingTicksRemaining > 0 ? -0.22 : -swing * 0.85));
    const rightArmAngle = isSwimming
      ? -1.05 + Math.sin(swimPhase + Math.PI) * 0.48
      : (!grounded ? (vSpeed > 0.6 ? -0.78 : -0.38) : (landingTicksRemaining > 0 ? -0.22 : swing * 0.85));
    const leftLegAngle = isSwimming
      ? Math.sin(swimPhase * 2) * 0.42
      : (!grounded ? 0.36 : (landingTicksRemaining > 0 ? 0.16 : swing));
    const rightLegAngle = isSwimming
      ? -Math.sin(swimPhase * 2) * 0.42
      : (!grounded ? -0.28 : (landingTicksRemaining > 0 ? -0.16 : -swing));
    const bounce = isSwimming
      ? Math.sin(swimPhase) * 0.028
      : ((grounded && moveMag > 1e-4 ? Math.abs(Math.sin(walkPhase)) * 0.022 : 0) + landingDip);
    world.set(playerRig, Transform, { pos: [0, playerFootOffset + bounce, 0], quat: yawQuat(characterYaw) }).unwrap();
    world.set(playerHeadPivot, Transform, { pos: [0, 0.865, 0], quat: cameraRotation(pointerPitch * 0.45, headYawDelta) }).unwrap();
    world.set(leftArmPivot, Transform, { pos: [-0.205, 0.685, 0], quat: pitch(armLift) }).unwrap();
    world.set(rightArmPivot, Transform, { pos: [0.205, 0.685, 0], quat: pitch(rightArmAngle) }).unwrap();
    world.set(leftLegPivot, Transform, { pos: [-0.082, 0.35, 0], quat: pitch(leftLegAngle) }).unwrap();
    world.set(rightLegPivot, Transform, { pos: [0.082, 0.35, 0], quat: pitch(rightLegAngle) }).unwrap();
  }
  function resolveVoxelMaterial(id) {
    const specs = {
      stone: [[0.56, 0.54, 0.49, 1], 0.88],
      limestone: [[0.72, 0.68, 0.58, 1], 0.82],
      brick: [[0.64, 0.29, 0.22, 1], 0.84],
      wood: [[0.52, 0.36, 0.22, 1], 0.78],
      metal: [[0.48, 0.52, 0.56, 1], 0.34],
      steel: [[0.55, 0.58, 0.62, 1], 0.28],
      bronze: [[0.68, 0.47, 0.22, 1], 0.36],
      brass: [[0.78, 0.60, 0.20, 1], 0.32],
      plaster: [[0.84, 0.81, 0.75, 1], 0.90],
      sandstone: [[0.76, 0.64, 0.44, 1], 0.86],
      terracotta: [[0.70, 0.38, 0.25, 1], 0.80],
      slate: [[0.30, 0.33, 0.37, 1], 0.76],
      clay: [[0.62, 0.44, 0.34, 1], 0.88],
      glass: [[0.62, 0.78, 0.86, 0.85], 0.14],
      'blue-stone': [[0.10, 0.28, 0.76, 1], 0.74],
      'blue-glass': [[0.06, 0.30, 0.84, 0.85], 0.14],
      granite: [[0.46, 0.44, 0.43, 1], 0.84],
      marble: [[0.88, 0.87, 0.85, 1], 0.42],
      copper: [[0.72, 0.42, 0.28, 1], 0.34],
      iron: [[0.36, 0.38, 0.41, 1], 0.36],
      oak: [[0.58, 0.41, 0.24, 1], 0.76],
      pine: [[0.72, 0.56, 0.34, 1], 0.78],
      grass: [[0.29, 0.49, 0.26, 1], 0.92],
      water: [[0.10, 0.38, 0.56, 0.92], 0.18],
      soil: [[0.38, 0.30, 0.22, 1], 0.94],
      concrete: [[0.52, 0.53, 0.54, 1], 0.86],
      armor: [[0.34, 0.39, 0.44, 1], 0.40],
      emissive: [[0.95, 0.68, 0.22, 1], 0.25],
      fabric: [[0.66, 0.28, 0.30, 1], 0.92],
    };
    const entry = specs[id];
    if (!entry) throw new Error('未知的结构材质：' + id);
    stone ??= new Map();
    if (!stone.has(id)) stone.set(id, material(entry[0], entry[1]));
    return stone.get(id);
  }
  const physicalStructureHandles = new Map();
  let dynamicPropsDirty = false;
  let dynamicPropsDirtyTicks = 0;
  let hadAwakePushable = false;
  let committedStructures = [];
  const constructionPreview = previewService?.create({ world, assets });
  let constructionCapture;
  const structures = structureHost?.attach({
    world, renderer, assets, step,
    hasBody: entity => physics.hasBody(entity),
    resolveMaterial: resolveVoxelMaterial,
    paintPreparation,
    async ensurePreparationView(onReceipt) {
      if (!hasPresented) await paintPreparation(onReceipt);
    },
    bindSurface(key, binding) {
      const previous = structureEntities.get(key);
      if (previous !== undefined) {
        surfaceLabels?.delete(previous);
        structureEntities.delete(key);
      }
      if (binding) {
        structureEntities.set(key, binding.entityKey);
        surfaceLabels?.set(binding.entityKey, binding);
      }
      surfaceSnapshot = undefined;
    },
  });
  step();

  function position() {
    const [x, y, z] = world.get(player, Transform).unwrap().pos;
    return { x, y, z };
  }

  function prepareInitialPlayer(service, spawn) {
    const excludeEntities = [player];
    const originMeters = spawn ? [spawn.origin[0], spawn.origin[1] + start[1], spawn.origin[2]] : start;
    const result = service.choose({ originMeters, capsule: playerCapsule }, {
      sweepCapsule({ centerMeters, motionMeters, capsule }) {
        const query = physics.sweepShape({ origin: centerMeters, motion: motionMeters, maxHits: 16,
          shape: { kind: 'capsule', radius: capsule.radiusMeters, halfHeight: capsule.halfSegmentMeters },
          excludeEntities, includeSensors: false });
        if (!query.ok) {
          // Stationary and swept candidates can both lack a native overlap witness. The spawn service must verify another candidate.
          const incompleteOverlap = query.error.code === 'physics-query-failed' &&
            query.error.detail.reason === 'native overlap lacks target contact evidence';
          if (incompleteOverlap) return { ok: true, truncated: true, hits: [] };
          return { ok: false };
        }
        return { ok: true, truncated: query.value.truncated,
          hits: query.value.hits.map(hit => ({ fraction: hit.fraction, upNormal: hit.normal[1] })) };
      },
    });
    if (!result.ok) throw new Error(result.code === 'SPAWN_NO_SAFE_POSITION' ? '找不到可站立的出生点。' : '无法确认出生点的碰撞。');
    if (spawn) lookingYaw = spawn.yawQuarter * Math.PI / 2;
    if (result.relocated || spawn) {
      physics.synchronizeCharacter(player, { position: vec3.create(...result.centerMeters), grounded: true });
    }
  }

  function readPlayerKinematics(target) {
    const { pos, quat } = world.get(player, Transform).unwrap();
    target.x = pos[0];
    target.y = pos[1];
    target.z = pos[2];
    target.rotationX = quat[0];
    target.rotationY = quat[1];
    target.rotationZ = quat[2];
    target.rotationW = quat[3];
    target.grounded = world.get(player, CharacterController).unwrap().grounded;
    target.verticalSpeed = verticalSpeed;
    target.yaw = lookingYaw;
    target.pitch = pointerPitch;
  }

  function readCameraAnchor(out) {
    const { pos } = world.get(player, Transform).unwrap();
    out.x = pos[0];
    out.y = pos[1];
    out.z = pos[2];
    out.yawRadians = lookingYaw;
    return true;
  }

  function setCameraFov(fov) {
    if (currentFov === fov) return;
    world.set(camera, Camera, { ...cameraSettings, fov }).unwrap();
    currentFov = fov;
  }

  function cameraRaycast(origin, direction, maxDist) {
    const hit = physics.raycast(
      vec3.create(origin[0], origin[1], origin[2]),
      vec3.create(direction[0], direction[1], direction[2]),
      maxDist,
      undefined,
      { excludeEntities: [player], includeSensors: false },
    );
    return hit && Number.isFinite(hit.timeOfImpact) ? { distanceMeters: hit.timeOfImpact } : null;
  }

  function syncIndoorLighting(indoors) {
    if (indoors === indoorLightingActive) return;
    indoorLightingActive = indoors;
    world.set(indoorFillA, DirectionalLight, {
      direction: [-0.55, -0.42, -0.72], color: [1.0, 0.95, 0.88], intensity: indoors ? 0.85 : 0, castShadow: false,
    }).unwrap();
    world.set(indoorFillB, DirectionalLight, {
      direction: [0.35, 0.82, -0.45], color: [0.92, 0.90, 0.86], intensity: indoors ? 0.55 : 0, castShadow: false,
    }).unwrap();
  }

  function updateCamera() {
    if (playerCamera?.readOverview(overviewPose)) {
      syncIndoorLighting(false);
      roomLighting.hide();
      const { x, y, z, pitchRadians, yawRadians, horizontalFovRadians } = overviewPose;
      setCameraFov(2 * Math.atan(Math.tan(horizontalFovRadians / 2) / cameraSettings.aspect));
      world.set(camera, Transform, { pos: [x, y, z], quat: cameraRotation(pitchRadians, yawRadians) }).unwrap();
      return;
    }
    const trackedAircraft = physicalStructureHandles.get(aircraftViewId);
    if (trackedAircraft) {
      syncIndoorLighting(false);
      roomLighting.hide();
      const target = world.get(trackedAircraft.body, Transform).unwrap().pos;
      const { x, y, z } = position();
      const dy = target[1] - (y + 1.8);
      const dx = target[0] - x;
      const dz = target[2] - z;
      const yaw = Math.hypot(dx, dz) > 0.05 ? Math.atan2(-dx, -dz) : lookingYaw;
      const distance = 4;
      const cameraPos = [x + Math.sin(yaw) * distance, y + 1.8, z + Math.cos(yaw) * distance];
      const viewPitch = Math.atan2(dy, Math.hypot(target[0] - cameraPos[0], target[2] - cameraPos[2]));
      setCameraFov(followFov);
      world.set(camera, Transform, { pos: cameraPos, quat: cameraRotation(viewPitch, yaw) }).unwrap();
      return;
    }
    setCameraFov(followFov);
    const point = position();
    const { x, y, z } = point;
    const interior = houses.find(house => withinHouse({ x, z }, house));
    const activeStructureBounds = structureBounds.find(bounds => withinStructureInterior(point, bounds)) ?? null;
    const indoors = Boolean(interior) || activeStructureBounds !== null;
    const feetY = y + playerFootOffset;
    const floorHeight = cell * floorCells;
    if (interior && feetY >= -0.04 && feetY < floorHeight * interior.floors) {
      const floor = Math.min(interior.floors - 1, Math.floor(Math.max(0, feetY + 0.025) / floorHeight));
      const sunIntensity = environmentSession?.read().visible?.sunIntensity ?? baselineEnvironment?.sunIntensity ?? defaultSunIntensity;
      roomLighting.show(interior.x, floor * floorHeight + 1.24, interior.z, sunIntensity);
    } else {
      roomLighting.hide();
    }
    syncIndoorLighting(indoors);
    const pose = resolveSceneFollowCamera(point, lookingYaw, pointerPitch, indoors, cameraRaycast, activeStructureBounds);
    world.set(camera, Transform, {
      pos: pose.pos,
      quat: cameraRotation(pose.pitch, pose.yaw),
    }).unwrap();
  }

  function spawnHouse(house) {
    const body = world.spawn(
      { component: Transform, data: { pos: [house.x, 0, house.z] } },
      fixedBody,
    ).unwrap();
    const label = `prairie/${house.id}`;
    const shell = spawnVisual(hidden, shellMaterials, [0, 0, 0], [{ component: ChildOf, data: { parent: body } }],
      label, `${label}/shell`, 'structure/shell');
    // The arch and apron share the slot identity of the true opening in the wall.
    const arch = spawnVisual(doorway, [doorTint(house.doorColor), beam], doorCenter, [
      { component: ChildOf, data: { parent: body } },
    ], label, `${label}/entrance`, 'structure/entrance', surfaceLabels ? [
      { drawItemIndex: 0, part: `${label}/entrance/walls`, semantic: 'structure/entrance/walls' },
      { drawItemIndex: 1, part: `${label}/entrance/lintel`, semantic: 'structure/entrance/lintel' },
    ] : undefined);
    handles.set(house.id, { body, shell, arch });
    return handles.get(house.id);
  }

  function buildPushablePropMesh(ops, centerMeters) {
    const byMaterial = new Map();
    for (const op of ops) {
      let list = byMaterial.get(op.materialId);
      if (!list) {
        list = [];
        byMaterial.set(op.materialId, list);
      }
      list.push(op.aabb);
    }
    const materialIds = [...byMaterial.keys()];
    const materialSlots = materialIds.map(id => ({ sourceKey: id, slotName: id }));
    const sections = materialIds.map((id, materialSlot) => {
      const posArr = [], normArr = [], uvArr = [], indices = [];
      for (const aabb of byMaterial.get(id)) {
        const dims = [
          (aabb.max[0] - aabb.min[0]) * cell,
          (aabb.max[1] - aabb.min[1]) * cell,
          (aabb.max[2] - aabb.min[2]) * cell,
        ];
        const localCenter = [
          ((aabb.min[0] + aabb.max[0]) * cell) * 0.5 - centerMeters[0],
          ((aabb.min[1] + aabb.max[1]) * cell) * 0.5 - centerMeters[1],
          ((aabb.min[2] + aabb.max[2]) * cell) * 0.5 - centerMeters[2],
        ];
        const offset = posArr.length / 3;
        const geom = createBoxGeometry(dims[0], dims[1], dims[2]).unwrap();
        for (const [idx, val] of geom.attributes.position.entries()) {
          posArr.push(val + localCenter[idx % 3]);
        }
        normArr.push(...geom.attributes.normal);
        uvArr.push(...geom.attributes.uv);
        for (const index of geom.indices) indices.push(index + offset);
      }
      return {
        materialSlot,
        indices,
        attributes: {
          position: Float32Array.from(posArr),
          normal: Float32Array.from(normArr),
          uv: Float32Array.from(uvArr),
        },
      };
    });
    const built = createMeshBuilder({ sections, materialSlots }).build().unwrap();
    return {
      meshHandle: shape(built),
      materials: materialIds.map(id => resolveVoxelMaterial(id)),
    };
  }

  function despawnPhysicalStructure(id) {
    const rec = physicalStructureHandles.get(id);
    if (!rec) return;
    if (aircraftViewId === id) aircraftViewId = undefined;
    if (surfaceLabels) {
      surfaceLabels.delete(rec.body);
      if (rec.propellerEntity !== undefined) surfaceLabels.delete(rec.propellerEntity);
      surfaceSnapshot = undefined;
    }
    if (rec.propellerEntity !== undefined) try { world.despawn(rec.propellerEntity).unwrap(); } catch {}
    if (rec.propellerMeshHandle !== undefined) try { assets.release(rec.propellerMeshHandle).unwrap(); } catch {}
    try { world.despawn(rec.body).unwrap(); } catch {}
    try { assets.release(rec.meshHandle).unwrap(); } catch {}
    physicalStructureHandles.delete(id);
  }

  const autonomousMotionHost = motionService ? createAutonomousMotionHost({
    service: motionService,
    worldBoundsMeters: { min: [-61, -4, -61], max: [61, 48, 61] },
    sampleGroundHeight: readTerrainOnlyHeight,
    sweepCuboid(origin, motion, halfExtents, excludeBody, kind) {
      const isGround = kind === 'ground-gait';
      const queryOrigin = isGround ? [origin[0], origin[1] + 0.03, origin[2]] : [...origin];
      const groundHx = halfExtents[0] > 1.0 ? Math.max(0.55, halfExtents[0] * 0.70) : halfExtents[0];
      const groundHz = halfExtents[2] > 1.0 ? Math.max(0.55, halfExtents[2] * 0.70) : halfExtents[2];
      const queryHalfExtents = isGround
        ? [groundHx, Math.max(0.05, halfExtents[1] - 0.02), groundHz]
        : [...halfExtents];
      const swept = physics.sweepShape({
        origin: queryOrigin, motion: [...motion], maxHits: isGround ? 8 : 1, excludeEntities: [excludeBody],
        includeSensors: false, shape: { kind: 'cuboid', halfExtents: queryHalfExtents },
      });
      if (!swept.ok || swept.value.truncated) return { ok: swept.ok, blocked: true };
      const blocking = isGround
        ? swept.value.hits.some(hit => {
            if (hit.entity === terrain && hit.fraction === 0 && hit.normal[1] > 0.85) return false;
            if (hit.fraction === 0 && (motion[0] * hit.normal[0] + motion[2] * hit.normal[2]) >= -0.001) return false;
            return true;
          })
        : swept.value.hits.length > 0;
      return { ok: true, blocked: blocking };
    },
    hasBody: body => physics.hasBody(body),
    readBodyPos: body => { const m = physics.getBodyMotion(body); return m.ok ? [...m.value.position] : null; },
    spawnBody(ops, center, halfExtents, id, semantic) {
      const { meshHandle, materials } = buildPushablePropMesh(ops, center);
      const body = spawnVisual(meshHandle, materials, [...center], [
        { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
        { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [...halfExtents], friction: 0.42, restitution: 0.02 } },
      ], `prairie/${id}`, `prairie/${id}/body`, semantic);
      return { body, meshHandle };
    },
    spawnPart(parentBody, ops, pivot, localOffset, id, partId, semantic) {
      const { meshHandle, materials } = buildPushablePropMesh(ops, pivot);
      const entity = spawnVisual(meshHandle, materials, [...localOffset], [
        { component: ChildOf, data: { parent: parentBody } },
      ], `prairie/${id}`, `prairie/${id}/${partId}`, semantic);
      return { entity, meshHandle };
    },
    setTransform: (entity, pos, quat) => world.set(entity, Transform, { pos: [...pos], quat: [...quat] }).unwrap(),
    setLocalQuat: (entity, quat) => world.set(entity, Transform, { quat: [...quat] }).unwrap(),
    despawnEntity(entity, meshHandle) {
      surfaceLabels?.delete(entity);
      try { world.despawn(entity).unwrap(); } catch {}
      try { assets.release(meshHandle).unwrap(); } catch {}
    },
  }, { autoBind: motionOptions?.activateMotionHost !== false }) : undefined;

  function applyPhysicalStructures(after) {
    const nextList = (after.structureState?.structures ?? []).filter(entry =>
      !(entry.motionIntent && entry.motionIntent.kind !== 'static') &&
      (entry.mobility === 'pushable' || entry.mobility === 'flying'));
    const nextMap = new Map(nextList.map(entry => [entry.id, entry]));
    let changed = false;
    for (const [id, rec] of [...physicalStructureHandles.entries()]) {
      const next = nextMap.get(id);
      if (!next || JSON.stringify(next.ops) !== rec.opsKey || next.mobility !== rec.mobility || (next.massKg ?? 22) !== rec.massKg) {
        despawnPhysicalStructure(id);
        changed = true;
      }
    }
    for (const entry of nextList) {
      const existing = physicalStructureHandles.get(entry.id);
      if (existing) {
        existing.name = entry.name ?? entry.id;
        continue;
      }
      const bounds = boundsForStructureOps(entry.ops);
      const halfExtents = [
        Math.max(0.05, (bounds.max[0] - bounds.min[0]) * 0.5),
        Math.max(0.05, (bounds.max[1] - bounds.min[1]) * 0.5),
        Math.max(0.05, (bounds.max[2] - bounds.min[2]) * 0.5),
      ];
      const centerMeters = [
        (bounds.min[0] + bounds.max[0]) * 0.5,
        (bounds.min[1] + bounds.max[1]) * 0.5,
        (bounds.min[2] + bounds.max[2]) * 0.5,
      ];
      const propeller = splitAircraftPropeller(entry);
      const { meshHandle, materials } = buildPushablePropMesh(propeller?.airframe ?? entry.ops, centerMeters);
      const massKg = entry.massKg ?? 22;
      const flying = entry.mobility === 'flying';
      const tuning = pushableBodyTuning();
      const body = spawnVisual(meshHandle, materials, [...centerMeters], [
        {
          component: RigidBody,
          data: flying ? { type: RigidBodyTypeValue.kinematic } : {
            type: RigidBodyTypeValue.dynamic,
            mass: massKg,
            linearDamping: tuning.linearDamping,
            angularDamping: tuning.angularDamping,
            lockRotation: tuning.lockRotation,
            canSleep: tuning.canSleep,
            ccdEnabled: tuning.ccdEnabled,
          },
        },
        {
          component: Collider,
          data: {
            shape: ColliderShapeValue.cuboid,
            halfExtents,
            friction: flying ? 0.42 : tuning.friction,
            restitution: tuning.restitution,
          },
        },
      ], `prairie/${entry.id}`, `prairie/${entry.id}/body`, flying ? 'prop/aircraft' : 'prop/pushable');
      const horizontalRadius = Math.hypot(halfExtents[0], halfExtents[2]);
      const record = {
        mobility: entry.mobility,
        ...(flying && {
          flightTick: 0,
          flightBlocked: false,
          flightShape: { kind: 'cuboid', halfExtents: [horizontalRadius, halfExtents[1], horizontalRadius] },
          sweepExclusions: [body],
          yawQuarter: entry.pose?.yawQuarter ?? 0,
        }),
        id: entry.id,
        name: entry.name ?? entry.id,
        body,
        meshHandle,
        halfExtents,
        massKg,
        initialPos: [...centerMeters],
        lastSavedPos: [...centerMeters],
        opsKey: JSON.stringify(entry.ops),
      };
      physicalStructureHandles.set(entry.id, record);
      if (propeller) {
        try {
          const rotor = buildPushablePropMesh(propeller.propeller, propeller.hubMeters);
          record.propellerMeshHandle = rotor.meshHandle;
          record.propeller = propeller;
          const localHub = propeller.hubMeters.map((value, axis) => value - centerMeters[axis]);
          record.propellerEntity = spawnVisual(rotor.meshHandle, rotor.materials, localHub,
            [{ component: ChildOf, data: { parent: body } }],
            `prairie/${entry.id}`, `prairie/${entry.id}/propeller`, 'prop/aircraft');
          world.set(record.propellerEntity, Transform, { pos: localHub, scale: propeller.scale }).unwrap();
        } catch (error) {
          despawnPhysicalStructure(entry.id);
          throw error;
        }
      }
      changed = true;
    }
    if (changed) step();
  }

  const structureWaterVolumes = [];
  const waterFlowParticles = [];
  let structureWaterMeshHandle;
  let structureWaterEntity;
  let structureWaterKey = '';
  let structureWaterMaterial;
  let waterFoamMaterial;
  let waterRippleMaterial;
  let waterParticleMesh;
  let structureWaterTick = 0;
  let externalWaterSurfaceSampler;

  function ensureStructureWaterMaterials() {
    structureWaterMaterial ??= assets.create(Materials.standard({
      baseColor: [0.09, 0.56, 0.78, 0.68],
      roughness: 0.08,
      metallic: 0.02,
      transmission: 0.72,
      ior: 1.03,
      thickness: 0.22,
      attenuationColor: [0.06, 0.48, 0.68],
      attenuationDistance: 2.2,
      clearcoat: 0.90,
      clearcoatRoughness: 0.05,
    })).unwrap();
    waterFoamMaterial ??= assets.create(Materials.standard({
      baseColor: [0.84, 0.96, 1.0, 1],
      roughness: 0.22,
      metallic: 0,
    })).unwrap();
    waterRippleMaterial ??= assets.create(Materials.standard({
      baseColor: [0.54, 0.86, 0.97, 1],
      roughness: 0.14,
      metallic: 0.04,
      clearcoat: 0.75,
      clearcoatRoughness: 0.08,
    })).unwrap();
    waterParticleMesh ??= box(1, 1, 1);
  }

  function buildMergedStructureWaterMesh(waterCellBoxes) {
    // Deduplicate and merge all water cells into a single watertight, zero-Z-fighting surface mesh:
    // - Only exposed top water surfaces (no water above) and exposed outer sides (no water neighbor) are emitted.
    // - Slightly inset sides (0.008 m) and recessed top (0.045 m) prevent coplanar Z-fighting against pool walls/rims.
    const occupied = new Set();
    const cells = [];
    const cellKey = (x, y, z) => `${x},${y},${z}`;
    const maxWaterCells = 12_000;
    for (const b of waterCellBoxes) {
      for (let y = b.minY; y < b.maxY; y++) {
        for (let z = b.minZ; z < b.maxZ; z++) {
          for (let x = b.minX; x < b.maxX; x++) {
            const k = cellKey(x, y, z);
            if (occupied.has(k)) continue;
            occupied.add(k);
            cells.push([x, y, z]);
            if (cells.length >= maxWaterCells) break;
          }
          if (cells.length >= maxWaterCells) break;
        }
        if (cells.length >= maxWaterCells) break;
      }
      if (cells.length >= maxWaterCells) break;
    }
    if (!cells.length) return null;

    const verts = [];
    const indices = [];
    const pushVert = (x, y, z, nx, ny, nz, u, v) => {
      const idx = verts.length / 8;
      verts.push(x, y, z, nx, ny, nz, u, v);
      return idx;
    };
    const surfaceRipple = (wx, wz) => {
      const dy = 0.006 * Math.sin(wx * 1.65) * Math.cos(wz * 1.45) + 0.003 * Math.sin((wx + wz) * 2.4);
      const dwdx = 0.006 * 1.65 * Math.cos(wx * 1.65) * Math.cos(wz * 1.45) + 0.003 * 2.4 * Math.cos((wx + wz) * 2.4);
      const dwdz = -0.006 * 1.45 * Math.sin(wx * 1.65) * Math.sin(wz * 1.45) + 0.003 * 2.4 * Math.cos((wx + wz) * 2.4);
      const nx = -dwdx * 4.0;
      const nz = -dwdz * 4.0;
      const inv = 1 / Math.hypot(nx, 1, nz);
      return { dy, nx: nx * inv, ny: inv, nz: nz * inv };
    };
    const sideInset = 0.008;
    const topRecess = 0.045;
    const floorLift = 0.012;

    for (const [cx, cy, cz] of cells) {
      const hasUp = occupied.has(cellKey(cx, cy + 1, cz));
      const hasDown = occupied.has(cellKey(cx, cy - 1, cz));
      const hasNegX = occupied.has(cellKey(cx - 1, cy, cz));
      const hasPosX = occupied.has(cellKey(cx + 1, cy, cz));
      const hasNegZ = occupied.has(cellKey(cx, cy, cz - 1));
      const hasPosZ = occupied.has(cellKey(cx, cy, cz + 1));

      const x0 = cx * cell + (hasNegX ? 0 : sideInset);
      const x1 = (cx + 1) * cell - (hasPosX ? 0 : sideInset);
      const z0 = cz * cell + (hasNegZ ? 0 : sideInset);
      const z1 = (cz + 1) * cell - (hasPosZ ? 0 : sideInset);
      const yBot = cy * cell + (hasDown ? 0 : floorLift);
      const yTop = (cy + 1) * cell - (hasUp ? 0 : topRecess);

      if (!hasUp) {
        const r00 = surfaceRipple(x0, z0);
        const r01 = surfaceRipple(x0, z1);
        const r11 = surfaceRipple(x1, z1);
        const r10 = surfaceRipple(x1, z0);
        const a = pushVert(x0, yTop + r00.dy, z0, r00.nx, r00.ny, r00.nz, x0, z0);
        const b = pushVert(x0, yTop + r01.dy, z1, r01.nx, r01.ny, r01.nz, x0, z1);
        const c = pushVert(x1, yTop + r11.dy, z1, r11.nx, r11.ny, r11.nz, x1, z1);
        const d = pushVert(x1, yTop + r10.dy, z0, r10.nx, r10.ny, r10.nz, x1, z0);
        indices.push(a, b, c, a, c, d);
      }

      const emitSide = (ax, az, bx, bz, nx, nz) => {
        const ra = hasUp ? 0 : surfaceRipple(ax, az).dy;
        const rb = hasUp ? 0 : surfaceRipple(bx, bz).dy;
        const v0 = pushVert(ax, yTop + ra, az, nx, 0, nz, 0, 0);
        const v1 = pushVert(ax, yBot, az, nx, 0, nz, 0, 1);
        const v2 = pushVert(bx, yBot, bz, nx, 0, nz, 1, 1);
        const v3 = pushVert(bx, yTop + rb, bz, nx, 0, nz, 1, 0);
        indices.push(v0, v1, v2, v0, v2, v3);
      };
      if (!hasPosZ) emitSide(x0, z1, x1, z1, 0, 1);
      if (!hasNegZ) emitSide(x1, z0, x0, z0, 0, -1);
      if (!hasPosX) emitSide(x1, z1, x1, z0, 1, 0);
      if (!hasNegX) emitSide(x0, z0, x0, z1, -1, 0);
    }

    if (!indices.length) return null;
    const indexArray = (verts.length / 8) > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
    return {
      meshHandle: shape(meshFromInterleaved(new Float32Array(verts), indexArray).unwrap()),
      occupied,
      cells,
    };
  }

  function spawnStructureWaterFlowParticles(occupied, cells) {
    const cellKey = (x, y, z) => `${x},${y},${z}`;
    const cardinals = [
      { dx: 0, dz: 1, key: 'pz' },
      { dx: 0, dz: -1, key: 'nz' },
      { dx: 1, dz: 0, key: 'px' },
      { dx: -1, dz: 0, key: 'nx' },
    ];
    // 1. Detect vertical waterfall / cascade faces (>= 3 cells tall = >= 0.75 m drop)
    const waterfallColumns = [];
    for (const dir of cardinals) {
      const colMap = new Map();
      for (const [cx, cy, cz] of cells) {
        if (occupied.has(cellKey(cx + dir.dx, cy, cz + dir.dz))) continue;
        const k = `${cx},${cz}`;
        let list = colMap.get(k);
        if (!list) {
          list = [];
          colMap.set(k, list);
        }
        list.push(cy);
      }
      for (const [colKey, ys] of colMap.entries()) {
        if (ys.length < 3) continue;
        ys.sort((a, b) => a - b);
        const [cx, cz] = colKey.split(',').map(Number);
        let runStart = ys[0];
        let prev = ys[0];
        const pushRun = (startY, endY) => {
          const span = endY - startY + 1;
          if (span < 3) return;
          waterfallColumns.push({
            cx, cz, dx: dir.dx, dz: dir.dz,
            minY: startY * cell,
            maxY: (endY + 1) * cell - 0.045,
            span,
          });
        };
        for (let i = 1; i < ys.length; i++) {
          if (ys[i] === prev + 1) {
            prev = ys[i];
          } else {
            pushRun(runStart, prev);
            runStart = ys[i];
            prev = ys[i];
          }
        }
        pushRun(runStart, prev);
      }
    }

    let flowDirX = 0;
    let flowDirZ = 0;
    for (const col of waterfallColumns) {
      flowDirX += col.dx;
      flowDirZ += col.dz;
    }
    const flowMag = Math.hypot(flowDirX, flowDirZ);
    const hasWaterfall = waterfallColumns.length > 0 && flowMag > 0.01;
    const normFlowX = hasWaterfall ? flowDirX / flowMag : 0.707;
    const normFlowZ = hasWaterfall ? flowDirZ / flowMag : 0.707;

    // Spawn falling stream streaks + base splash foam puffs along waterfall faces (capped for smooth 60fps)
    const maxFallColumns = 16;
    const fallStride = Math.max(1, Math.ceil(waterfallColumns.length / maxFallColumns));
    let particleIdx = 0;
    for (let i = 0; i < waterfallColumns.length; i += fallStride) {
      const col = waterfallColumns[i];
      const faceX = (col.cx + 0.5) * cell + col.dx * (cell * 0.5 + 0.028);
      const faceZ = (col.cz + 0.5) * cell + col.dz * (cell * 0.5 + 0.028);
      const isZFace = col.dz !== 0;
      const dropHeight = Math.max(0.5, col.maxY - col.minY);
      const streaksPerCol = dropHeight >= 1.5 ? 2 : 1;
      for (let s = 0; s < streaksPerCol; s++) {
        const phase = ((particleIdx * 0.37) + s * 0.5) % 1;
        const jitter = ((particleIdx % 3) - 1) * 0.045;
        const baseX = faceX + (isZFace ? jitter : 0);
        const baseZ = faceZ + (isZFace ? 0 : jitter);
        const entity = spawnVisual(waterParticleMesh, [waterFoamMaterial], [baseX, col.maxY, baseZ], [receiveShadowOnly],
          'prairie/structure-water', 'prairie/structure-water/flow', 'environment/water');
        waterFlowParticles.push({
          kind: 'fall',
          entity,
          baseX,
          baseZ,
          dx: col.dx,
          dz: col.dz,
          isZFace,
          topY: col.maxY - 0.06,
          bottomY: col.minY + 0.08,
          phase,
          speed: 0.95 / Math.max(0.75, dropHeight * 0.45) + (particleIdx % 4) * 0.09,
          baseHeight: Math.min(0.52, Math.max(0.24, dropHeight * 0.28)),
        });
        particleIdx++;
      }
      // Base splash foam puff where water impacts pool/ground
      if (i % (fallStride * 2) === 0 || waterfallColumns.length <= 8) {
        const splashPhase = (particleIdx * 0.29) % 1;
        const splashEntity = spawnVisual(waterParticleMesh, [waterFoamMaterial], [faceX, col.minY + 0.05, faceZ], [receiveShadowOnly],
          'prairie/structure-water', 'prairie/structure-water/splash', 'environment/water');
        waterFlowParticles.push({
          kind: 'splash',
          entity: splashEntity,
          baseX: faceX + col.dx * 0.04,
          baseZ: faceZ + col.dz * 0.04,
          dx: col.dx,
          dz: col.dz,
          baseY: col.minY + 0.04,
          phase: splashPhase,
          speed: 1.15 + (particleIdx % 3) * 0.18,
        });
        particleIdx++;
      }
    }

    // 2. Spawn gentle drifting surface flow ripples on horizontal water tops (pools, streams, cascade basins)
    const topCells = [];
    for (const [cx, cy, cz] of cells) {
      if (!occupied.has(cellKey(cx, cy + 1, cz))) {
        // Require interior water cell (at least 2 horizontal water neighbors) so ripples stay cleanly inside rims
        const neighbors =
          Number(occupied.has(cellKey(cx + 1, cy, cz))) +
          Number(occupied.has(cellKey(cx - 1, cy, cz))) +
          Number(occupied.has(cellKey(cx, cy, cz + 1))) +
          Number(occupied.has(cellKey(cx, cy, cz - 1)));
        if (neighbors >= 2) topCells.push([cx, cy, cz]);
      }
    }
    const maxRipples = 18;
    const rippleStride = Math.max(3, Math.ceil(topCells.length / maxRipples));
    for (let i = 0; i < topCells.length && waterFlowParticles.length < 72; i += rippleStride) {
      const [cx, cy, cz] = topCells[i];
      const wx = (cx + 0.5) * cell;
      const wz = (cz + 0.5) * cell;
      const wy = (cy + 1) * cell - 0.045 + 0.016;
      const entity = spawnVisual(waterParticleMesh, [waterRippleMaterial], [wx, wy, wz], [receiveShadowOnly],
        'prairie/structure-water', 'prairie/structure-water/ripple', 'environment/water');
      waterFlowParticles.push({
        kind: 'ripple',
        entity,
        baseX: wx,
        baseY: wy,
        baseZ: wz,
        flowX: normFlowX,
        flowZ: normFlowZ,
        phase: (i * 0.23) % 1,
        speed: hasWaterfall ? 0.65 : 0.28,
        driftMeters: hasWaterfall ? 0.32 : 0.16,
      });
    }
  }

  function clearStructureWaterVolumes() {
    for (const p of waterFlowParticles) {
      try { world.despawn(p.entity); } catch {}
    }
    waterFlowParticles.length = 0;
    if (structureWaterEntity !== undefined) {
      try { world.despawn(structureWaterEntity); } catch {}
      structureWaterEntity = undefined;
    }
    if (structureWaterMeshHandle !== undefined) {
      try { assets.release(structureWaterMeshHandle); } catch {}
      structureWaterMeshHandle = undefined;
    }
    structureWaterVolumes.length = 0;
    structureWaterKey = '';
  }

  function applyStructureWaterVolumes(after) {
    const waterCellBoxes = [];
    for (const entry of after.structureState?.structures ?? []) {
      if (entry.mobility === 'pushable' || entry.mobility === 'flying') continue;
      for (const op of entry.ops ?? []) {
        if (op.materialId !== 'water') continue;
        waterCellBoxes.push({
          structureId: entry.id,
          minX: op.aabb.min[0],
          minY: op.aabb.min[1],
          minZ: op.aabb.min[2],
          maxX: op.aabb.max[0],
          maxY: op.aabb.max[1],
          maxZ: op.aabb.max[2],
        });
      }
    }
    const nextKey = JSON.stringify(waterCellBoxes);
    if (nextKey === structureWaterKey) return;
    clearStructureWaterVolumes();
    structureWaterKey = nextKey;
    if (!waterCellBoxes.length) return;
    for (const b of waterCellBoxes) {
      structureWaterVolumes.push({
        structureId: b.structureId,
        minX: b.minX * cell,
        minY: b.minY * cell,
        minZ: b.minZ * cell,
        maxX: b.maxX * cell,
        maxY: b.maxY * cell,
        maxZ: b.maxZ * cell,
        topY: b.maxY * cell - 0.045,
      });
    }
    ensureStructureWaterMaterials();
    const built = buildMergedStructureWaterMesh(waterCellBoxes);
    if (!built) return;
    structureWaterMeshHandle = built.meshHandle;
    structureWaterEntity = spawnVisual(built.meshHandle, [structureWaterMaterial], [0, 0, 0], [receiveShadowOnly],
      'prairie/structure-water', 'prairie/structure-water/surface', 'environment/water');
    spawnStructureWaterFlowParticles(built.occupied, built.cells);
    advanceStructureWater();
    step();
  }

  function advanceStructureWater() {
    if (structureWaterEntity === undefined) return false;
    structureWaterTick = (structureWaterTick + 1) % 36000;
    const dt = 1 / 60;
    // Gentle pure-Y breathing on base water volume (zero X/Z wall clipping, zero Z-fighting)
    const bobY = Math.sin(structureWaterTick * 0.05) * 0.003;
    world.set(structureWaterEntity, Transform, { pos: [0, bobY, 0] }).unwrap();

    for (let i = 0; i < waterFlowParticles.length; i++) {
      const p = waterFlowParticles[i];
      p.phase = (p.phase + p.speed * dt) % 1;
      const t = p.phase;
      if (p.kind === 'fall') {
        const dropT = t * (0.62 + 0.38 * t);
        const y = p.topY + (p.bottomY - p.topY) * dropT;
        const envelope = Math.sin(Math.PI * t);
        const h = p.baseHeight * (0.35 + 0.65 * envelope);
        const w = 0.095 * (0.65 + 0.35 * envelope);
        const out = 0.012 * envelope;
        world.set(p.entity, Transform, {
          pos: [p.baseX + p.dx * out, y, p.baseZ + p.dz * out],
          scale: p.isZFace ? [w, h, 0.022] : [0.022, h, w],
        }).unwrap();
      } else if (p.kind === 'splash') {
        const arc = Math.sin(Math.PI * t);
        const size = 0.06 + 0.14 * arc;
        const drift = 0.26 * t;
        world.set(p.entity, Transform, {
          pos: [p.baseX + p.dx * drift, p.baseY + 0.16 * arc, p.baseZ + p.dz * drift],
          scale: [size, size * 0.72, size],
        }).unwrap();
      } else if (p.kind === 'ripple') {
        const env = Math.sin(Math.PI * t);
        const shift = (t - 0.5) * p.driftMeters;
        const len = 0.18 + 0.16 * env;
        const wid = 0.032 + 0.025 * env;
        const alongX = Math.abs(p.flowX) >= Math.abs(p.flowZ);
        world.set(p.entity, Transform, {
          pos: [p.baseX + p.flowX * shift, p.baseY + bobY, p.baseZ + p.flowZ * shift],
          scale: alongX ? [wid, 0.011, len] : [len, 0.011, wid],
        }).unwrap();
      }
    }
    return waterFlowParticles.length > 0;
  }

  function sampleWaterInteraction(point) {
    const halfHeight = playerCapsule.radiusMeters + playerCapsule.halfSegmentMeters;
    const feetY = point.y - halfHeight;
    let surfaceY = -Infinity;
    for (const vol of structureWaterVolumes) {
      if (point.x >= vol.minX - 0.08 && point.x <= vol.maxX + 0.08 &&
          point.z >= vol.minZ - 0.08 && point.z <= vol.maxZ + 0.08 &&
          feetY <= vol.maxY + 0.15 && point.y + 0.5 >= vol.minY) {
        if (vol.topY > surfaceY) surfaceY = vol.topY;
      }
    }
    if (externalWaterSurfaceSampler) {
      const extY = externalWaterSurfaceSampler(point.x, point.z);
      if (Number.isFinite(extY) && extY > surfaceY) surfaceY = extY;
    }
    const depthMeters = Number.isFinite(surfaceY) && surfaceY > feetY ? surfaceY - feetY : 0;
    const inWater = depthMeters > 0.08;
    const mode = depthMeters >= 0.55 ? 'swimming' : inWater ? 'wading' : 'dry';
    waterInteractionState = {
      inWater,
      mode,
      depthMeters: Math.round(depthMeters * 1000) / 1000,
      surfaceY: Number.isFinite(surfaceY) ? Math.round(surfaceY * 1000) / 1000 : null,
    };
    return { ...waterInteractionState, feetY, rawSurfaceY: surfaceY };
  }

  async function apply(before, after, onNativeReady) {
    let finalizeStructures;
    if (before.levelBase || after.levelBase || before.structureState || after.structureState) {
      if (!structures) throw new Error('此入口无法打开带结构的存档。请使用正式游戏构建。');
      finalizeStructures = await structures.stage(before, after);
    }
    applyPhysicalStructures(after);
    applyStructureWaterVolumes(after);
    if (autonomousMotionHost?.syncStructures(after.structureState?.structures ?? [])) step();
    await applyHouses(before, after);
    committedStructures = (after.structureState?.structures ?? []).slice();
    if (onNativeReady) await onNativeReady();
    finalizeStructures?.();
    structureBounds = computeStructureBoundsMeters(after.structureState?.structures);
  }

  async function applyHouses(before, after) {
    const prior = new Map(before.houses.map(house => [house.id, house]));
    const next = new Map(after.houses.map(house => [house.id, house]));
    const changes = [];
    for (const id of new Set([...prior.keys(), ...next.keys()])) {
      const oldHouse = prior.get(id);
      const house = next.get(id);
      if (!oldHouse || !house || oldHouse.floors !== house.floors || oldHouse.doorColor !== house.doorColor)
        changes.push({ oldHouse, house, ref: handles.get(id) });
    }
    if (!changes.length) return;
    liveChanges = changes;
    let created = false;
    for (const change of changes) {
      if (!change.ref) {
        change.ref = spawnHouse(change.house);
        created = true;
      }
    }
    if (created) step();

    const geometryChanges = changes.filter(({ oldHouse, house }) => oldHouse?.floors !== house?.floors);
    lastPublication = [];
    if (geometryChanges.length) {
      revision++;
      const inputs = geometryChanges.map(change => {
        const regions = change.house ? regionsForHouse(change.house.floors) : [];
        const assetHandle = regions.length ? shape(materialScene ? materialShell(regions) : surfaceMesh(regions)) : hidden;
        return { ...change, regions, assetHandle };
      });
      const physicsCandidates = physics.prepareDerivedShapeCandidates(inputs.map(({ ref, regions }) => ({
        entity: ref.body, revision, sourceKey: 'prairie-house:' + ref.body, worldIdentity: world, bodyType: 'static',
        shapes: regions.length ? [{
          id: 'voxel-house', revision, kind: 'voxels', voxelSize: [cell, cell, cell],
          regions: Int32Array.from(regions.flat()),
        }] : [],
      }))).unwrap();
      const geometry = renderer.prepareDynamicGeometryCandidates(inputs.map(({ ref, assetHandle }) => ({
        world, entity: ref.shell, physicsEntity: ref.body, meshHandle: assetHandle, revision,
      }))).unwrap();
      let accepted;
      physics.admitDerivedShapeCandidates(physicsCandidates, () => {
        const result = renderer.acceptDynamicGeometryCandidates(geometry, { world, fixedStep: world.getResource(FixedTime).tick });
        if (!result.ok) return err(result.error);
        accepted = result.value;
        return ok(undefined);
      }).unwrap();
      step();
      if (!accepted) throw new Error('门洞与碰撞未能一起更新');
      lastPublication = accepted;
    }
    for (const { oldHouse, house, ref } of changes) {
      if (house && oldHouse?.doorColor !== house.doorColor)
        world.set(ref.arch, MeshRenderer, { materials: [doorTint(house.doorColor), beam] }).unwrap();
      if (!house) {
        if (surfaceLabels) {
          surfaceLabels.delete(ref.arch);
          surfaceLabels.delete(ref.shell);
          surfaceSnapshot = undefined;
        }
        world.despawn(ref.arch).unwrap();
        world.despawn(ref.shell).unwrap();
        world.despawn(ref.body).unwrap();
        handles.delete(oldHouse.id);
      }
    }
    step();
    houses = after.houses;
    liveChanges = [];
  }

  async function drawScene(rendererForDraw) {
    syncFireWeatherSurface();
    updateCamera();
    propagateTransforms(world).unwrap();
    const frame = await drawReadyFrame(rendererForDraw, { source }, undefined, { timeoutMs: 16000 });
    hasPresented = true;
    return frame;
  }

  function paintPreparation(onReceipt) {
    return drawScene({ draw(request) {
      const result = renderer.draw(request);
      if (result.ok) onReceipt(result.value);
      return result;
    } });
  }

  async function renderCommitted() {
    const frame = await drawScene(renderer);
    return {
      frameId: frame.frameId,
      geometry: lastPublication.map(candidate => {
        const receipt = renderer.dynamicGeometryReceipt(candidate);
        return receipt?.frameId ?? null;
      }),
    };
  }

  function advanceAircraft() {
    let hasAircraft = false;
    for (const rec of physicalStructureHandles.values()) {
      if (rec.mobility !== 'flying' || !physics.hasBody(rec.body)) continue;
      hasAircraft = true;
      const nextTick = (rec.flightTick + 1) % aircraftOrbitPeriodTicks;
      const angle = nextTick * 2 * Math.PI / aircraftOrbitPeriodTicks;
      const [x, y, z] = rec.initialPos;
      const pos = [x + aircraftOrbitRadiusMeters * (Math.cos(angle) - 1), y,
        z + aircraftOrbitRadiusMeters * Math.sin(angle)];
      const current = world.get(rec.body, Transform).unwrap().pos;
      const swept = physics.sweepShape({ origin: [...current],
        motion: [pos[0] - current[0], pos[1] - current[1], pos[2] - current[2]],
        maxHits: 1, excludeEntities: rec.sweepExclusions, includeSensors: false, shape: rec.flightShape });
      rec.flightBlocked = !swept.ok || swept.value.truncated || swept.value.hits.length > 0;
      if (rec.flightBlocked) continue;
      const heading = -angle - rec.yawQuarter * Math.PI / 2;
      world.set(rec.body, Transform, { pos, quat: yawQuat(heading) }).unwrap();
      if (rec.propellerEntity !== undefined) {
        world.set(rec.propellerEntity, Transform, { quat: propellerQuaternion(rec.propeller.axis, nextTick) }).unwrap();
      }
      rec.flightTick = nextTick;
    }
    return hasAircraft;
  }

  function snapshotDynamicProps(worldRevision) {
    const props = [];
    for (const rec of physicalStructureHandles.values()) {
      if (rec.mobility !== 'pushable' || !physics.hasBody(rec.body)) continue;
      const motion = physics.getBodyMotion?.(rec.body);
      const transform = world.get(rec.body, Transform).unwrap();
      const pos = motion?.ok ? motion.value.position : transform.pos;
      const rot = motion?.ok ? motion.value.rotation : transform.quat;
      props.push({
        id: rec.id,
        opsKey: rec.opsKey,
        position: [Number(pos[0]) || 0, Number(pos[1]) || 0, Number(pos[2]) || 0],
        rotation: [Number(rot[0]) || 0, Number(rot[1]) || 0, Number(rot[2]) || 0, Number(rot[3]) || 1],
      });
    }
    if (!props.length) return undefined;
    props.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return { schemaVersion: 1, worldRevision, props };
  }

  function markDynamicPropsSaved() {
    for (const rec of physicalStructureHandles.values()) {
      if (rec.mobility !== 'pushable' || !physics.hasBody(rec.body)) continue;
      const motion = physics.getBodyMotion?.(rec.body);
      const pos = motion?.ok ? motion.value.position : world.get(rec.body, Transform).unwrap().pos;
      rec.lastSavedPos = [Number(pos[0]) || 0, Number(pos[1]) || 0, Number(pos[2]) || 0];
    }
  }

  function restoreDynamicProps(archive) {
    const byId = new Map((archive?.props ?? []).map(entry => [entry.id, entry]));
    let restoredAny = false;
    for (const rec of physicalStructureHandles.values()) {
      if (rec.mobility !== 'pushable' || !physics.hasBody(rec.body)) continue;
      const saved = byId.get(rec.id);
      let targetPos;
      let targetRot;
      if (saved && saved.opsKey === rec.opsKey) {
        targetPos = [saved.position[0], saved.position[1], saved.position[2]];
        targetRot = [saved.rotation[0], saved.rotation[1], saved.rotation[2], saved.rotation[3]];
      } else if (archive === null) {
        targetPos = [...rec.initialPos];
        targetRot = [0, 0, 0, 1];
      } else {
        continue;
      }
      physics.setBodyMotion?.(rec.body, {
        position: targetPos,
        rotation: targetRot,
        linearVelocity: [0, 0, 0],
        angularVelocity: [0, 0, 0],
      });
      world.set(rec.body, Transform, { pos: [...targetPos], quat: [...targetRot] }).unwrap();
      rec.lastSavedPos = [...targetPos];
      restoredAny = true;
    }
    if (restoredAny) propagateTransforms(world).unwrap();
    dynamicPropsDirty = false;
    dynamicPropsDirtyTicks = 0;
    hadAwakePushable = false;
    return restoredAny;
  }

  function consumeDynamicPropsDirty() {
    if (!dynamicPropsDirty) return false;
    dynamicPropsDirty = false;
    return true;
  }

  function hasUnsavedDynamicProps() {
    if (dynamicPropsDirty) return true;
    for (const rec of physicalStructureHandles.values()) {
      if (rec.mobility !== 'pushable' || !physics.hasBody(rec.body)) continue;
      const motion = physics.getBodyMotion?.(rec.body);
      const pos = motion?.ok ? motion.value.position : world.get(rec.body, Transform).unwrap().pos;
      const saved = rec.lastSavedPos ?? rec.initialPos;
      if (Math.hypot(pos[0] - saved[0], pos[1] - saved[1], pos[2] - saved[2]) >= PUSHABLE_SETTLE_DISPLACEMENT_EPSILON) {
        return true;
      }
    }
    return false;
  }

  function trackDynamicPropsAfterStep() {
    let stillMoving = false;
    let displacedSinceSave = false;
    for (const rec of physicalStructureHandles.values()) {
      if (rec.mobility !== 'pushable' || !physics.hasBody(rec.body)) continue;
      const motion = physics.getBodyMotion?.(rec.body);
      if (!motion?.ok) continue;
      const speed3d = Math.hypot(...motion.value.linearVelocity);
      if (!motion.value.sleeping && speed3d > PUSHABLE_AWAKE_SPEED_EPSILON) stillMoving = true;
      const saved = rec.lastSavedPos ?? rec.initialPos;
      if (Math.hypot(motion.value.position[0] - saved[0], motion.value.position[1] - saved[1], motion.value.position[2] - saved[2]) >=
          PUSHABLE_SETTLE_DISPLACEMENT_EPSILON) {
        displacedSinceSave = true;
      }
    }
    if (stillMoving) {
      hadAwakePushable = true;
      if (displacedSinceSave && ++dynamicPropsDirtyTicks >= 30) {
        dynamicPropsDirty = true;
        dynamicPropsDirtyTicks = 0;
      }
    } else if (hadAwakePushable) {
      hadAwakePushable = false;
      if (displacedSinceSave) dynamicPropsDirty = true;
      dynamicPropsDirtyTicks = 0;
    }
    return stillMoving;
  }

  function move(keys, horizontalSpeedScale = 1) {
    if (pending || renderError) return;
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const lateral = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const magnitude = Math.max(1, Math.hypot(forward, lateral));
    const hasAircraft = advanceAircraft();
    const hasWaterAnim = advanceStructureWater();
    const waterBefore = sampleWaterInteraction(position());
    const inDeepWater = waterBefore.mode === 'swimming';
    if (!forward && !lateral && !verticalSpeed && !keys.has('Space') && !inDeepWater) {
      const pNow = position();
      const supportY = readGroundHeight(pNow.x, pNow.z);
      const groundedIdle = world.get(player, CharacterController).unwrap().grounded ||
        (supportY !== null && Math.abs((pNow.y + playerFootOffset) - supportY) <= 0.12);
      updatePlayerRig(0, 0, groundedIdle, 0, waterBefore.mode);
      if (hasAircraft || hasWaterAnim || hadAwakePushable || autonomousMotionHost?.hasActiveActors()) {
        step();
        const stillMoving = trackDynamicPropsAfterStep();
        return Boolean(hasAircraft || hasWaterAnim || stillMoving || autonomousMotionHost?.hasActiveActors() || (groundedIdle && waterBefore.mode === 'dry'));
      }
      for (const rec of physicalStructureHandles.values()) {
        const motion = physics.getBodyMotion?.(rec.body);
        if (motion?.ok && Math.hypot(...motion.value.linearVelocity) > 0.008) {
          step();
          trackDynamicPropsAfterStep();
          return true;
        }
      }
      return Boolean(groundedIdle && waterBefore.mode === 'dry');
    }
    const grounded = world.get(player, CharacterController).unwrap().grounded;
    const slowing = keys.has('ShiftLeft') || keys.has('ShiftRight');
    if (inDeepWater) {
      const targetFeetY = waterBefore.rawSurfaceY - 0.68;
      if (keys.has('Space')) {
        verticalSpeed = Math.min(3.8, Math.max(verticalSpeed + 0.55, 2.6));
      } else if (slowing) {
        verticalSpeed = Math.max(-1.6, verticalSpeed - 0.24);
      } else {
        const errY = targetFeetY - waterBefore.feetY;
        const desiredV = Math.max(-1.8, Math.min(2.2, errY * 4.2));
        verticalSpeed = verticalSpeed * 0.80 + desiredV * 0.20;
      }
    } else {
      if (keys.has('Space') && (grounded || waterBefore.inWater)) verticalSpeed = 4.3;
      verticalSpeed = Math.max(verticalSpeed - 0.18, -12);
      if (grounded) verticalSpeed = Math.max(verticalSpeed, -0.4);
    }
    const waterSpeedFactor = inDeepWater ? 0.74 : waterBefore.inWater ? 0.84 : 1.0;
    const speed = (slowing && !inDeepWater ? 0.051 * 0.24 : 0.051) * waterSpeedFactor * horizontalSpeedScale / magnitude;
    const dx = (lateral * Math.cos(lookingYaw) - forward * Math.sin(lookingYaw)) * speed;
    const dz = (-forward * Math.cos(lookingYaw) - lateral * Math.sin(lookingYaw)) * speed;
    physics.moveAndSlide(player, vec3.create(dx, verticalSpeed / 60, dz), { applyImpulsesToDynamicBodies: true });
    const desiredHoriz = Math.hypot(dx, dz);
    if (desiredHoriz > 1e-4 && physicalStructureHandles.size > 0 && physics.applyBodyImpulse) {
      const pAfter = position();
      const playerPos = [pAfter.x, pAfter.y, pAfter.z];
      for (const rec of physicalStructureHandles.values()) {
        if (rec.mobility !== 'pushable' || !physics.hasBody(rec.body)) continue;
        const motion = physics.getBodyMotion?.(rec.body);
        const propPos = motion?.ok ? motion.value.position : world.get(rec.body, Transform).unwrap().pos;
        const propVel = motion?.ok ? motion.value.linearVelocity : [0, 0, 0];
        const push = computePushableImpulse({
          playerPos,
          playerRadius: playerCapsule.radiusMeters,
          playerHalfHeight: playerCapsule.halfSegmentMeters,
          moveDx: dx,
          moveDz: dz,
          propPos,
          propHalfExtents: rec.halfExtents,
          propMassKg: rec.massKg,
          propLinearVelocity: propVel,
        });
        if (push.shouldPush) {
          physics.wakeBody?.(rec.body);
          const applied = physics.applyBodyImpulse(rec.body, push.impulse);
          if (applied?.ok) hadAwakePushable = true;
        }
      }
    }
    step();
    trackDynamicPropsAfterStep();
    const groundedAfter = world.get(player, CharacterController).unwrap().grounded;
    const waterAfter = sampleWaterInteraction(position());
    if (groundedAfter && waterAfter.mode !== 'swimming') verticalSpeed = 0;
    updatePlayerRig(dx, dz, groundedAfter, verticalSpeed, waterAfter.mode);
    return true;
  }

  function presentMotion() {
    if (pending || renderError) return;
    updateCamera();
    propagateTransforms(world).unwrap();
    const frame = renderer.draw({ source });
    if (!frame.ok && frame.error.code !== 'frame-submit-rejected') throw frame.error;
  }

  let captureConstruction = false;
  const captureScene = {
    renderer, world, camera, source, canvas,
    prepare() {
      if (renderError || (pending && !captureConstruction)) throw new Error('草原场景尚未准备好采集。');
      syncFireWeatherSurface();
      updateCamera();
      propagateTransforms(world).unwrap();
    },
  };
  const capture = createCaptureSource?.({ ...captureScene, prepare() {
    if (pending) throw new Error('草原场景尚未准备好采集。');
    captureScene.prepare();
  } });
  const fullCapture = attachmentCapture?.bind(captureScene);
  const reviewCapture = createCaptureSource?.({ ...captureScene, prepare() { propagateTransforms(world).unwrap(); } });

  function readReviewCamera() {
    const transform = world.get(camera, Transform).unwrap();
    const settings = world.get(camera, Camera).unwrap();
    return { positionMeters: [...transform.pos], orientation: [...transform.quat], verticalFovRadians: settings.fov,
      nearMeters: settings.near, farMeters: settings.far, width: canvas.width, height: canvas.height };
  }

  async function sampleReview(frame, requested) {
    if (pending || renderError || !reviewCapture) throw new Error('当前场景不能读取评审截图。');
    const settings = { ...world.get(camera, Camera).unwrap() };
    const { pos, quat } = world.get(camera, Transform).unwrap();
    const live = { pos: [...pos], quat: [...quat] };
    let submitted, actual;
    try {
      world.set(camera, Camera, { ...settings, fov: requested.verticalFovRadians,
        near: requested.nearMeters, far: requested.farMeters }).unwrap();
      world.set(camera, Transform, { pos: requested.positionMeters, quat: requested.orientation }).unwrap();
      actual = readReviewCamera();
      submitted = reviewCapture.sample(frame);
    } finally {
      world.set(camera, Camera, settings).unwrap();
      world.set(camera, Transform, live).unwrap();
      propagateTransforms(world).unwrap();
    }
    return { sample: await submitted, camera: actual };
  }

  function reviewRaycast({ fromMeters, direction, distanceMeters }, worldId) {
    const native = physics.raycast(vec3.create(...fromMeters), vec3.create(...direction), distanceMeters,
      undefined, { excludeEntities: [player], includeSensors: false });
    if (!native) return { ok: true, hit: null };
    let entityId = native.entity === terrain ? 'terrain/soil' : undefined;
    for (const [id, { body }] of handles) if (native.entity === body) { entityId = id; break; }
    return { ok: true, hit: { pointMeters: [...native.point], distanceMeters: native.timeOfImpact,
      ref: entityId ? { worldId, entityId } : null } };
  }

  function nativeSolidRef(entity, worldId) {
    if (entity === terrain) return { worldId, entityId: 'terrain/soil' };
    for (const [entityId, house] of handles) {
      if (entity === house.body) return { worldId, entityId };
    }
    return null;
  }

  function overlapTeleportCapsule(center, worldId, out) {
    const result = physics.sweepShape({
      origin: center, motion: [0, 0, 0], maxHits: 16, excludeEntities: [player], includeSensors: false,
      shape: { kind: 'capsule', radius: playerCapsule.radiusMeters, halfHeight: playerCapsule.halfSegmentMeters },
    });
    if (!result.ok) {
      // Rapier has already reported an overlap in this case. Only the target witness is missing.
      return result.error.code === 'physics-query-failed' &&
        result.error.detail.reason === 'native overlap lacks target contact evidence' ? 'blocked' : 'unavailable';
    }
    const blocking = result.value.hits[0];
    if (!blocking && result.value.truncated) return 'unavailable';
    out.ref = blocking ? nativeSolidRef(blocking.entity, worldId) : null;
    return blocking ? 'blocked' : 'clear';
  }

  function readTeleportSupport(from, distance, worldId, out) {
    const result = physics.sweepShape({
      origin: from, motion: [0, -distance, 0], maxHits: 16, excludeEntities: [player], includeSensors: false,
      initialOverlap: 'ignore', shape: { kind: 'sphere', radius: 0.001 },
    });
    if (!result.ok || result.value.truncated) return 'unavailable';
    const ground = result.value.hits[0];
    if (!ground) return 'miss';
    out.yMeters = ground.point[1];
    out.upNormal = ground.normal[1];
    out.ref = nativeSolidRef(ground.entity, worldId);
    return 'hit';
  }

  function commitTeleportLanding(center, grounded, feet) {
    const halfHeight = playerCapsule.radiusMeters + playerCapsule.halfSegmentMeters;
    const destination = vec3.create(...center);
    if (Math.hypot(destination[0] - center[0], destination[1] - center[1], destination[2] - center[2]) > 0.005) return false;
    const before = physics.getBodyMotion(player);
    if (!before.ok) return false;
    const oldGrounded = world.get(player, CharacterController).unwrap().grounded;
    try {
      physics.synchronizeCharacter(player, { position: destination, grounded });
      const after = physics.getBodyMotion(player);
      if (after.ok) {
        const [x, y, z] = after.value.position;
        const error = Math.hypot(x - center[0], y - center[1], z - center[2]);
        if (Number.isFinite(error) && error <= 0.01) {
          feet[0] = x;
          feet[1] = y - halfHeight;
          feet[2] = z;
          verticalSpeed = 0;
          return true;
        }
      }
    } catch (error) {
      console.error('未能同步原生角色落点', error);
    }
    const { position, rotation, linearVelocity, angularVelocity } = before.value;
    try {
      physics.synchronizeCharacter(player, { position: vec3.create(...position), grounded: oldGrounded });
      physics.setBodyMotion(player, { position, rotation, linearVelocity, angularVelocity }).unwrap();
    } catch (error) {
      renderError = 'teleport-rollback-failed';
      console.error('原生角色需要恢复', error);
    }
    return false;
  }

  function readGroundHeight(xMeters, zMeters) {
    if (Math.abs(xMeters) > 63.5 || Math.abs(zMeters) > 63.5) return null;
    const exclude = [player, ...[...physicalStructureHandles.values()].map(rec => rec.body)];
    const origin = vec3.create(xMeters, 8193, zMeters);
    const hit = physics.raycast(origin, vec3.create(0, -1, 0), 16386, undefined, {
      excludeEntities: exclude, includeSensors: false,
    });
    return hit && Number.isFinite(hit.point[1]) ? hit.point[1] : null;
  }

  function readTerrainOnlyHeight(xMeters, zMeters) {
    if (Math.abs(xMeters) > 63.5 || Math.abs(zMeters) > 63.5) return null;
    const origin = vec3.create(xMeters, 8193, zMeters);
    const hit = physics.raycast(origin, vec3.create(0, -1, 0), 16386, undefined, {
      excludeEntities: [player, ...[...physicalStructureHandles.values()].map(rec => rec.body), ...[...handles.values()].map(h => h.body)],
      includeSensors: false,
    });
    if (!hit || !Number.isFinite(hit.point[1])) return null;
    return hit.entity === terrain ? hit.point[1] : (levelBase ? hit.point[1] : 0);
  }

  function readIndoorRoom() {
    const pPos = position();
    const halfHeight = playerCapsule.radiusMeters + playerCapsule.halfSegmentMeters;
    const feetY = Math.max(0, pPos.y - halfHeight);
    for (const house of houses) {
      if (!withinHouse(pPos, house)) continue;
      const floorHeight = floorCells * cell;
      if (feetY < -0.15 || feetY >= floorHeight * house.floors) continue;
      const floorIdx = house.floors > 1 && feetY >= floorHeight - 0.4 ? 1 : 0;
      const floorY = floorIdx * floorHeight;
      const ceilingY = floorIdx === 0 && house.floors > 1
        ? (floorCells - 1) * cell
        : (floorIdx + 1) * floorHeight;
      return {
        kind: 'house',
        id: house.id,
        roomTitle: house.floors > 1 ? `小屋${floorIdx + 1}层室内` : '小屋室内',
        floorY,
        indoorBoundsMeters: {
          min: [house.x - 9 * cell, floorY, house.z - 10 * cell],
          max: [house.x + 9 * cell, ceilingY, house.z + 10 * cell],
        },
      };
    }
    for (const st of committedStructures) {
      if (st.mobility === 'flying' || st.mobility === 'pushable' || st.motionIntent) continue;
      if (!st.ops?.length) continue;
      const bounds = boundsForStructureOps(st.ops);
      const spanX = bounds.max[0] - bounds.min[0];
      const spanY = bounds.max[1] - bounds.min[1];
      const spanZ = bounds.max[2] - bounds.min[2];
      if (spanX < 2.0 || spanZ < 2.0 || spanY < 1.75) continue;
      if (!withinStructureInterior(pPos, bounds)) continue;
      const floorY = Math.max(bounds.min[1], Math.round(feetY / cell) * cell);
      let ceilingY = bounds.max[1] - cell;
      for (const op of st.ops) {
        if (op.materialId === 'water') continue;
        const minX = op.aabb.min[0] * cell, maxX = op.aabb.max[0] * cell;
        const minY = op.aabb.min[1] * cell;
        const minZ = op.aabb.min[2] * cell, maxZ = op.aabb.max[2] * cell;
        if (pPos.x >= minX && pPos.x <= maxX && pPos.z >= minZ && pPos.z <= maxZ && minY >= floorY + 1.5) {
          ceilingY = Math.min(ceilingY, minY);
        }
      }
      if (ceilingY < floorY + 1.5) ceilingY = Math.max(floorY + 2.0, bounds.max[1]);
      return {
        kind: 'structure',
        id: st.id,
        roomTitle: `${String(st.name || '建筑').slice(0, 24)}室内`,
        floorY,
        indoorBoundsMeters: {
          min: [bounds.min[0] + cell, floorY, bounds.min[2] + cell],
          max: [bounds.max[0] - cell, ceilingY, bounds.max[2] - cell],
        },
      };
    }
    return null;
  }

  function collectPlacementContext(options = {}) {
    const pPos = position();
    const indoorRoom = readIndoorRoom();
    const excludeIds = options?.excludeStructureIds instanceof Set
      ? options.excludeStructureIds
      : Array.isArray(options?.excludeStructureIds)
        ? new Set(options.excludeStructureIds)
        : null;
    const obstaclesMeters = [];
    for (const house of houses) {
      if (indoorRoom?.kind === 'house' && indoorRoom.id === house.id) {
        const regions = regionsForHouse(house.floors);
        for (const [xmin, ymin, zmin, xmax, ymax, zmax] of regions) {
          const minY = ymin * cell;
          const maxY = ymax * cell;
          // Skip floor slabs at or below the current indoor floor so furniture can rest on 1F/2F floors.
          if (maxY <= indoorRoom.floorY + 0.12 && minY >= indoorRoom.floorY - 0.55) continue;
          obstaclesMeters.push({
            min: [house.x + xmin * cell, minY, house.z + zmin * cell],
            max: [house.x + xmax * cell, maxY, house.z + zmax * cell],
          });
        }
        continue;
      }
      obstaclesMeters.push(boundsForRegions(regionsForHouse(house.floors), house));
    }
    for (const st of committedStructures) {
      if (excludeIds?.has(st.id)) continue;
      if (indoorRoom?.kind === 'structure' && indoorRoom.id === st.id) {
        for (const op of st.ops) {
          if (op.materialId === 'water') continue;
          const minY = op.aabb.min[1] * cell;
          const maxY = op.aabb.max[1] * cell;
          if (maxY <= indoorRoom.floorY + 0.12 && minY >= indoorRoom.floorY - 0.55) continue;
          obstaclesMeters.push({
            min: [op.aabb.min[0] * cell, minY, op.aabb.min[2] * cell],
            max: [op.aabb.max[0] * cell, maxY, op.aabb.max[2] * cell],
          });
        }
        continue;
      }
      if (st.motionIntent?.kind === 'low-flight') {
        obstaclesMeters.push(birdCorridorBounds(boundsForStructureOps(st.ops), st.motionIntent));
        continue;
      }
      if (st.motionIntent?.kind === 'ground-gait') {
        const live = autonomousMotionHost?.observe().find(item => item.id === st.id);
        if (live?.nativePos) {
          const b = boundsForStructureOps(st.ops);
          const hx = (b.max[0] - b.min[0]) * 0.5, hy = (b.max[1] - b.min[1]) * 0.5, hz = (b.max[2] - b.min[2]) * 0.5;
          obstaclesMeters.push({
            min: [live.nativePos[0] - hx, live.nativePos[1] - hy, live.nativePos[2] - hz],
            max: [live.nativePos[0] + hx, live.nativePos[1] + hy, live.nativePos[2] + hz],
          });
          continue;
        }
      }
      if (st.mobility === 'flying') {
        obstaclesMeters.push(aircraftCorridorBounds(boundsForStructureOps(st.ops)));
        continue;
      }
      if (st.mobility === 'pushable') {
        const rec = physicalStructureHandles.get(st.id);
        if (rec) {
          const pos = world.get(rec.body, Transform).unwrap().pos;
          const [hx, hy, hz] = rec.halfExtents;
          obstaclesMeters.push({ min: [pos[0] - hx, pos[1] - hy, pos[2] - hz], max: [pos[0] + hx, pos[1] + hy, pos[2] + hz] });
          continue;
        }
      }
      obstaclesMeters.push(boundsForStructureOps(st.ops));
    }
    const normalizedYaw = ((lookingYaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const yawQuarter = (Math.round(normalizedYaw / (Math.PI / 2)) % 4);
    const indoorBoundsMeters = indoorRoom?.indoorBoundsMeters;
    const sampleGroundHeight = indoorRoom && indoorBoundsMeters
      ? (xMeters, zMeters) => {
          if (xMeters >= indoorBoundsMeters.min[0] - 0.05 && xMeters <= indoorBoundsMeters.max[0] + 0.05 &&
              zMeters >= indoorBoundsMeters.min[2] - 0.05 && zMeters <= indoorBoundsMeters.max[2] + 0.05) {
            return indoorRoom.floorY;
          }
          return readTerrainOnlyHeight(xMeters, zMeters);
        }
      : readTerrainOnlyHeight;
    return {
      yawQuarter,
      lookForwardXZ: [-Math.sin(lookingYaw), -Math.cos(lookingYaw)],
      playerOriginMeters: [pPos.x, pPos.y, pPos.z],
      obstaclesMeters,
      ...(indoorBoundsMeters && { indoorBoundsMeters }),
      worldBoundsMeters: { min: [-61, -4, -61], max: [61, 48, 61] },
      sampleGroundHeight,
    };
  }

  function readWaterColumn(region, cellX, cellZ) {
    const scale = region.metersPerCell;
    const ground = readGroundHeight((cellX + 0.5) * scale, (cellZ + 0.5) * scale);
    if (ground === null) return null;
    const floorUnits = Math.round(ground / region.metersPerHeightUnit);
    return { cellX, cellZ, floorUnits, blocked: false };
  }

  function readWaterBody(feet) {
    const { pos } = world.get(player, Transform).unwrap();
    const halfHeight = playerCapsule.radiusMeters + playerCapsule.halfSegmentMeters;
    feet[0] = pos[0];
    feet[1] = pos[1] - halfHeight;
    feet[2] = pos[2];
    return halfHeight * 2;
  }

  function bindWaterSurface(service, region, field) {
    waterSurface?.dispose();
    waterSurface = undefined;
    if (field) waterSurface = service.bind({ world, assets, renderer }, region, field);
  }

  function bindFireWeatherSurface(service, field, seed) {
    if (boundFireField === field) return;
    fireWeatherSurface?.dispose();
    fireWeatherSurface = undefined;
    boundFireField = undefined;
    drawnFireWeather = undefined;
    if (!field || !service) return;
    fireWeatherSurface = service.bind({ world, assets }, field, seed);
    boundFireField = field;
  }

  function syncFireWeatherSurface() {
    if (!fireWeatherSurface) return false;
    readWaterBody(weatherFocus);
    const result = fireWeatherSurface.sync(weatherFocus);
    if (!result.ok) {
      drawnFireWeather = undefined;
      throw new Error(result.message);
    }
    drawnFireWeather = result.frame;
    return result.changed;
  }

  function describeWorldEntities(area) {
    const observations = [];
    for (const house of houses) {
      const regions = regionsForHouse(house.floors);
      const entityId = house.id;
      observations.push({ ref: { entityId }, role: '小屋', areas: [area], bounds: boundsForRegions(regions, house) });
      for (const { id, name, regions: wall } of houseWalls) {
        const bounds = boundsForRegions(wall.map(index => regions[index]), house);
        observations.push({ ref: { entityId, partId: id }, name, role: '墙体', aliases: ['墙'], areas: [area], bounds,
          origin: bounds.min.map((value, axis) => (value + bounds.max[axis]) * 0.5) });
      }
    }
    return observations;
  }

  function surfaceTargets(worldId) {
    const binding = (entityId, partId, entity, slot, baseMaterial, label) => ({
      ref: { worldId, entityId, ...(partId && { partId }) }, entity, slot, baseMaterial, label,
    });
    const targets = [binding('prairie/ground', undefined, terrain, 0, dirt, '地面')];
    for (const house of houses) {
      const { shell, arch } = handles.get(house.id);
      const prefix = `小屋 ${house.id.slice(6)} · `;
      for (const [slot, part] of houseMaterialParts.entries()) {
        if (part.regions || house.floors > 1) targets.push(binding(house.id, part.id, shell, slot, wall, prefix + part.name));
      }
      targets.push(binding(house.id, 'entrance-walls', arch, 0, doorTint(house.doorColor), prefix + '门框'));
      targets.push(binding(house.id, 'entrance-lintel', arch, 1, beam, prefix + '门楣'));
    }
    return targets;
  }


  const gameplayMeshes = new Map();
  const gameplayPalette = new Map();
  let unitBoxMesh;
  function gameplayColorMaterial(colorKey) {
    if (gameplayPalette.has(colorKey)) return gameplayPalette.get(colorKey);
    const colors = {
      blue: [[0.22, 0.48, 0.82, 1], 0.45],
      red: [[0.82, 0.24, 0.20, 1], 0.48],
      gold: [[0.88, 0.70, 0.20, 1], 0.32],
      teal: [[0.18, 0.68, 0.64, 1], 0.38],
      bronze: [[0.68, 0.46, 0.22, 1], 0.40],
      steel: [[0.54, 0.58, 0.63, 1], 0.30],
      ember: [[0.94, 0.42, 0.14, 1], 0.28],
      stone: [[0.56, 0.54, 0.49, 1], 0.85],
    };
    const spec = colors[colorKey] ?? colors.stone;
    const mat = material(spec[0], spec[1]);
    gameplayPalette.set(colorKey, mat);
    return mat;
  }

  function syncGameplayActors(actors = []) {
    const activeIds = new Set();
    unitBoxMesh ??= assets.create(createBoxGeometry(1, 1, 1).unwrap()).unwrap();
    for (const item of actors) {
      activeIds.add(item.id);
      const halfYaw = (item.yaw ?? 0) * 0.5;
      const quat = [0, Math.sin(halfYaw), 0, Math.cos(halfYaw)];
      let record = gameplayMeshes.get(item.id);
      if (!record) {
        const mat = gameplayColorMaterial(item.colorKey);
        const entity = world.spawn(
          { component: Transform, data: { pos: [...item.pos], quat, scale: [...item.size] } },
          { component: MeshFilter, data: { assetHandle: unitBoxMesh } },
          { component: MeshRenderer, data: { materials: [mat] } },
        ).unwrap();
        record = { entity, colorKey: item.colorKey };
        gameplayMeshes.set(item.id, record);
      } else {
        world.set(record.entity, Transform, { pos: [...item.pos], quat, scale: [...item.size] }).unwrap();
        if (record.colorKey !== item.colorKey) {
          record.colorKey = item.colorKey;
          world.set(record.entity, MeshRenderer, { materials: [gameplayColorMaterial(item.colorKey)] }).unwrap();
        }
      }
    }
    for (const [id, rec] of gameplayMeshes.entries()) {
      if (!activeIds.has(id)) {
        try { world.despawn(rec.entity); } catch {}
        gameplayMeshes.delete(id);
      }
    }
    propagateTransforms(world).unwrap();
  }

  return {
    apply,
    activateAutonomousMotion() {
      const token = autonomousMotionHost?.activate() ?? 0;
      if (token > 0 && autonomousMotionHost?.hasActiveActors()) step();
      return token;
    },
    snapshotDynamicProps,
    restoreDynamicProps,
    consumeDynamicPropsDirty,
    hasUnsavedDynamicProps,
    markDynamicPropsSaved,
    collectPlacementContext,
    readEnvironmentLandmarks() {
      return prairieTrees.map(([x, z, scale], idx) => ({
        id: `tree-${idx + 1}`,
        title: `树 ${idx + 1}`,
        position: [x, 0, z],
        widthMeters: Math.round(2.4 * scale * 4) / 4,
        heightMeters: Math.round(3.2 * scale * 4) / 4,
        depthMeters: Math.round(2.4 * scale * 4) / 4,
      }));
    },
    readIndoorRoom,
    syncGameplayActors,
    readLookAngles() { return { yawRadians: lookingYaw, pitchRadians: pointerPitch }; },
    constructionPreview,
    createConstructionCapture(service) {
      if (!fullCapture) throw new Error('The prairie scene has no native capture attachments');
      constructionCapture ??= service.create({ world, assets });
      return constructionCapture;
    },
    capture,
    fullCapture,
    readReviewCamera,
    reviewRaycast,
    sampleReview,
    describeWorldEntities,
    surfaceTargets,
    presentSurfaces(input) { return materialScene?.present(input); },
    async prepareSurfacePresentation(onFrame) { await paintPreparation(onFrame); },
    readEnvironment,
    readWaterColumn,
    readGroundHeight,
    readPlayerFeet() {
      const feet = [0, 0, 0];
      readWaterBody(feet);
      return feet;
    },
    readWaterBody,
    readTeleportFeet(out) { return readWaterBody(out) / 2; },
    overlapTeleportCapsule,
    readTeleportSupport,
    commitTeleportLanding,
    bindWaterSurface,
    setWaterSurfaceSampler(fn) { externalWaterSurfaceSampler = fn; },
    bindFireWeatherSurface,
    syncFireWeatherSurface,
    readFireWeatherRender() {
      return drawnFireWeather && { frame: drawnFireWeather, bindings: fireWeatherSurface.bindings() };
    },
    refreshWaterSurface() { return waterSurface?.refresh(); },
    readWaterSurfaceBindings() { return waterSurface?.bindings() ?? []; },
    previewEnvironment,
    prepareEnvironment(revision) { return environmentSession?.prepareCommit(revision); },
    syncEnvironment,
    cancelEnvironment,
    setConstructionCapture(value) { captureConstruction = value; },
    surfaceBindings: fullCapture ? () => {
      surfaceSnapshot ??= fullCaptureHost.describeBindings([...surfaceLabels.values()]);
      return surfaceSnapshot;
    } : undefined,
    renderCommitted,
    move,
    presentMotion,
    async presentConstruction() {
      if (renderError) throw new Error(renderError);
      return drawScene(renderer);
    },
    position,
    prepareInitialPlayer,
    bindCamera(service) { playerCamera = service; },
    setAircraftView(id) {
      if (id !== undefined && physicalStructureHandles.get(id)?.mobility !== 'flying') return false;
      if (aircraftViewId === id) return false;
      aircraftViewId = id;
      return true;
    },
    readCameraAnchor,
    readPlayerKinematics,
    setPending(value) { pending = value; },
    turn(dx, dy) {
      lookingYaw -= dx * 0.003;
      pointerPitch = Math.max(-0.35, Math.min(0.36, pointerPitch - dy * 0.003));
    },
    buildAnchor() {
      const { x, z } = position();
      return {
        x: Math.round((x - Math.sin(lookingYaw) * 6.5) / cell) * cell,
        z: Math.round((z - Math.cos(lookingYaw) * 6.5) / cell) * cell,
      };
    },
    houseEntrance(house) { return [house.x + doorCenter[0], doorCenter[1], house.z + doorCenter[2]]; },
    inside(house) {
      const point = position();
      if (!withinHouse(point, house)) return 0;
      return point.y > 2.3 ? 2 : 1;
    },
    observe() {
      const overview = playerCamera?.readOverview(overviewPose) ? { ...overviewPose } : undefined;
      const sunData = world.get(sun, DirectionalLight).unwrap();
      const grounded = world.get(player, CharacterController).unwrap().grounded;
      const pushableProps = [...physicalStructureHandles.values()].filter(rec => rec.mobility === 'pushable').map(rec => {
        const pos = [...world.get(rec.body, Transform).unwrap().pos];
        const motion = physics.getBodyMotion?.(rec.body);
        const nativePos = motion?.ok ? [...motion.value.position] : null;
        const vel = motion?.ok ? [...motion.value.linearVelocity] : [0, 0, 0];
        const horizSpeed = Math.hypot(vel[0], vel[2]);
        const disp = Math.hypot(pos[0] - rec.initialPos[0], pos[2] - rec.initialPos[2]);
        const syncErr = nativePos ? Math.hypot(pos[0] - nativePos[0], pos[1] - nativePos[1], pos[2] - nativePos[2]) : 0;
        return {
          id: rec.id,
          name: rec.name,
          massKg: rec.massKg,
          pos,
          renderPos: pos,
          nativePos,
          syncErrorMeters: Math.round(syncErr * 10000) / 10000,
          sleeping: motion?.ok ? Boolean(motion.value.sleeping) : false,
          initialPos: rec.initialPos,
          halfExtents: rec.halfExtents,
          displacementMeters: Math.round(disp * 1000) / 1000,
          horizontalSpeedMps: Math.round(horizSpeed * 1000) / 1000,
          hasNativeBody: physics.hasBody(rec.body),
        };
      });
      const flyingAircraft = [...physicalStructureHandles.values()].filter(rec => rec.mobility === 'flying').map(rec => {
        const motion = physics.getBodyMotion(rec.body);
        return { id: rec.id, name: rec.name, hasNativeBody: physics.hasBody(rec.body), flightTick: rec.flightTick, blocked: rec.flightBlocked,
          initialPos: [...rec.initialPos], renderPos: [...world.get(rec.body, Transform).unwrap().pos],
          nativePos: motion.ok ? [...motion.value.position] : null,
          propellerRotation: rec.propellerEntity === undefined ? null
            : [...world.get(rec.propellerEntity, Transform).unwrap().quat] };
      });
      const staticStructures = committedStructures.filter(st => st.mobility !== 'pushable' && st.mobility !== 'flying' && !(st.motionIntent && st.motionIntent.kind !== 'static')).map(st => ({
        id: st.id,
        name: st.name ?? st.id,
        bounds: boundsForStructureOps(st.ops),
        boxCount: st.ops.length,
      }));
      return {
        tick: world.getResource(FixedTime).tick,
        renderError: renderError ?? null,
        pendingCandidates: liveChanges.length,
        structureSurfaces: structureEntities.size,
        viewMode: !overview && physicalStructureHandles.has(aircraftViewId) ? 'aircraft' : overview ? 'overview' : 'player',
        aircraftViewId: !overview && physicalStructureHandles.has(aircraftViewId) ? aircraftViewId : undefined,
        overview,
        shadow: {
          castShadow: Boolean(sunData.castShadow),
          cascadeCount: sunData.cascadeCount,
          mapSize: sunData.mapSize,
          shadowDistance: sunData.shadowDistance,
          contactShadowLength: sunData.contactShadowLength,
          direction: [...sunData.direction],
          intensity: sunData.intensity,
        },
        humanoid: {
          partCount: humanoidPartCount,
          locomotionState,
          idleAction,
          idleTicks,
          horizontalSpeedMps: Math.round(lastHorizontalSpeedMps * 1000) / 1000,
          characterYaw: Math.round(characterYaw * 1000) / 1000,
          walkPhase: Math.round(walkPhase * 1000) / 1000,
          grounded,
          verticalSpeed: Math.round(verticalSpeed * 1000) / 1000,
        },
        physicsInteraction: {
          pushableProps,
          flyingAircraft,
          autonomousActors: autonomousMotionHost?.observe() ?? [],
          staticStructures,
          waterInteraction: {
            ...waterInteractionState,
            structureWaterVolumes: structureWaterVolumes.length,
          },
        },
      };
    },
    close() {
      try {
        try { constructionCapture?.dispose(); }
        finally { constructionPreview?.dispose(); }
      }
      finally {
        try {
          autonomousMotionHost?.dispose();
          clearStructureWaterVolumes();
          if (structureWaterMaterial !== undefined) try { assets.release(structureWaterMaterial); } catch {}
          for (const id of [...physicalStructureHandles.keys()]) despawnPhysicalStructure(id);
          roomLighting.hide();
          structures?.close();
        }
        finally {
          try {
            try { waterSurface?.dispose(); }
            finally {
              try { fireWeatherSurface?.dispose(); }
              finally {
                try { environmentSession?.dispose(); }
                finally { materialScene?.dispose(); }
              }
            }
          }
          finally {
            releasePhysics();
            renderer.dispose();
            worldContext.dispose?.();
          }
        }
      }
    },
  };
}

function withinHouse(point, house) {
  return Math.abs(point.x - house.x) < 2.5 && Math.abs(point.z - house.z) < 2.65;
}

function computeStructureBoundsMeters(structures) {
  if (!structures?.length) return [];
  const result = [];
  for (const structure of structures) {
    if (!structure.ops?.length) continue;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const op of structure.ops) {
      if (op.aabb.min[0] < minX) minX = op.aabb.min[0];
      if (op.aabb.min[1] < minY) minY = op.aabb.min[1];
      if (op.aabb.min[2] < minZ) minZ = op.aabb.min[2];
      if (op.aabb.max[0] > maxX) maxX = op.aabb.max[0];
      if (op.aabb.max[1] > maxY) maxY = op.aabb.max[1];
      if (op.aabb.max[2] > maxZ) maxZ = op.aabb.max[2];
    }
    if ((maxX - minX) * cell >= 1.5 && (maxZ - minZ) * cell >= 1.5 && (maxY - minY) * cell >= 1.75) {
      result.push({
        min: [minX * cell, minY * cell, minZ * cell],
        max: [maxX * cell, maxY * cell, maxZ * cell],
      });
    }
  }
  return result;
}

function withinStructureInterior(point, bounds) {
  const inset = 0.08;
  return point.x > bounds.min[0] + inset && point.x < bounds.max[0] - inset &&
    point.z > bounds.min[2] + inset && point.z < bounds.max[2] - inset &&
    point.y >= bounds.min[1] - 0.1 && point.y <= bounds.max[1] - 0.35;
}

function resolveSceneFollowCamera(player, lookingYaw, pointerPitch, indoors, raycast, interiorBounds = null) {
  const sinYaw = Math.sin(lookingYaw);
  const cosYaw = Math.cos(lookingYaw);
  const backX = sinYaw;
  const backZ = cosYaw;
  const rightX = cosYaw;
  const rightZ = -sinYaw;
  const targetDist = indoors ? 1.48 : 3.25;
  const targetHeight = indoors ? 0.86 : 1.46;
  const basePitch = indoors ? -0.26 : -0.27;
  const defaultPos = [player.x + backX * targetDist, player.y + targetHeight, player.z + backZ * targetDist];
  if (!raycast) return { pos: defaultPos, yaw: lookingYaw, pitch: basePitch + pointerPitch };

  const wallMargin = 0.20;
  const ceilingMargin = 0.18;
  const upperFloorInterior = interiorBounds && player.y > interiorBounds.min[1] + 1.4 ? interiorBounds : null;
  const pivot = [player.x, player.y + 0.56, player.z];
  const norm = (vx, vy, vz) => {
    const len = Math.hypot(vx, vy, vz) || 1;
    return [vx / len, vy / len, vz / len];
  };
  const maxInteriorDist = (origin, dir, maxDist, bounds) => {
    if (!bounds) return maxDist;
    const wallInset = 0.37;
    const minB = [bounds.min[0] + wallInset, bounds.min[1] + 0.25, bounds.min[2] + wallInset];
    const maxB = [bounds.max[0] - wallInset, bounds.max[1] - 0.35, bounds.max[2] - wallInset];
    let limit = maxDist;
    for (let i = 0; i < 3; i++) {
      if (dir[i] > 1e-6) { const t = (maxB[i] - origin[i]) / dir[i]; if (t < limit) limit = Math.max(0, t); }
      else if (dir[i] < -1e-6) { const t = (minB[i] - origin[i]) / dir[i]; if (t < limit) limit = Math.max(0, t); }
    }
    return limit;
  };
  const clearDist = (origin, dir, maxDist, bounds = null) => {
    const boundedMax = maxInteriorDist(origin, dir, maxDist, bounds);
    if (boundedMax <= 0) return 0;
    let minHit = boundedMax;
    const check = (o, d) => {
      const hit = raycast(o, d, minHit);
      if (hit && Number.isFinite(hit.distanceMeters) && hit.distanceMeters < minHit) minHit = hit.distanceMeters;
    };
    check(origin, dir);
    const sideLen = Math.hypot(dir[2], dir[0]) || 1;
    const sx = -dir[2] / sideLen, sz = dir[0] / sideLen;
    const ux = -dir[1] * sz, uy = sideLen, uz = dir[1] * sx;
    const offsets = [
      [sx * 0.22, 0, sz * 0.22], [-sx * 0.22, 0, -sz * 0.22],
      [ux * 0.16, uy * 0.16, uz * 0.16], [-ux * 0.16, -uy * 0.16, -uz * 0.16],
    ];
    for (const [ox, oy, oz] of offsets) {
      const dx = dir[0] * boundedMax + ox, dy = dir[1] * boundedMax + oy, dz = dir[2] * boundedMax + oz;
      const len = Math.hypot(dx, dy, dz) || 1;
      check(origin, [dx / len, dy / len, dz / len]);
    }
    return minHit < boundedMax ? Math.max(0, minHit - wallMargin) : boundedMax;
  };
  const adjustCeiling = (pos, minY) => {
    const upHit = raycast(pos, [0, 1, 0], ceilingMargin);
    if (upHit && upHit.distanceMeters < ceilingMargin) {
      return [pos[0], Math.max(minY, pos[1] - (ceilingMargin - upHit.distanceMeters)), pos[2]];
    }
    return pos;
  };
  const clearSight = (from, to) => {
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.05) return true;
    return raycast(from, [dx / dist, dy / dist, dz / dist], dist - 0.12) === null;
  };

  const pvX = defaultPos[0] - pivot[0], pvY = defaultPos[1] - pivot[1], pvZ = defaultPos[2] - pivot[2];
  const primaryLen = Math.hypot(pvX, pvY, pvZ);
  const primaryDir = norm(pvX, pvY, pvZ);
  const primaryClear = clearDist(pivot, primaryDir, primaryLen, upperFloorInterior);

  if (!indoors && primaryClear >= primaryLen - 0.01) {
    return { pos: defaultPos, yaw: lookingYaw, pitch: basePitch + pointerPitch };
  }
  if (primaryClear >= 0.78) {
    return {
      pos: adjustCeiling([
        pivot[0] + primaryDir[0] * primaryClear,
        pivot[1] + primaryDir[1] * primaryClear,
        pivot[2] + primaryDir[2] * primaryClear,
      ], player.y + 0.45),
      yaw: lookingYaw,
      pitch: basePitch + pointerPitch,
    };
  }

  const lateralAngles = [0.55, -0.55, 1.00, -1.00, 1.45, -1.45, 1.85, -1.85, 2.25, -2.25];
  const playerEye = [player.x, player.y + 0.25, player.z];
  let bestScore = -Infinity;
  let bestPos = null;
  for (const offsetAngle of lateralAngles) {
    const ca = Math.cos(offsetAngle), sa = Math.sin(offsetAngle);
    const dir = norm(backX * ca + rightX * sa, 0.26, backZ * ca + rightZ * sa);
    const clear = clearDist(pivot, dir, 1.48, interiorBounds);
    if (clear < 0.65) continue;
    let candidate = adjustCeiling([
      pivot[0] + dir[0] * clear,
      pivot[1] + dir[1] * clear,
      pivot[2] + dir[2] * clear,
    ], player.y + 0.48);
    const wallBackHit = raycast(candidate, [backX, 0, backZ], 0.28);
    if (wallBackHit && wallBackHit.distanceMeters < 0.28) {
      const nudge = 0.28 - wallBackHit.distanceMeters;
      const nudged = [candidate[0] - backX * nudge, candidate[1], candidate[2] - backZ * nudge];
      if (clearSight(pivot, nudged)) candidate = nudged;
    }
    if (!clearSight(candidate, playerEye)) continue;
    const score = Math.min(clear, 1.48) * 2.2 + ca * 0.45;
    if (score > bestScore) {
      bestScore = score;
      bestPos = candidate;
    }
  }

  if (bestPos) {
    const toX = (player.x - backX * 0.45) - bestPos[0];
    const toY = (player.y + 0.08) - bestPos[1];
    const toZ = (player.z - backZ * 0.45) - bestPos[2];
    const horiz = Math.hypot(toX, toZ) || 1;
    const yaw = Math.atan2(-toX, -toZ);
    const pitch = Math.max(-0.82, Math.min(0.45, Math.atan2(toY, horiz) + pointerPitch * 0.65));
    return { pos: bestPos, yaw, pitch };
  }

  const fallbackDist = Math.max(0.28, primaryClear);
  return {
    pos: adjustCeiling([
      pivot[0] + primaryDir[0] * fallbackDist,
      pivot[1] + primaryDir[1] * fallbackDist,
      pivot[2] + primaryDir[2] * fallbackDist,
    ], player.y + 0.45),
    yaw: lookingYaw,
    pitch: basePitch + pointerPitch,
  };
}
