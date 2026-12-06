import { createRenderer, defaultAssetDecoderContributions } from '@forgeax/engine/runtime';
import { AssetRegistry } from '@forgeax/engine/assets-runtime';
import { createWorldContext, FixedTime, World } from '@forgeax/engine/ecs';
import { createBoxGeometry, createMeshBuilder, meshFromInterleaved, unpackMeshBin } from '@forgeax/engine/geometry';
import { vec3 } from '@forgeax/engine/math';
import {
  CharacterController, Collider, ColliderShapeValue, PhysicsWorldResource, RigidBody, RigidBodyTypeValue,
} from '@forgeax/engine/physics';
import { createRapier3DPhysicsWorld, loadRapier3D, registerPhysicsSystems } from '@forgeax/engine/physics-rapier3d';
import { Camera, DirectionalLight, Materials, MeshFilter, MeshRenderer } from '@forgeax/engine/render';
import { ChildOf, Transform, propagateTransforms, scenePlugin } from '@forgeax/engine/scene';
import { err, ok } from '@forgeax/engine/types';
import { drawReadyFrame } from './ready-render-frame.mjs';

const cell = 0.25;
const floorCells = 9;
const start = [0.125, 0.54, 6.5];
const playerCapsule = { radiusMeters: 0.23, halfSegmentMeters: 0.26 };
const followFov = Math.PI / 3.15;
const placeholder = [[-1, -100, -1, 0, -99, 0]];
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

const pitch = angle => [Math.sin(angle / 2), 0, 0, Math.cos(angle / 2)];
const doorCenter = [0.125, 0, 2.66];
function cameraRotation(angle, yaw) {
  const half = angle / 2, cos = Math.cos(yaw / 2), sin = Math.sin(yaw / 2);
  return [Math.sin(half) * cos, Math.cos(half) * sin, -Math.sin(half) * sin, Math.cos(half) * cos];
}

