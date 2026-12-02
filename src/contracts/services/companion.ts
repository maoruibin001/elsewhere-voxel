import { defineService } from '../kernel.ts';

export interface CompanionScope {
  readonly slot: string;
  readonly writerEpoch: number;
  readonly worldRevision: number;
}

export interface CompanionSnapshot extends CompanionScope {
  readonly title: string;
  readonly messages: readonly { readonly kind: 'player' | 'assistant' | 'error'; readonly text: string }[];
}

export interface CompanionHostReceipt {
  readonly status: 'committed' | 'answered' | 'clarification' | 'rejected' | 'cancelled' | 'unknown';
  readonly message: string;
  readonly worldRevision: number;
  readonly entityId?: string;
}

export interface CompanionHostAdapter {
  snapshot(): CompanionSnapshot | null;
  /** Uses the current ordinary game command path after checking the slot, writer epoch and world revision. */
  submit(request: { readonly requestId: string; readonly input: string; readonly scope: CompanionScope;
    readonly signal: AbortSignal }): Promise<CompanionHostReceipt>;
  /** Reconnect resolves the same request ID. It does not submit another command. */
  lookup(requestId: string): Promise<CompanionHostReceipt | null>;
}

export interface CompanionService {
  /** Starts the browser companion host. Returns null when another host holds the discovery lease. */
  startHost(adapter: CompanionHostAdapter): Promise<{ publish(): void; close(): void } | null>;
}

export const CompanionService = defineService<CompanionService>('companion@1');
