import type { HouseAppearance } from './src/contracts/services/content.ts';
import type {
  BrowserWorldState, StoredEditReceipt, StoredHouse, WorldStoreFailure,
} from './src/contracts/services/world.ts';

export type WorldEditCommand =
  | { readonly type: 'build'; readonly appearance?: HouseAppearance }
  | { readonly type: 'add-floor'; readonly houseId?: string }
  | { readonly type: 'paint-door'; readonly houseId?: string; readonly color: string }
  | { readonly type: 'undo' };

interface Position {
  readonly x: number;
  readonly y?: number;
  readonly z: number;
}

interface HouseGeometry {
  readonly width: number;
  readonly depth: number;
  readonly floorHeight: number;
  readonly maxFloors: number;
}

export interface WorldEditContext {
  readonly anchor?: Position;
  readonly player?: Position;
  readonly houseGeometry?: Partial<HouseGeometry>;
  readonly canUndo?: (operation: {
    readonly before: StoredHouse;
    readonly after: StoredHouse | null;
    readonly player?: Position;
    readonly geometry: HouseGeometry;
  }) => boolean;
}

export function initialWorldState(): BrowserWorldState;
export function validateWorldState(state: unknown): { readonly ok: true } | WorldStoreFailure;
export function planWorldCommand(state: BrowserWorldState, command: WorldEditCommand, context?: WorldEditContext):
  WorldStoreFailure | { readonly ok: true; readonly nextState: BrowserWorldState; readonly receipt: StoredEditReceipt };