export async function createPrairieScene(canvas, createCaptureSource, fullCaptureHost, structureHost, previewService, levelBase,
  environmentService, surfaceRenderService) {
  const response = await fetch('/doorway.meshbin');
  if (!response.ok) throw new Error('固定 Modeling 门框资产未找到');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
  if (digest !== '61294e53caaaa35a29c11099db4e3d83be7b9a567b29af12c64045fde2d33774')
    throw new Error('Modeling 门框版本不匹配');
  const doorwayGeometry = unpackMeshBin(bytes, 'mesh/doorway').unwrap();
  const attachmentCapture = fullCaptureHost?.createAttachments({ width: canvas.width, height: canvas.height });
  const renderer = (await createRenderer(canvas, { renderBackend: 'webgpu', ...attachmentCapture?.rendererOptions }, {
    shaderManifestUrl: '/shaders/manifest.json',
  })).unwrap();
  const world = new World();
  const worldContext = await createWorldContext(world, [scenePlugin()]);
  const assets = new AssetRegistry();
  for (const { kind, decoder } of defaultAssetDecoderContributions) assets.installDecoder(kind, decoder);
  world.bindAssets(assets).unwrap();

  const rapier = await loadRapier3D();
  if ('code' in rapier) throw rapier;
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
  const groundTop = levelBase ? -0.75 : 0;
  const terrain = spawnVisual(box(128, 0.25, 128), [dirt], [0, groundTop - 0.125, 0], [
    fixedBody,
    { component: Collider, data: { shape: ColliderShapeValue.cuboid, halfExtents: [64, 0.125, 64] } },
  ], 'prairie/ground', 'prairie/ground/surface', 'terrain/soil');
  if (!levelBase) {
    const turf = box(44, 0.02, 58);
    spawnVisual(turf, [grass], [-23, 0.001, -17], [], 'prairie/west-lawn', 'prairie/west-lawn/surface', 'terrain/grass');
    spawnVisual(turf, [grass], [23, 0.001, -17], [], 'prairie/east-lawn', 'prairie/east-lawn/surface', 'terrain/grass');
    spawnVisual(box(1.65, 0.019, 35), [trail], [0.125, 0.002, 13.1], [], 'prairie/trail', 'prairie/trail/surface', 'terrain/path');
    const woodShape = box(0.35, 1.6, 0.35);
    const leavesShape = box(1.34, 1.12, 1.34);
    for (const [x, z, height] of [[-5.5, 1, 1.2], [6, -1, 0.8], [-8, -6, 1.4], [7, -9, 1.2], [11, -13, 1], [-12, -15, 1.35]]) {
      const tree = `prairie/tree/${x},${z}`;
      spawnVisual(woodShape, [trunk], [x, 0.79, z], [], tree, `${tree}/trunk`, 'vegetation/trunk');
      spawnVisual(leavesShape, [foliage], [x, 1.2 + height, z], [], tree, `${tree}/crown`, 'vegetation/leaves');
      spawnVisual(leavesShape, [foliage], [x + 0.28, 0.65 + height, z - 0.2], [], tree, `${tree}/branch`, 'vegetation/leaves');
    }
  }
  const player = spawnVisual(box(0.38, 0.88, 0.32), [clothes], start, [
    { component: RigidBody, data: { type: RigidBodyTypeValue.kinematic } },
    { component: Collider, data: { shape: ColliderShapeValue.capsule,
      radius: playerCapsule.radiusMeters, halfHeight: playerCapsule.halfSegmentMeters } },
    { component: CharacterController, data: {} },
  ], 'prairie/player', 'prairie/player/body', 'player/body');
  const cameraSettings = { fov: followFov, aspect: canvas.width / canvas.height,
    near: 0.065, far: 140, clearColor: [0.38, 0.57, 0.68, 1] };
  const camera = world.spawn(
    { component: Transform, data: { pos: [0.125, 2.55, 10.3], quat: pitch(-0.23) } },
    { component: Camera, data: cameraSettings },
  ).unwrap();
  const sun = world.spawn({ component: DirectionalLight, data: { direction: [-0.52, -0.84, -0.43], intensity: 3.3 } }).unwrap();
  world.spawn({ component: DirectionalLight, data: { direction: [0.6, -0.48, 0.68], intensity: 0.9 } }).unwrap();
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

  const doorway = shape({ kind: 'mesh', ...doorwayGeometry });
  const hidden = shape(surfaceMesh(placeholder));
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
  let currentFov = followFov;
  const overviewPose = { x: 0, y: 0, z: 0, yawRadians: 0, pitchRadians: 0, horizontalFovRadians: 0 };
  let pending = false;
  let liveChanges = [];
  let houses = [];
  let structureBounds = [];
  let hasPresented = false;
  let stone;
  const constructionPreview = previewService?.create({ world, assets });
  let constructionCapture;
  const structures = structureHost?.attach({
    world, renderer, assets, step,
    hasBody: entity => physics.hasBody(entity),
    resolveMaterial(id) {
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
    },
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
      const { x, y, z, pitchRadians, yawRadians, horizontalFovRadians } = overviewPose;
      setCameraFov(2 * Math.atan(Math.tan(horizontalFovRadians / 2) / cameraSettings.aspect));
      world.set(camera, Transform, { pos: [x, y, z], quat: cameraRotation(pitchRadians, yawRadians) }).unwrap();
      return;
    }
    setCameraFov(followFov);
    const point = position();
    const activeStructureBounds = structureBounds.find(bounds => withinStructureInterior(point, bounds)) ?? null;
    const indoors = houses.some(house => withinHouse(point, house)) || activeStructureBounds !== null;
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

  async function apply(before, after, onNativeReady) {
    let finalizeStructures;
    if (before.levelBase || after.levelBase || before.structureState || after.structureState) {
      if (!structures) throw new Error('此入口无法打开带结构的存档。请使用正式游戏构建。');
      finalizeStructures = await structures.stage(before, after);
    }
    await applyHouses(before, after);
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

  function move(keys, horizontalSpeedScale = 1) {
    if (pending || renderError) return;
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const lateral = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const magnitude = Math.max(1, Math.hypot(forward, lateral));
    if (!forward && !lateral && !verticalSpeed && !keys.has('Space')) return false;
    const grounded = world.get(player, CharacterController).unwrap().grounded;
    if (keys.has('Space') && grounded) verticalSpeed = 4.3;
    verticalSpeed = Math.max(verticalSpeed - 0.18, -12);
    if (grounded) verticalSpeed = Math.max(verticalSpeed, -0.4);
    const slowing = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const speed = (slowing ? 0.051 * 0.24 : 0.051) * horizontalSpeedScale / magnitude;
    const dx = (lateral * Math.cos(lookingYaw) - forward * Math.sin(lookingYaw)) * speed;
    const dz = (-forward * Math.cos(lookingYaw) - lateral * Math.sin(lookingYaw)) * speed;
    physics.moveAndSlide(player, vec3.create(dx, verticalSpeed / 60, dz));
    step();
    if (world.get(player, CharacterController).unwrap().grounded) verticalSpeed = 0;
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
    const origin = vec3.create(xMeters, 8193, zMeters);
    const hit = physics.raycast(origin, vec3.create(0, -1, 0), 16386, undefined, {
      excludeEntities: [player], includeSensors: false,
    });
    return hit && Number.isFinite(hit.point[1]) ? hit.point[1] : null;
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
      return { tick: world.getResource(FixedTime).tick, renderError: renderError ?? null,
        pendingCandidates: liveChanges.length, structureSurfaces: structureEntities.size,
        viewMode: overview ? 'overview' : 'player', overview };
    },
    close() {
      try {
        try { constructionCapture?.dispose(); }
        finally { constructionPreview?.dispose(); }
      }
      finally {
        try { structures?.close(); }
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
