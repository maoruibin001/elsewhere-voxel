import { FixedTime, type EntityHandle } from '@forgeax/engine/ecs';
import { createBoxGeometry } from '@forgeax/engine/geometry';
import { PhysicsWorldResource, RigidBody, RigidBodyTypeValue, type DerivedPhysicsCandidate,
  type DerivedPhysicsCandidateInput } from '@forgeax/engine/physics';
import { MeshFilter, MeshRenderer, Visibility, VisibilityStateValue, type DynamicGeometryCandidate,
  type DynamicGeometryPrepareInput } from '@forgeax/engine/render';
import { Transform } from '@forgeax/engine/scene';
import { err, ok, type AssetHandle } from '@forgeax/engine/types';
import { maxChunkSurfaceKeys, type ChunkSurfaceAdmission, type ChunkSurfaceAdmissionHost,
  type ChunkSurfaceAdmissionReceipt, type ChunkSurfaceAdmissionState, type ChunkSurfaceArtifact,
  type StagedChunkSurfaceAdmission } from '../../contracts/services/render.ts';
import type { ChunkKey, MaterialId, Vec3 } from '../../contracts/world.ts';
import { chunkCoordinates } from './chunk-grid.ts';

type MeshHandle = AssetHandle<'mesh'>;
type MaterialHandle = AssetHandle<'material'>;
type Recovery = Extract<ChunkSurfaceAdmissionState, { status: 'rejected' }>['recovery'];

interface Visual {
  readonly entity: EntityHandle;
  readonly mesh: MeshHandle;
  readonly materialIds: readonly MaterialId[];
  readonly materials: readonly MaterialHandle[];
  candidate?: DynamicGeometryCandidate;
}

interface LiveChunk {
  readonly body: EntityHandle;
  readonly originMeters: Vec3;
  readonly visual: Visual | undefined;
}

interface Change {
  readonly key: ChunkKey;
  readonly sourceKey: string;
  readonly before: LiveChunk | undefined;
  readonly body: EntityHandle;
  readonly originMeters: Vec3;
  readonly visual: Visual | undefined;
  readonly removed: boolean;
}

interface VisibilityChange {
  readonly entity: EntityHandle;
  readonly before: number;
  readonly after: number;
}

interface Batch {
  state: ChunkSurfaceAdmissionState;
  readonly changes: Change[];
  readonly visuals: Visual[];
  readonly meshes: MeshHandle[];
  readonly visibility: VisibilityChange[];
  physics: readonly DerivedPhysicsCandidate[];
  geometry: readonly DynamicGeometryCandidate[];
  geometryCommitted: boolean;
  fixedStep?: number;
}

const { hidden, visible } = VisibilityStateValue;

function cleanupAttempt(errors: unknown[], action: () => void): void {
  try { action(); } catch (error) { errors.push(error); }
}

