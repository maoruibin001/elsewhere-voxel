import { defineService } from '../kernel.ts';
import type { Aabb, Ref, Vec3, WorldRead } from '../world.ts';
import type { BrowserWorldState } from './world.ts';

type EntityKey = Pick<Ref, 'entityId' | 'partId'>;

export interface WorldEntityObservation {
  /** Root or part ID bound by the active scene at the source world revision. */
  readonly ref: EntityKey;
  readonly name?: string;
  readonly role?: string;
  readonly aliases?: readonly string[];
  readonly areas?: readonly string[];
  readonly relations?: readonly { readonly kind: string; readonly target: EntityKey }[];
  readonly origin?: Vec3;
  readonly bounds?: Aabb;
}

export interface WorldEntityRow {
  readonly ref: Ref;
  readonly parent: Ref | null;
  readonly source: 'house' | 'structure';
  readonly name: string;
  readonly role: string | null;
  readonly aliases: readonly string[];
  readonly areas: readonly string[];
  readonly relations: readonly { readonly kind: string; readonly target: Ref }[];
  readonly origin: Vec3 | null;
  readonly bounds: Aabb | null;
}

type WorldEntityStamp = Pick<WorldRead, 'worldId' | 'sessionEpoch' | 'worldRevision' | 'simTick'>;

export interface WorldEntityViewSource extends WorldEntityStamp {
  /** The actual durable state at worldRevision. Model proposals and staged geometry are outside this view. */
  readonly state: BrowserWorldState;
  /** Only observed, current world-space geometry and semantic bindings. Optional fields remain unknown. */
  readonly observations?: readonly WorldEntityObservation[];
}

export interface WorldEntitySnapshot extends WorldEntityStamp {
  /** Advances on any publication, including changed bindings at the same durable world revision. */
  readonly viewRevision: number;
  readonly admittedTick: number;
  readonly entities: readonly WorldEntityRow[];
  readonly coverage: {
    readonly houseRoots: number;
    readonly structureRoots: number;
    readonly observedParts: number;
    readonly rootsWithUnknownBounds: number;
  };
}

export interface WorldEntityViewService {
  /** The latest independent, immutable view. Its clock changes only on publication. */
  read(): WorldEntitySnapshot | null;
}

declare const preparedWorldEntityView: unique symbol;
export interface PreparedWorldEntityView {
  readonly [preparedWorldEntityView]: true;
}

export interface WorldEntityViewPublisher {
  /** Cold projection and validation, independent of the currently published view. */
  prepare(source: WorldEntityViewSource): { readonly ok: true; readonly prepared: PreparedWorldEntityView } |
    { readonly ok: false; readonly reason: 'INVALID_INPUT' | 'RESOURCE_LIMIT' | 'CONFLICT'; readonly message: string };
  /** Called in fixed admit after verifying the durable state and ready scene. A failed publication preserves the old view. */
  publish(prepared: PreparedWorldEntityView, admittedTick: number): boolean;
  /** Clears an ended session and invalidates all pending views. */
  clear(): void;
}

export const WorldEntityViewService = defineService<WorldEntityViewService>('world-entities@1');
export const WorldEntityViewPublisher = defineService<WorldEntityViewPublisher>('world-entity-publisher@1');
