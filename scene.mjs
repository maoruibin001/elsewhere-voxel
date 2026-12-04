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
import { createAutonomousMotionHost } from './runtime/autonomous-motion-host.js';
import { birdCorridorBounds } from './src/contracts/autonomous-motion.js';
import { computePlayerLocomotionStep } from './runtime/player-locomotion.js';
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
const doorCenter = [0.125, 0, 2.66];
function cameraRotation(angle, yaw) {
  const half = angle / 2, cos = Math.cos(yaw / 2), sin = Math.sin(yaw / 2);
  return [Math.sin(half) * cos, Math.cos(half) * sin, -Math.sin(half) * sin, Math.cos(half) * cos];
}

function wrapAngleDiff(target, current) {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

async function loadDoorwayGeometry() {
  const response = await fetch('/doorway.meshbin');
  if (!response.ok) throw new Error('固定 Modeling 门框资产未找到');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
  if (digest !== '61294e53caaaa35a29c11099db4e3d83be7b9a567b29af12c64045fde2d33774')
    throw new Error('Modeling 门框版本不匹配');
  return unpackMeshBin(bytes, 'mesh/doorway').unwrap();
}

function loadRapierModule() {
  return loadRapier3D().then(rapier => {
    if ('code' in rapier) throw rapier;
    return rapier;
  });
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
  // The fixed mesh, GPU host, and physics module do not use the ECS world.
  // Settle all three so a renderer created alongside a failed load can be released.
  const [doorwayLoad, rendererLoad, rapierLoad] = await Promise.allSettled([
    reused?.doorway ?? loadDoorwayGeometry(),
    rendererPromise,
    reused?.rapier ?? loadRapierModule(),
  ]);
  const failure = [doorwayLoad, rendererLoad, rapierLoad].find(load => load.status === 'rejected');
  if (failure) {
    if (rendererLoad.status === 'fulfilled') {
      try { rendererLoad.value.dispose(); }
      catch (error) { console.error('清理未打开草原的渲染器失败', error); }
    }
    throw failure.reason;
  }
  const doorwayGeometry = doorwayLoad.value;
  const renderer = rendererLoad.value;
  const rapier = rapierLoad.value;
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
  const material = (baseColor, roughness = 0.85, metallic = 0) => assets.create(
    Materials.standard({ baseColor, metallic, roughness }),
  ).unwrap();
  const dirt = material([0.21, 0.27, 0.13, 1]);
  const grass = material([0.22, 0.40, 0.20, 1], 0.90);
  const trail = material([0.45, 0.36, 0.21, 1], 0.88);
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

  let voxelMaterialCache;
  function resolveVoxelMaterial(id) {
    const specs = {
      stone: [[0.56, 0.54, 0.49, 1], 0.88, 0.0],
      limestone: [[0.75, 0.71, 0.61, 1], 0.82, 0.0],
      brick: [[0.66, 0.28, 0.21, 1], 0.84, 0.0],
      wood: [[0.54, 0.36, 0.20, 1], 0.76, 0.0],
      metal: [[0.48, 0.52, 0.56, 1], 0.34, 0.65],
      steel: [[0.55, 0.58, 0.62, 1], 0.28, 0.72],
      bronze: [[0.68, 0.47, 0.22, 1], 0.36, 0.68],
      brass: [[0.78, 0.60, 0.20, 1], 0.32, 0.72],
      plaster: [[0.86, 0.83, 0.77, 1], 0.90, 0.0],
      sandstone: [[0.76, 0.64, 0.44, 1], 0.86, 0.0],
      terracotta: [[0.72, 0.39, 0.24, 1], 0.78, 0.0],
      slate: [[0.26, 0.29, 0.33, 1], 0.76, 0.05],
      clay: [[0.62, 0.44, 0.34, 1], 0.88, 0.0],
      glass: [[0.62, 0.78, 0.86, 0.85], 0.14, 0.05],
      grass: [[0.29, 0.49, 0.26, 1], 0.92, 0.0],
      water: [[0.10, 0.38, 0.56, 0.92], 0.18, 0.0],
      soil: [[0.38, 0.30, 0.22, 1], 0.94, 0.0],
      concrete: [[0.52, 0.53, 0.54, 1], 0.86, 0.0],
      armor: [[0.34, 0.39, 0.44, 1], 0.40, 0.55],
      emissive: [[0.96, 0.72, 0.24, 1], 0.25, 0.0],
      fabric: [[0.68, 0.26, 0.29, 1], 0.92, 0.0],
      'blue-stone': [[0.10, 0.28, 0.76, 1], 0.74, 0.0],
      'blue-glass': [[0.06, 0.30, 0.84, 0.85], 0.14, 0.05],
    };
    const entry = specs[id];
    if (!entry) throw new Error('未知的结构材质：' + id);
    voxelMaterialCache ??= new Map();
    if (!voxelMaterialCache.has(id)) voxelMaterialCache.set(id, material(entry[0], entry[1], entry[2]));
    return voxelMaterialCache.get(id);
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
  const treeTrunkEntities = new Set();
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
      const trunkEntity = spawnVisual(woodShape, [trunk], [x, 0.79, z], [
        fixedBody,
        { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [0.18, 0.8, 0.18] } },
      ], tree, `${tree}/trunk`, 'vegetation/trunk');
      treeTrunkEntities.add(trunkEntity);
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
  const followCameraSweep = {
    origin: [0, 0, 0], motion: [0, 0, 0],
    // Cover the near plane while keeping the starting sphere inside the player's capsule.
    shape: { kind: 'sphere', radius: 0.13 },
    maxHits: 1, excludeEntities: [player], includeSensors: false,
  };
  const followCameraContactMargin = 0.025;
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
  const physicalStructureHandles = new Map();
  let dynamicPropsDirty = false;
  let dynamicPropsDirtyTicks = 0;
  let hadAwakePushable = false;
  let committedStructures = [];
  const structurePassThroughState = new Map();
  const structureEntities = new Map();
  const step = () => world.update(1 / 60).unwrap();
  let revision = 0;
  let lastPublication = [];
  let verticalSpeed = 0;
  let lookingYaw = 0;
  let pointerPitch = 0;
  let characterYaw = 0;
  let walkPhase = 0;
  let locomotionState = 'idle';
  let wasGroundedLastStep = true;
  let landingTicksRemaining = 0;
  let lastHorizontalSpeedMps = 0;
  let lastMoveBlocked = false;
  let lastBlockedEntityId = null;
  let lastSupportEntityId = 'terrain/soil';
  let playerCamera;
  let aircraftViewId;
  let currentFov = followFov;
  const overviewPose = { x: 0, y: 0, z: 0, yawRadians: 0, pitchRadians: 0, horizontalFovRadians: 0 };
  let pending = false;
  let liveChanges = [];
  let houses = [];
  let hasPresented = false;

  function updateHumanoidPose(dx, dz, grounded, vSpeed) {
    const moveMag = Math.hypot(dx, dz);
    lastHorizontalSpeedMps = moveMag * 60;
    if (!wasGroundedLastStep && grounded) {
      landingTicksRemaining = 8;
    } else if (landingTicksRemaining > 0) {
      landingTicksRemaining--;
    }
    wasGroundedLastStep = grounded;
    if (!grounded) {
      locomotionState = vSpeed > 0.6 ? 'jump-takeoff' : 'airborne';
    } else if (landingTicksRemaining > 0) {
      locomotionState = 'landing';
    } else if (moveMag > 1e-4) {
      locomotionState = 'walk';
    } else {
      locomotionState = 'idle';
    }
    if (moveMag > 1e-4) {
      const targetYaw = Math.atan2(-dx, -dz);
      characterYaw += wrapAngleDiff(targetYaw, characterYaw) * 0.28;
      walkPhase = (walkPhase + moveMag * 5.2) % (Math.PI * 2);
    } else {
      characterYaw += wrapAngleDiff(lookingYaw, characterYaw) * 0.16;
      walkPhase *= 0.78;
    }
    const landingDip = landingTicksRemaining > 0 ? -0.032 * (landingTicksRemaining / 8) : 0;
    const swing = !grounded ? 0.42 : (moveMag > 1e-4 ? Math.sin(walkPhase) * 0.62 : 0);
    const armLift = !grounded ? (vSpeed > 0.6 ? -0.78 : -0.38) : (landingTicksRemaining > 0 ? -0.22 : -swing * 0.85);
    const rightArmAngle = !grounded ? (vSpeed > 0.6 ? -0.78 : -0.38) : (landingTicksRemaining > 0 ? -0.22 : swing * 0.85);
    const leftLegAngle = !grounded ? 0.36 : (landingTicksRemaining > 0 ? 0.16 : swing);
    const rightLegAngle = !grounded ? -0.28 : (landingTicksRemaining > 0 ? -0.16 : -swing);
    const bounce = (grounded && moveMag > 1e-4 ? Math.abs(Math.sin(walkPhase)) * 0.022 : 0) + landingDip;
    const headYawDelta = Math.max(-0.45, Math.min(0.45, wrapAngleDiff(lookingYaw, characterYaw) * 0.55));

    world.set(playerRig, Transform, {
      pos: [0, playerFootOffset + bounce, 0],
      quat: yawQuat(characterYaw),
    }).unwrap();
    world.set(playerHeadPivot, Transform, {
      pos: [0, 0.865, 0],
      quat: cameraRotation(pointerPitch * 0.45, headYawDelta),
    }).unwrap();
    world.set(leftArmPivot, Transform, { pos: [-0.205, 0.685, 0], quat: pitch(armLift) }).unwrap();
    world.set(rightArmPivot, Transform, { pos: [0.205, 0.685, 0], quat: pitch(rightArmAngle) }).unwrap();
    world.set(leftLegPivot, Transform, { pos: [-0.082, 0.35, 0], quat: pitch(leftLegAngle) }).unwrap();
    world.set(rightLegPivot, Transform, { pos: [0.082, 0.35, 0], quat: pitch(rightLegAngle) }).unwrap();
  }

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
      const position = [], normal = [], uv = [], indices = [];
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
        const offset = position.length / 3;
        const geom = createBoxGeometry(dims[0], dims[1], dims[2]).unwrap();
        for (const [idx, val] of geom.attributes.position.entries()) {
          position.push(val + localCenter[idx % 3]);
        }
        normal.push(...geom.attributes.normal);
        uv.push(...geom.attributes.uv);
        for (const index of geom.indices) indices.push(index + offset);
      }
      return {
        materialSlot,
        indices,
        attributes: {
          position: Float32Array.from(position),
          normal: Float32Array.from(normal),
          uv: Float32Array.from(uv),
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
    if (rec.propellerEntity !== undefined) world.despawn(rec.propellerEntity).unwrap();
    if (rec.propellerMeshHandle !== undefined) assets.release(rec.propellerMeshHandle).unwrap();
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
      const queryHalfExtents = isGround
        ? [halfExtents[0], Math.max(0.05, halfExtents[1] - 0.02), halfExtents[2]]
        : [...halfExtents];
      const swept = physics.sweepShape({
        origin: queryOrigin, motion: [...motion], maxHits: isGround ? 8 : 1, excludeEntities: [excludeBody],
        includeSensors: false, shape: { kind: 'cuboid', halfExtents: queryHalfExtents },
      });
      if (!swept.ok || swept.value.truncated) return { ok: swept.ok, blocked: true };
      const blocking = isGround
        ? swept.value.hits.some(hit => !(hit.entity === terrain && hit.fraction === 0 && hit.normal[1] > 0.85))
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
    if (spawn) {
      lookingYaw = spawn.yawQuarter * Math.PI / 2;
      characterYaw = lookingYaw;
    }
    if (result.relocated || spawn) {
      physics.synchronizeCharacter(player, { position: vec3.create(...result.centerMeters), grounded: true });
    }
    updateHumanoidPose(0, 0, true, 0);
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

  function followCameraPosition(x, y, z, distance, height) {
    const dx = Math.sin(lookingYaw) * distance;
    const dz = Math.cos(lookingYaw) * distance;
    const pivotY = y + playerCapsule.halfSegmentMeters;
    const dy = height - playerCapsule.halfSegmentMeters;
    const { origin, motion } = followCameraSweep;
    origin[0] = x;
    origin[1] = pivotY;
    origin[2] = z;
    motion[0] = dx;
    motion[1] = dy;
    motion[2] = dz;
    const result = physics.sweepShape(followCameraSweep);
    if (!result.ok) return [x, pivotY, z];
    const hit = result.value.hits[0];
    if (!hit) return result.value.truncated ? [x, pivotY, z] : [x + dx, y + height, z + dz];
    const fraction = Math.max(0, hit.fraction - followCameraContactMargin / Math.hypot(dx, dy, dz));
    return [x + dx * fraction, pivotY + dy * fraction, z + dz * fraction];
  }

  function updateCamera() {
    const tracked = physicalStructureHandles.get(aircraftViewId);
    if (tracked) {
      roomLighting.hide();
      const target = world.get(tracked.body, Transform).unwrap().pos;
      const { x, y, z } = position();
      const dy = target[1] - (y + 1.8);
      const dx = target[0] - x;
      const dz = target[2] - z;
      const yaw = Math.hypot(dx, dz) > 0.05 ? Math.atan2(-dx, -dz) : lookingYaw;
      const distance = 4;
      const cameraPos = [x + Math.sin(yaw) * distance, y + 1.8, z + Math.cos(yaw) * distance];
      const pitch = Math.atan2(dy, Math.hypot(target[0] - cameraPos[0], target[2] - cameraPos[2]));
      setCameraFov(followFov);
      world.set(camera, Transform, { pos: cameraPos, quat: cameraRotation(pitch, yaw) }).unwrap();
      return;
    }
    if (playerCamera?.readOverview(overviewPose)) {
      roomLighting.hide();
      const { x, y, z, pitchRadians, yawRadians, horizontalFovRadians } = overviewPose;
      setCameraFov(2 * Math.atan(Math.tan(horizontalFovRadians / 2) / cameraSettings.aspect));
      world.set(camera, Transform, { pos: [x, y, z], quat: cameraRotation(pitchRadians, yawRadians) }).unwrap();
      return;
    }
    setCameraFov(followFov);
    const { x, y, z } = position();
    const interior = houses.find(house => withinHouse({ x, z }, house));
    const indoors = Boolean(interior);
    const feetY = y - playerCapsule.radiusMeters - playerCapsule.halfSegmentMeters;
    const floorHeight = cell * floorCells;
    if (interior && feetY >= -0.04 && feetY < floorHeight * interior.floors) {
      const floor = Math.min(interior.floors - 1, Math.floor(Math.max(0, feetY + 0.025) / floorHeight));
      const sunIntensity = environmentSession?.read().visible?.sunIntensity ?? baselineEnvironment?.sunIntensity ?? defaultSunIntensity;
      roomLighting.show(interior.x, floor * floorHeight + 1.24, interior.z, sunIntensity);
    } else {
      roomLighting.hide();
    }
    const distance = indoors ? 0.82 : 3.25;
    const height = indoors ? 0.92 : 1.46;
    const angle = indoors ? -0.25 : -0.27;
    world.set(camera, Transform, {
      pos: followCameraPosition(x, y, z, distance, height),
      quat: cameraRotation(angle + pointerPitch, lookingYaw),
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
    const arch = spawnVisual(doorway, [doorTint(house.doorColor), beam], doorCenter, [
      { component: ChildOf, data: { parent: body } },
    ], label, `${label}/entrance`, 'structure/entrance', surfaceLabels ? [
      { drawItemIndex: 0, part: `${label}/entrance/walls`, semantic: 'structure/entrance/walls' },
      { drawItemIndex: 1, part: `${label}/entrance/lintel`, semantic: 'structure/entrance/lintel' },
    ] : undefined);
    handles.set(house.id, { body, shell, arch });
    return handles.get(house.id);
  }

  async function apply(before, after, onNativeReady) {
    let finalizeStructures;
    if (before.levelBase || after.levelBase || before.structureState || after.structureState) {
      if (!structures) throw new Error('此入口无法打开带结构的存档。请使用正式游戏构建。');
      finalizeStructures = await structures.stage(before, after);
    }
    applyPhysicalStructures(after);
    if (autonomousMotionHost?.syncStructures(after.structureState?.structures ?? [])) step();
    await applyHouses(before, after);
    committedStructures = (after.structureState?.structures ?? []).slice();
    const validIds = new Set(committedStructures.map(s => s.id));
    for (const id of [...structurePassThroughState.keys()]) {
      if (!validIds.has(id)) structurePassThroughState.delete(id);
    }
    if (onNativeReady) await onNativeReady();
    finalizeStructures?.();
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

  function resolveEntityLabel(entity) {
    if (entity === terrain) return 'terrain/soil';
    if (treeTrunkEntities.has(entity)) return 'vegetation/trunk';
    for (const [id, { body }] of handles) if (entity === body) return id;
    for (const [id, rec] of physicalStructureHandles) if (entity === rec.body) return id;
    for (const entry of committedStructures) {
      if (entry.mobility === 'pushable' || entry.mobility === 'flying') continue;
      // Match static structure containing hit point via structureEntities or bounds
      return entry.id;
    }
    return 'solid';
  }

  function updatePhysicsInteractionTelemetry(beforePos, dx, dz) {
    const afterPos = position();
    const desiredHoriz = Math.hypot(dx, dz);
    const actualHoriz = Math.hypot(afterPos.x - beforePos.x, afterPos.z - beforePos.z);
    lastMoveBlocked = false;
    lastBlockedEntityId = null;

    if (desiredHoriz > 0.008 && actualHoriz < desiredHoriz * 0.42) {
      lastMoveBlocked = true;
      const dirX = dx / desiredHoriz;
      const dirZ = dz / desiredHoriz;
      const hit = physics.raycast(
        vec3.create(afterPos.x, afterPos.y, afterPos.z),
        vec3.create(dirX, 0, dirZ),
        playerCapsule.radiusMeters + 0.35,
        undefined,
        { excludeEntities: [player], includeSensors: false },
      );
      if (hit) {
        if (hit.entity === terrain) lastBlockedEntityId = 'terrain/soil';
        else if (treeTrunkEntities.has(hit.entity)) lastBlockedEntityId = 'vegetation/trunk';
        else {
          for (const [id, { body }] of handles) if (hit.entity === body) { lastBlockedEntityId = id; break; }
          if (!lastBlockedEntityId) {
            for (const [id, rec] of physicalStructureHandles) if (hit.entity === rec.body) { lastBlockedEntityId = id; break; }
          }
          if (!lastBlockedEntityId) {
            for (const st of committedStructures) {
              if (st.mobility === 'pushable' || st.mobility === 'flying') continue;
              const b = boundsForStructureOps(st.ops);
              if (hit.point[0] >= b.min[0] - 0.12 && hit.point[0] <= b.max[0] + 0.12 &&
                  hit.point[1] >= b.min[1] - 0.12 && hit.point[1] <= b.max[1] + 0.12 &&
                  hit.point[2] >= b.min[2] - 0.12 && hit.point[2] <= b.max[2] + 0.12) {
                lastBlockedEntityId = st.id;
                break;
              }
            }
          }
          lastBlockedEntityId ??= resolveEntityLabel(hit.entity);
        }
      }
    }

    const downHit = physics.raycast(
      vec3.create(afterPos.x, afterPos.y, afterPos.z),
      vec3.create(0, -1, 0),
      playerCapsule.radiusMeters + playerCapsule.halfSegmentMeters + 0.18,
      undefined,
      { excludeEntities: [player], includeSensors: false },
    );
    if (downHit) {
      if (downHit.entity === terrain) lastSupportEntityId = 'terrain/soil';
      else {
        let matched = null;
        for (const [id, { body }] of handles) if (downHit.entity === body) { matched = id; break; }
        if (!matched) {
          for (const [id, rec] of physicalStructureHandles) if (downHit.entity === rec.body) { matched = id; break; }
        }
        if (!matched) {
          for (const st of committedStructures) {
            if (st.mobility === 'pushable' || st.mobility === 'flying') continue;
            const b = boundsForStructureOps(st.ops);
            if (downHit.point[0] >= b.min[0] - 0.12 && downHit.point[0] <= b.max[0] + 0.12 &&
                downHit.point[1] >= b.min[1] - 0.12 && downHit.point[1] <= b.max[1] + 0.12 &&
                downHit.point[2] >= b.min[2] - 0.12 && downHit.point[2] <= b.max[2] + 0.12) {
              matched = st.id;
              break;
            }
          }
        }
        lastSupportEntityId = matched ?? 'solid';
      }
    } else {
      lastSupportEntityId = null;
    }

    // Track archway / pass-through openings on static structures
    const footY = afterPos.y - (playerCapsule.radiusMeters + playerCapsule.halfSegmentMeters);
    for (const st of committedStructures) {
      if (st.mobility === 'pushable' || st.mobility === 'flying') continue;
      const b = boundsForStructureOps(st.ops);
      const insideXZ = afterPos.x > b.min[0] + 0.08 && afterPos.x < b.max[0] - 0.08 &&
        afterPos.z > b.min[2] + 0.08 && afterPos.z < b.max[2] - 0.08;
      const underRoof = footY >= b.min[1] - 0.15 && afterPos.y < b.max[1] - 0.05;
      let tracker = structurePassThroughState.get(st.id);
      if (!tracker) {
        tracker = { enteredOpening: false, exitedOtherSide: false, entrySideSign: 0 };
        structurePassThroughState.set(st.id, tracker);
      }
      const centerX = (b.min[0] + b.max[0]) * 0.5;
      const centerZ = (b.min[2] + b.max[2]) * 0.5;
      const spanX = b.max[0] - b.min[0];
      const spanZ = b.max[2] - b.min[2];
      // Pass-through axis is the shorter horizontal thickness axis of a gate/archway
      const relAlongAxis = spanZ <= spanX ? (afterPos.z - centerZ) : (afterPos.x - centerX);
      if (insideXZ && underRoof) {
        if (!tracker.enteredOpening) {
          tracker.enteredOpening = true;
          const prevRel = spanZ <= spanX ? (beforePos.z - centerZ) : (beforePos.x - centerX);
          tracker.entrySideSign = Math.sign(prevRel || relAlongAxis) || 1;
        }
      } else if (tracker.enteredOpening && !tracker.exitedOtherSide) {
        if (Math.sign(relAlongAxis) !== 0 && Math.sign(relAlongAxis) === -tracker.entrySideSign) {
          tracker.exitedOtherSide = true;
        }
      }
    }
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
    const grounded = world.get(player, CharacterController).unwrap().grounded;
    const jump = keys.has('Space');
    const hasAircraft = advanceAircraft();
    if (!forward && !lateral && !verticalSpeed && !jump && grounded && locomotionState === 'idle') {
      step();
      const stillMoving = trackDynamicPropsAfterStep();
      if (hasAircraft || stillMoving || autonomousMotionHost?.hasActiveActors()) return true;
      for (const rec of physicalStructureHandles.values()) {
        const motion = physics.getBodyMotion?.(rec.body);
        if (motion?.ok && Math.hypot(...motion.value.linearVelocity) > 0.008) return true;
      }
      return false;
    }

    const beforePos = position();
    const slowing = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const locomotion = computePlayerLocomotionStep({
      forward,
      lateral,
      lookingYaw,
      slowing,
      horizontalSpeedScale,
      grounded,
      jump,
      verticalSpeed,
    });
    verticalSpeed = locomotion.nextVerticalSpeed;
    const { dx, dz } = locomotion;

    physics.moveAndSlide(player, vec3.create(dx, verticalSpeed / 60, dz), { applyImpulsesToDynamicBodies: true });

    // Responsive physical push coupling when player capsule presses horizontally against a pushable dynamic prop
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
    const nowGrounded = world.get(player, CharacterController).unwrap().grounded;
    if (nowGrounded) verticalSpeed = 0;
    updateHumanoidPose(dx, dz, nowGrounded, verticalSpeed);
    updatePhysicsInteractionTelemetry(beforePos, dx, dz);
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
    if (!entityId) {
      for (const [id, rec] of physicalStructureHandles) if (native.entity === rec.body) { entityId = id; break; }
    }
    if (!entityId) {
      for (const st of committedStructures) {
        if (st.mobility === 'pushable' || st.mobility === 'flying') continue;
        const b = boundsForStructureOps(st.ops);
        if (native.point[0] >= b.min[0] - 0.12 && native.point[0] <= b.max[0] + 0.12 &&
            native.point[1] >= b.min[1] - 0.12 && native.point[1] <= b.max[1] + 0.12 &&
            native.point[2] >= b.min[2] - 0.12 && native.point[2] <= b.max[2] + 0.12) {
          entityId = st.id;
          break;
        }
      }
    }
    return { ok: true, hit: { pointMeters: [...native.point], distanceMeters: native.timeOfImpact,
      ref: entityId ? { worldId, entityId } : null } };
  }

  function nativeSolidRef(entity, worldId) {
    if (entity === terrain) return { worldId, entityId: 'terrain/soil' };
    for (const [entityId, house] of handles) {
      if (entity === house.body) return { worldId, entityId };
    }
    for (const [entityId, rec] of physicalStructureHandles) {
      if (entity === rec.body) return { worldId, entityId };
    }
    return null;
  }

  function overlapTeleportCapsule(center, worldId, out) {
    const result = physics.sweepShape({
      origin: center, motion: [0, 0, 0], maxHits: 16, excludeEntities: [player], includeSensors: false,
      shape: { kind: 'capsule', radius: playerCapsule.radiusMeters, halfHeight: playerCapsule.halfSegmentMeters },
    });
    if (!result.ok) {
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

  function collectPlacementContext() {
    const pPos = position();
    const obstaclesMeters = [];
    for (const house of houses) {
      obstaclesMeters.push(boundsForRegions(regionsForHouse(house.floors), house));
    }
    if (!levelBase) {
      for (const [tx, tz] of prairieTrees) {
        obstaclesMeters.push({ min: [tx - 0.55, 0, tz - 0.55], max: [tx + 0.55, 2.8, tz + 0.55] });
      }
    }
    for (const st of committedStructures) {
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
    return {
      yawQuarter,
      lookForwardXZ: [-Math.sin(lookingYaw), -Math.cos(lookingYaw)],
      playerOriginMeters: [pPos.x, pPos.y, pPos.z],
      obstaclesMeters,
      worldBoundsMeters: { min: [-61, -4, -61], max: [61, 48, 61] },
      sampleGroundHeight: readTerrainOnlyHeight,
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
    for (const st of committedStructures) {
      if (st.mobility === 'pushable' || st.mobility === 'flying') {
        const rec = physicalStructureHandles.get(st.id);
        if (rec) {
          const pos = world.get(rec.body, Transform).unwrap().pos;
          const [hx, hy, hz] = rec.halfExtents;
          const bounds = { min: [pos[0] - hx, pos[1] - hy, pos[2] - hz], max: [pos[0] + hx, pos[1] + hy, pos[2] + hz] };
          observations.push({
            ref: { entityId: st.id },
            name: st.name ?? st.id,
            role: st.mobility === 'flying' ? '飞行器' : '可推动道具',
            aliases: st.name ? [st.name, '道具'] : ['道具'],
            areas: [area],
            bounds,
            origin: [...pos],
          });
          continue;
        }
      }
      const bounds = boundsForStructureOps(st.ops);
      observations.push({
        ref: { entityId: st.id },
        ...(st.name ? { name: st.name } : {}),
        role: st.name ?? '结构',
        aliases: st.name ? [st.name, '结构'] : ['结构'],
        areas: [area],
        bounds,
        origin: bounds.min.map((value, axis) => (value + bounds.max[axis]) * 0.5),
      });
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
    if (!actors.length && !gameplayMeshes.size) return;
    const activeIds = new Set();
    unitBoxMesh ??= assets.create(createBoxGeometry(1, 1, 1).unwrap()).unwrap();
    for (const item of actors) {
      activeIds.add(item.id);
      const halfYaw = (item.yaw ?? 0) * 0.5;
      const transform = {
        pos: [...item.pos],
        quat: [0, Math.sin(halfYaw), 0, Math.cos(halfYaw)],
        scale: [...item.size],
      };
      let record = gameplayMeshes.get(item.id);
      if (!record) {
        const mat = gameplayColorMaterial(item.colorKey);
        const entity = world.spawn(
          { component: Transform, data: transform },
          { component: MeshFilter, data: { assetHandle: unitBoxMesh } },
          { component: MeshRenderer, data: { materials: [mat] } },
        ).unwrap();
        record = { entity, colorKey: item.colorKey };
        gameplayMeshes.set(item.id, record);
      } else {
        world.set(record.entity, Transform, transform).unwrap();
        if (record.colorKey !== item.colorKey) {
          world.set(record.entity, MeshRenderer, { materials: [gameplayColorMaterial(item.colorKey)] }).unwrap();
          record.colorKey = item.colorKey;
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
    syncGameplayActors,
    collectPlacementContext,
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
      updateHumanoidPose(0, 0, world.get(player, CharacterController).unwrap().grounded, verticalSpeed);
    },
    buildAnchor(distanceMeters = 5.0) {
      const { x, z } = position();
      return {
        x: Math.round((x - Math.sin(lookingYaw) * distanceMeters) / cell) * cell,
        z: Math.round((z - Math.cos(lookingYaw) * distanceMeters) / cell) * cell,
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
        const terrainY = readTerrainOnlyHeight(pos[0], pos[2]) ?? groundTop;
        const bottomY = pos[1] - rec.halfExtents[1];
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
          groundedOnTerrain: Math.abs(bottomY - terrainY) <= 0.08,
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
      const staticStructures = committedStructures.filter(st => st.mobility !== 'pushable' && st.mobility !== 'flying' && !(st.motionIntent && st.motionIntent.kind !== 'static')).map(st => {
        const b = boundsForStructureOps(st.ops);
        const pass = structurePassThroughState.get(st.id) ?? { enteredOpening: false, exitedOtherSide: false };
        return {
          id: st.id,
          name: st.name ?? st.id,
          bounds: b,
          boxCount: st.ops.length,
          enteredOpening: pass.enteredOpening,
          exitedOtherSide: pass.exitedOtherSide,
        };
      });
      return {
        tick: world.getResource(FixedTime).tick,
        renderError: renderError ?? null,
        pendingCandidates: liveChanges.length,
        structureSurfaces: structureEntities.size,
        viewMode: physicalStructureHandles.has(aircraftViewId) ? 'aircraft' : overview ? 'overview' : 'player',
        aircraftViewId: physicalStructureHandles.has(aircraftViewId) ? aircraftViewId : undefined,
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
          horizontalSpeedMps: Math.round(lastHorizontalSpeedMps * 1000) / 1000,
          characterYaw: Math.round(characterYaw * 1000) / 1000,
          walkPhase: Math.round(walkPhase * 1000) / 1000,
          grounded,
          verticalSpeed: Math.round(verticalSpeed * 1000) / 1000,
        },
        physicsInteraction: {
          lastMoveBlocked,
          lastBlockedEntityId,
          lastSupportEntityId,
          pushableProps,
          flyingAircraft,
          autonomousActors: autonomousMotionHost?.observe() ?? [],
          staticStructures,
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
          for (const id of [...physicalStructureHandles.keys()]) despawnPhysicalStructure(id);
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