export function createChunkSurfaceAdmission(host: ChunkSurfaceAdmissionHost): ChunkSurfaceAdmission {
  const { world, renderer, assets } = host;
  const physics = world.getResource(PhysicsWorldResource);
  const preparePhysics = physics.prepareDerivedShapeCandidates?.bind(physics);
  const admitPhysics = physics.admitDerivedShapeCandidates?.bind(physics);
  const cancelPhysics = physics.cancelDerivedShapeCandidate?.bind(physics);
  const physicsPublication = physics.getDerivedPublication?.bind(physics);
  const physicsFailure = physics.getDerivedFailure?.bind(physics);
  const physicsRecovery = physics.getDerivedRecoveryState?.bind(physics);
  if (!preparePhysics || !admitPhysics || !cancelPhysics || !physicsPublication || !physicsFailure || !physicsRecovery) {
    throw new Error('Chunk surfaces require the fixed SDK derived-physics transaction');
  }

  const live = new Map<ChunkKey, LiveChunk>();
  const ownedMeshes = new Set<MeshHandle>();
  const ownedEntities = new Set<EntityHandle>();
  const meshVisuals = new Map<MeshHandle, Visual>();
  let placeholder: MeshHandle | undefined;
  let active: Batch | undefined;
  let lastRevision = -1;
  let disposed = false;
  let rebuildRequired = false;

  function releaseMesh(mesh: MeshHandle) {
    if (!ownedMeshes.has(mesh)) return;
    assets.release(mesh).unwrap();
    ownedMeshes.delete(mesh);
    meshVisuals.delete(mesh);
  }

  function despawn(entity: EntityHandle) {
    if (!ownedEntities.has(entity)) return;
    world.despawn(entity).unwrap();
    ownedEntities.delete(entity);
  }

  function spawnBody(originMeters: Vec3) {
    const body = world.spawn({ component: Transform, data: { pos: originMeters } },
      { component: RigidBody, data: { type: RigidBodyTypeValue.static } }).unwrap();
    ownedEntities.add(body);
    return body;
  }

  function nextVisual(batch: Batch, artifact: ChunkSurfaceArtifact, previous: Visual | undefined): Visual | undefined {
    if (!artifact.mesh) return undefined;
    const materialIds = artifact.materialIds.slice();
    const materials = materialIds.map(id => host.resolveMaterial(id));
    const reuse = previous && previous.materialIds.length === materialIds.length &&
      materialIds.every((id, index) => previous.materialIds[index] === id && previous.materials[index] === materials[index]);
    const mesh = assets.create(artifact.mesh).unwrap();
    ownedMeshes.add(mesh);
    batch.meshes.push(mesh);
    if (!reuse && placeholder === undefined) {
      placeholder = assets.create(createBoxGeometry(.002, .002, .002).unwrap()).unwrap();
      ownedMeshes.add(placeholder);
    }
    const entity = reuse ? previous.entity : world.spawn(
      { component: Transform, data: { pos: artifact.originMeters } },
      { component: MeshFilter, data: { assetHandle: placeholder! } },
      { component: MeshRenderer, data: { materials } },
      { component: Visibility, data: { state: hidden } },
    ).unwrap();
    if (!reuse) ownedEntities.add(entity);
    const visual: Visual = { entity, mesh, materialIds, materials };
    meshVisuals.set(mesh, visual);
    return visual;
  }

  function cancelNative(batch: Batch) {
    const first = batch.physics[0];
    if (first && (first.state === 'ready' || first.state === 'queued')) cancelPhysics!(first).unwrap();
  }

  function discardPrepared(batch: Batch) {
    const errors: unknown[] = [];
    cleanupAttempt(errors, () => cancelNative(batch));
    for (const candidate of batch.geometry) {
      cleanupAttempt(errors, () => renderer.cancelDynamicGeometry(candidate).unwrap());
    }
    for (const { before, body, visual } of batch.changes) {
      if (visual && before?.visual?.entity !== visual.entity) cleanupAttempt(errors, () => despawn(visual.entity));
      if (!before) cleanupAttempt(errors, () => despawn(body));
    }
    for (const mesh of batch.meshes) cleanupAttempt(errors, () => releaseMesh(mesh));
    if (errors.length) throw new AggregateError(errors, 'Chunk surface preparation cleanup failed');
  }

  function reject(batch: Batch, error: Error, recovery: Recovery): void {
    if (recovery === 'old-state-retained') {
      try { discardPrepared(batch); }
      catch (cleanup) {
        error = new AggregateError([error, cleanup], 'Chunk surface rejection cleanup failed');
        recovery = 'rebuild-required';
      }
    }
    batch.state = { status: 'rejected', revision: batch.state.revision, error, recovery };
    rebuildRequired ||= recovery === 'rebuild-required';
    if (!rebuildRequired) active = undefined;
  }

  function writeVisibility(change: VisibilityChange, state: number) {
    return world.set(change.entity, Visibility, { state });
  }

  function restoreVisibility(batch: Batch, applied: number) {
    for (let index = applied - 1; index >= 0; index--) {
      const change = batch.visibility[index]!;
      writeVisibility(change, change.before).unwrap();
    }
  }

  function commitGeometry(batch: Batch) {
    const fixedStep = world.getResource(FixedTime).tick;
    for (const [index, change] of batch.visibility.entries()) {
      const actual = world.get(change.entity, Visibility).unwrap().state;
      const next = actual === change.before ? writeVisibility(change, change.after)
        : err(new Error('A chunk visual changed before paired admission'));
      if (!next.ok) {
        restoreVisibility(batch, index);
        return err(next.error);
      }
    }
    if (batch.geometry.length) {
      const accepted = renderer.acceptDynamicGeometryCandidates(batch.geometry, { world, fixedStep });
      if (!accepted.ok) {
        restoreVisibility(batch, batch.visibility.length);
        return err(accepted.error);
      }
      if (accepted.value.length !== batch.visuals.length) throw new Error('The renderer admitted an incomplete chunk roster');
      batch.visuals.forEach((visual, index) => { visual.candidate = accepted.value[index]!; });
    }
    batch.fixedStep = fixedStep;
    batch.geometryCommitted = true;
    return ok(undefined);
  }

  function inspect(batch: Batch): ChunkSurfaceAdmissionState {
    if (batch.state.status !== 'queued') return batch.state;
    const revision = batch.state.revision;
    for (const candidate of batch.physics) {
      const failure = physicsFailure!(candidate.input.entity);
      if (failure?.candidateId === candidate.candidateId) {
        reject(batch, failure.error, batch.geometryCommitted ? 'rebuild-required' : failure.recovery);
        return batch.state;
      }
    }
    if (physicsRecovery!() === 'rebuild-required') {
      reject(batch, new Error('Fixed SDK physics requires rebuilding the chunk scene'), 'rebuild-required');
      return batch.state;
    }
    const chunks: ChunkSurfaceAdmissionReceipt[] = [];
    for (const [index, candidate] of batch.physics.entries()) {
      const change = batch.changes[index]!;
      const publication = physicsPublication!(change.body);
      if (!publication || publication.candidateId !== candidate.candidateId) return batch.state;
      if (!batch.geometryCommitted || publication.revision !== revision || publication.fixedStep !== batch.fixedStep ||
          publication.entity !== change.body) {
        reject(batch, new Error('Chunk physics publication does not match its paired geometry'), 'rebuild-required');
        return batch.state;
      }
      chunks.push(Object.freeze({
        key: change.key, sourceKey: change.sourceKey, entity: change.body,
        ...(change.visual ? { visualEntity: change.visual.entity } : {}),
        fixedStep: publication.fixedStep, candidateId: publication.candidateId,
      }));
    }
    batch.state = { status: 'native-ready', revision, chunks: Object.freeze(chunks) };
    return batch.state;
  }

  function retireVisual(visual: Visual, reused: boolean) {
    const { candidate, entity, mesh } = visual;
    const published = candidate && renderer.dynamicGeometryReceipt(candidate) !== undefined;
    if (!reused && candidate && !published) renderer.cancelDynamicGeometry(candidate).unwrap();
    if (!reused) despawn(entity);
    if (candidate && published) renderer.retireDynamicGeometry(candidate).unwrap();
    releaseMesh(mesh);
  }

  function finalize(batch: Batch) {
    if (disposed || rebuildRequired || active !== batch || inspect(batch).status !== 'native-ready') {
      throw new Error('Only the active native-ready chunk admission may be finalized');
    }
    try {
      for (const change of batch.changes) {
        const previousVisual = change.before?.visual;
        if (previousVisual) retireVisual(previousVisual, change.visual?.entity === previousVisual.entity);
        if (change.removed) {
          despawn(change.body);
          live.delete(change.key);
        } else {
          live.set(change.key, { body: change.body, originMeters: change.originMeters, visual: change.visual });
        }
      }
      lastRevision = batch.state.revision;
      active = undefined;
    } catch (cause) {
      rebuildRequired = true;
      throw cause;
    }
  }

  function stagedHandle(batch: Batch): StagedChunkSurfaceAdmission {
    return {
      enqueue() {
        if (disposed || rebuildRequired || active !== batch || batch.state.status !== 'prepared') {
          throw new Error('Only an active prepared chunk admission may be enqueued');
        }
        batch.state = { status: 'queued', revision: batch.state.revision };
        try {
          if (batch.physics.length) {
            const queued = admitPhysics!(batch.physics, () => commitGeometry(batch));
            if (!queued.ok) reject(batch, queued.error,
              physicsRecovery!() === 'rebuild-required' ? 'rebuild-required' : 'old-state-retained');
          }
        } catch (cause) {
          const error = cause instanceof Error ? cause : new Error(String(cause));
          reject(batch, error, 'rebuild-required');
        }
      },
      inspect: () => Object.freeze(inspect(batch)),
      cancel() {
        if (disposed || rebuildRequired || active !== batch || batch.state.status !== 'prepared') {
          throw new Error('Only an active unqueued chunk admission may be cancelled');
        }
        try {
          discardPrepared(batch);
          batch.state = { status: 'cancelled', revision: batch.state.revision };
          active = undefined;
        } catch (cause) {
          const error = cause instanceof Error ? cause : new Error(String(cause));
          reject(batch, error, 'rebuild-required');
          throw cause;
        }
      },
      finalize: () => finalize(batch),
    };
  }

  function ensureActive(batch: Batch) {
    if (disposed || active !== batch || rebuildRequired) throw new Error('Chunk surface preparation is no longer active');
  }

  return {
    async stage(artifacts) {
      if (disposed || rebuildRequired || active) throw new Error('Chunk surface layer cannot stage another admission');
      const revision = artifacts[0]?.worldRevision;
      if (revision === undefined || !Number.isSafeInteger(revision) || revision <= lastRevision ||
          artifacts.length > maxChunkSurfaceKeys) throw new RangeError('Invalid chunk admission revision or batch size');
      const keys = new Set<ChunkKey>();
      for (const artifact of artifacts) {
        chunkCoordinates(artifact.key);
        const previous = live.get(artifact.key);
        if (keys.has(artifact.key) || artifact.worldRevision !== revision || artifact.originMeters.length !== 3 ||
            !artifact.originMeters.every(Number.isFinite) || artifact.voxelSize.length !== 3 ||
            !artifact.voxelSize.every(size => Number.isFinite(size) && size > 0) ||
            (previous && !previous.originMeters.every((value, index) => value === artifact.originMeters[index])) ||
            !(artifact.collisionRegions instanceof Int32Array) || artifact.collisionRegions.length % 6 !== 0 ||
            (artifact.mesh ? artifact.collisionRegions.length === 0 ||
              artifact.mesh.materialSlots.length !== artifact.materialIds.length ||
              artifact.materialIds.some((id, index) => {
                const slot = artifact.mesh?.materialSlots[index];
                return id !== (slot?.sourceKey ?? slot?.slotName);
              })
              : artifact.materialIds.length !== 0)) {
          throw new RangeError('Invalid chunk surface artifact: ' + artifact.key);
        }
        keys.add(artifact.key);
      }

      const batch: Batch = { state: { status: 'prepared', revision }, changes: [], visuals: [], meshes: [], visibility: [],
        physics: [], geometry: [], geometryCommitted: false };
      active = batch;
      const physicsInputs: DerivedPhysicsCandidateInput[] = [];
      const renderInputs: DynamicGeometryPrepareInput[] = [];
      const newBodies: number[] = [];
      try {
        for (const artifact of artifacts) {
          const { key, mesh, collisionRegions } = artifact;
          const removed = !mesh && collisionRegions.length === 0;
          const before = live.get(key);
          if (!before && removed) continue;
          const originMeters = artifact.originMeters.slice() as unknown as Vec3;
          const body = before?.body ?? spawnBody(originMeters);
          const sourceKey = 'chunk:' + key;
          if (!before) newBodies.push(body);
          // Track the body before resolving materials or allocating the mesh.
          const change = { key, sourceKey, before, body, originMeters, removed, visual: undefined as Visual | undefined };
          batch.changes.push(change);
          const visual = nextVisual(batch, artifact, before?.visual);
          change.visual = visual;
          if (visual) {
            batch.visuals.push(visual);
            renderInputs.push({ world, entity: visual.entity, physicsEntity: body, meshHandle: visual.mesh, revision });
          }
          if (before?.visual && before.visual.entity !== visual?.entity) {
            batch.visibility.push({ entity: before.visual.entity, before: visible, after: hidden });
          }
          if (visual && before?.visual?.entity !== visual.entity) {
            batch.visibility.push({ entity: visual.entity, before: hidden, after: visible });
          }
          physicsInputs.push({ entity: body, revision, sourceKey, worldIdentity: world, bodyType: 'static',
            shapes: collisionRegions.length ? [{ id: 'solid', kind: 'voxels', revision,
              voxelSize: [artifact.voxelSize[0], artifact.voxelSize[1], artifact.voxelSize[2]], regions: collisionRegions.slice() }] : [] });
        }
        if (newBodies.length) await host.waitForPhysicsBodies(newBodies);
        ensureActive(batch);
        if (physicsInputs.some(input => !physics.hasBody(input.entity))) throw new Error('Chunk physics bodies did not synchronize');
        if (renderInputs.length) {
          batch.geometry = renderer.prepareDynamicGeometryCandidates(renderInputs).unwrap();
          (await renderer.prepareDynamicGeometryPipelines(batch.geometry)).unwrap();
          ensureActive(batch);
        }
        if (physicsInputs.length) batch.physics = preparePhysics(physicsInputs).unwrap();
        return stagedHandle(batch);
      } catch (cause) {
        if (active !== batch) throw cause;
        try { discardPrepared(batch); }
        catch (cleanup) {
          rebuildRequired = true;
          throw new AggregateError([cause, cleanup], 'Chunk surface preparation failed and requires scene recovery');
        }
        active = undefined;
        throw cause;
      }
    },
    dispose() {
      if (disposed) return;
      const batch = active;
      disposed = true;
      active = undefined;
      const errors: unknown[] = [];
      if (batch && !batch.geometryCommitted && !rebuildRequired) {
        cleanupAttempt(errors, () => discardPrepared(batch));
      }
      const published: DynamicGeometryCandidate[] = [];
      for (const { entity, mesh, candidate } of meshVisuals.values()) {
        if (!candidate) continue;
        cleanupAttempt(errors, () => {
          if (renderer.dynamicGeometryReceipt(candidate)) published.push(candidate);
          else if (world.get(entity, MeshFilter).unwrap().assetHandle === mesh) renderer.cancelDynamicGeometry(candidate).unwrap();
        });
      }
      for (const entity of ownedEntities) cleanupAttempt(errors, () => despawn(entity));
      for (const candidate of published) cleanupAttempt(errors, () => renderer.retireDynamicGeometry(candidate).unwrap());
      for (const mesh of ownedMeshes) cleanupAttempt(errors, () => releaseMesh(mesh));
      live.clear();
      if (errors.length) throw new AggregateError(errors, 'Chunk scene teardown reported cleanup failures');
    },
  };
}
