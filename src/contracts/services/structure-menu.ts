import { defineService } from '../kernel.ts';
import type { StoredStructure, StoredStructureScaleFactor } from './world.ts';

export interface StructureMenuTarget {
  readonly worldId: string;
  readonly sessionEpoch: number;
  readonly worldRevision: number;
  readonly structureId: StoredStructure['id'];
  readonly name: string;
}

export interface StructureMenuScaleAction {
  readonly target: StructureMenuTarget;
  readonly kind: 'scale';
  readonly factor: StoredStructureScaleFactor;
}

export type StructureMenuAction = { readonly target: StructureMenuTarget } & (
  | { readonly kind: 'rename'; readonly name: string }
  | { readonly kind: 'delete' }
) | StructureMenuScaleAction;

export type StructureMenuResult = { readonly ok: true; readonly message?: string } |
  { readonly ok: false; readonly message: string };

export interface StructureMenuHost {
  /** Enables the scale control. Checks the exact candidate before asking the player to confirm. */
  scalePreflight?(action: StructureMenuScaleAction, signal: AbortSignal): StructureMenuResult | Promise<StructureMenuResult>;
  /** Requests confirmation for the captured target. The signal aborts when the menu or selection changes. */
  confirm(action: StructureMenuAction, signal: AbortSignal): boolean | Promise<boolean>;
  /** Revalidates the captured session, revision and ID before applying the confirmed action. */
  apply(action: StructureMenuAction): StructureMenuResult | Promise<StructureMenuResult>;
}

export interface StructureMenu {
  setTarget(target: StructureMenuTarget | null): void;
  dispose(): void;
}

export interface StructureMenuService {
  mount(root: HTMLElement, host: StructureMenuHost): StructureMenu;
}

export const StructureMenuService = defineService<StructureMenuService>('structure-menu@1');
