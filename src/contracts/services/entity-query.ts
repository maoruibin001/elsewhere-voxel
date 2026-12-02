import { defineService } from '../kernel.ts';
import type { Aabb, Ref, Vec3 } from '../world.ts';
import type { WorldEntityRow, WorldEntitySnapshot } from './world-entities.ts';

export type EntityQueryStamp = Pick<WorldEntitySnapshot, 'worldId' | 'sessionEpoch' | 'worldRevision' | 'viewRevision'>;

export interface EntityQueryFilters {
  readonly name?: string;
  readonly role?: string;
  readonly area?: string;
  readonly source?: WorldEntityRow['source'];
  readonly parent?: Ref;
  readonly relation?: { readonly kind: string; readonly target: Ref };
  readonly bounds?: Aabb;
}

export interface EntityQueryRequest {
  readonly filters?: EntityQueryFilters;
  readonly order?: 'id' | 'distance';
  readonly originMeters?: Vec3;
  readonly radiusMeters?: number;
  readonly limit?: number;
}

export interface EntityQueryPage {
  readonly status: 'ok';
  readonly stamp: EntityQueryStamp;
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly entries: readonly { readonly entity: WorldEntityRow; readonly distanceMeters: number | null }[];
  readonly nextCursor: string | null;
  readonly previousCursor: string | null;
}

export interface EntityQueryFailure {
  readonly status: 'invalid' | 'no-view' | 'resync-required';
  readonly message: string;
  readonly stamp?: EntityQueryStamp;
}

export interface EntityQueryService {
  readStamp(): EntityQueryStamp | null;
  begin(request: EntityQueryRequest): EntityQueryPage | EntityQueryFailure;
  /** Resolves an opaque page cursor tied to the frozen world and view revision. */
  page(cursor: string): EntityQueryPage | EntityQueryFailure;
  /** Returns a read-only row for the requested view. A row does not confer edit authority. */
  select(ref: Ref, stamp: EntityQueryStamp):
    { readonly status: 'ok'; readonly stamp: EntityQueryStamp; readonly entity: WorldEntityRow } | EntityQueryFailure;
  mount(host: {
    readonly root: HTMLElement;
    readOrigin(): Vec3 | null;
    onSelect?(entity: WorldEntityRow, stamp: EntityQueryStamp): void;
  }): {
    show(request: EntityQueryRequest): EntityQueryPage | EntityQueryFailure;
    refresh(): void;
    dispose(): void;
  };
}

export const EntityQueryService = defineService<EntityQueryService>('entity-query@1');
