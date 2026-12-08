import type { ModelEditContext, ModelStructureEdit } from './src/contracts/services/planner.ts';
import type { PlayerCameraAnchor, PlayerCameraService, PlayerOverviewPose } from './src/contracts/services/player-camera.ts';
import type { ModelStructureAnchor, StructureEditRequest } from './src/contracts/services/stored-structures.ts';
import type { BrowserWorldState, StoredHouse, StoredStructure } from './src/contracts/services/world.ts';
import type { Aabb, Vec3 } from './src/contracts/world.ts';
import { defaultStoredStructureName } from './src/kernel/index.ts';

interface SceneEditAnchors {
  buildAnchor(): ModelStructureAnchor;
  houseEntrance(house: StoredHouse): Vec3;
  readCameraAnchor(out: PlayerCameraAnchor): boolean;
  readEnvironmentLandmarks?(): readonly { readonly id: string; readonly title: string; readonly position: Vec3 }[];
}

/** Bind model aliases to the exact world and camera visible when the player sent the request. */
export function capturePrairieEditContext(state: BrowserWorldState, scene: SceneEditAnchors, camera: PlayerCameraService) {
  const structures = state.structureState?.structures ?? [];
  if (structures.length === 0) return undefined;
  const anchors = new Map<string, { position: Vec3; label: string }>();
  const { x, y = 0, z } = scene.buildAnchor();
  anchors.set('front-ground', { position: [x, y, z], label: '玩家前方的地面' });
  for (const [index, house] of state.houses.slice(-24).entries()) {
    anchors.set(`entrance-${index + 1}`, { position: scene.houseEntrance(house), label: `小屋 ${house.id.slice('house-'.length)} 的入口` });
  }
  for (const lm of (scene.readEnvironmentLandmarks?.() ?? []).slice(0, 8)) {
    anchors.set(lm.id, { position: lm.position, label: lm.title });
  }
  const view: PlayerOverviewPose = { x: 0, y: 0, z: 0, yawRadians: 0, pitchRadians: 0, horizontalFovRadians: 0 };
  if (!camera.readOverview(view) && !scene.readCameraAnchor(view)) return undefined;
  const viewRightXZ = [Math.cos(view.yawRadians), -Math.sin(view.yawRadians)] as const;
  const objectReferences: { ref: string; label: string }[] = [];
  const context: ModelEditContext = {
    objects: objectReferences,
    anchors: Array.from(anchors, ([ref, { label }]) => ({ ref, label })),
  };
  const objects = new Map<string, { id: StoredStructure['id']; label: string }>();
  const encoder = new TextEncoder();
  for (const [index, { id, name }] of structures.slice(-24).reverse().entries()) {
    const ref = `object-${index + 1}`;
    const label = name ?? defaultStoredStructureName(id);
    objectReferences.push({ ref, label: label.length < 81 ? label : label.slice(0, 78).replace(/[\uD800-\uDBFF]$/u, '') + '…' });
    if (encoder.encode(JSON.stringify(context)).byteLength > 2_900) {
      objectReferences.pop();
      break;
    }
    objects.set(ref, { id, label });
  }

  const idToRef = new Map<StoredStructure['id'], string>();
  for (const [ref, entry] of objects.entries()) idToRef.set(entry.id, ref);

  return {
    context,
    viewRightXZ,
    resolveObjectId(ref: string): { id: StoredStructure['id']; label: string } | undefined {
      return objects.get(ref);
    },
    resolveAnchor(ref: string): { position: Vec3; label: string } | undefined {
      return anchors.get(ref);
    },
    refForStructureId(id: StoredStructure['id']): string | undefined {
      return idToRef.get(id);
    },
    resolve(edit: ModelStructureEdit, playerBoundsMeters: Aabb): { request: StructureEditRequest; label: string } | undefined {
      const selected = objects.get(edit.objectRef);
      if (!selected) return undefined;
      const base = { expectedRevision: state.revision, selection: { kind: 'exact', id: selected.id } } as const;
      if (edit.operation === 'delete') return { label: selected.label, request: { ...base, kind: 'delete' } };
      if (edit.operation === 'motion') return { label: selected.label, request: { ...base, kind: 'motion', motion: edit.motion } };
      const modelDestination = edit.destination;
      let destination: Extract<StructureEditRequest, { kind: 'pose' }>['destination'];
      if (modelDestination?.kind === 'absolute') destination = modelDestination;
      if (modelDestination?.kind === 'view-relative') {
        const anchor = anchors.get(modelDestination.anchorRef);
        if (!anchor) return undefined;
        destination = { kind: 'view-side', anchorMeters: anchor.position, side: modelDestination.side,
          distanceMeters: modelDestination.offsetMeters, viewRightXZ };
      }
      return { label: selected.label, request: { ...base, kind: 'pose', quarterTurns: edit.quarterTurns,
        destination, playerBoundsMeters } };
    },
  };
}
