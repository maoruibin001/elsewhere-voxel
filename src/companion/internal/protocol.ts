import type { CompanionHostReceipt, CompanionScope, CompanionSnapshot } from '../../contracts/services/companion.ts';

export const discoveryChannel = 'elsewhere-voxel:companion-discovery:v1';
export const hostLock = 'elsewhere-voxel:companion-host:v1';
export const protocolVersion = 1;
export const pollMs = 1_000;
export const staleMs = 3_500;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export type Receipt = CompanionHostReceipt | {
  readonly status: 'pending'; readonly message: string; readonly worldRevision: number;
};

export interface Session {
  readonly host: string;
  readonly token: string;
}

export interface TurnRequest {
  readonly requestId: string;
  readonly input: string;
  readonly scope: CompanionScope;
}

export type HostMessage =
  | { readonly kind: 'ready'; readonly session: Session; readonly snapshot: CompanionSnapshot }
  | { readonly kind: 'gone'; readonly session: Session }
  | { readonly kind: 'receipt'; readonly session: Session; readonly requestId: string; readonly receipt: Receipt };

export type ClientMessage =
  | { readonly kind: 'bye'; readonly session: Session }
  | { readonly kind: 'lookup' | 'cancel'; readonly session: Session; readonly scope: CompanionScope; readonly requestId: string }
  | ({ readonly kind: 'submit'; readonly session: Session } & TurnRequest);

export function inboxChannel(peer: string) { return `elsewhere-voxel:companion-inbox:v1:${peer}`; }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isRequestId(value: unknown): value is string { return typeof value === 'string' && uuid.test(value); }

function counter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && value.trim().length > 0;
}

function readScope(value: unknown): CompanionScope | undefined {
  if (!record(value) || !text(value.slot, 160) || value.slot !== value.slot.trim() ||
      !counter(value.writerEpoch) || value.writerEpoch === 0 || !counter(value.worldRevision)) return;
  return { slot: value.slot, writerEpoch: value.writerEpoch, worldRevision: value.worldRevision };
}

export function readSnapshot(value: unknown): CompanionSnapshot | undefined {
  const scope = readScope(value);
  if (!scope || !record(value) || !text(value.title, 160) || !Array.isArray(value.messages) || value.messages.length > 32) return;
  const messages: CompanionSnapshot['messages'][number][] = [];
  for (const entry of value.messages) {
    if (!record(entry) || (entry.kind !== 'player' && entry.kind !== 'assistant' && entry.kind !== 'error') || !text(entry.text, 2_000)) return;
    messages.push({ kind: entry.kind, text: entry.text });
  }
  return { ...scope, title: value.title, messages };
}

export function readReceipt(value: unknown): Receipt | undefined {
  if (!record(value) || !text(value.message, 2_000) || !counter(value.worldRevision)) return;
  const { status, message, worldRevision, entityId } = value;
  if (status === 'pending') return { status, message, worldRevision };
  if (status !== 'committed' && status !== 'answered' && status !== 'clarification' && status !== 'rejected' &&
      status !== 'cancelled' && status !== 'unknown') return;
  if (entityId !== undefined && !text(entityId, 160)) return;
  return { status, message, worldRevision, ...(entityId === undefined ? {} : { entityId }) };
}

function readSession(value: unknown): Session | undefined {
  if (!record(value) || !isRequestId(value.host) || !isRequestId(value.token)) return;
  return { host: value.host, token: value.token };
}

export function readDiscovery(value: unknown): string | undefined {
  return record(value) && value.v === protocolVersion && value.kind === 'hello' && isRequestId(value.peer) ? value.peer : undefined;
}

export function readTurnRequest(value: unknown): TurnRequest | undefined {
  if (!record(value) || !isRequestId(value.requestId) || !text(value.input, 140)) return;
  const scope = readScope(value.scope);
  if (!scope) return;
  return { scope, requestId: value.requestId, input: value.input.trim() };
}

export function readClientMessage(value: unknown): ClientMessage | undefined {
  if (!record(value) || value.v !== protocolVersion) return;
  const session = readSession(value.session);
  if (!session) return;
  if (value.kind === 'bye') return { kind: 'bye', session };
  if (value.kind === 'submit') {
    const request = readTurnRequest(value);
    return request ? { kind: 'submit', session, ...request } : undefined;
  }
  const scope = readScope(value.scope);
  if (!scope || !isRequestId(value.requestId)) return;
  const requestId = value.requestId;
  if (value.kind === 'lookup' || value.kind === 'cancel') return { kind: value.kind, session, scope, requestId };
  return undefined;
}

export function readHostMessage(value: unknown): HostMessage | undefined {
  if (!record(value) || value.v !== protocolVersion) return;
  const session = readSession(value.session);
  if (!session) return;
  if (value.kind === 'gone') return { kind: 'gone', session };
  if (value.kind === 'ready') {
    const snapshot = readSnapshot(value.snapshot);
    return snapshot ? { kind: 'ready', session, snapshot } : undefined;
  }
  if (value.kind !== 'receipt' || !isRequestId(value.requestId)) return;
  const receipt = readReceipt(value.receipt);
  return receipt ? { kind: 'receipt', session, requestId: value.requestId, receipt } : undefined;
}

export function sameSession(left: Session, right: Session) { return left.host === right.host && left.token === right.token; }
export function sameWorld(left: CompanionScope, right: CompanionScope) {
  return left.slot === right.slot && left.writerEpoch === right.writerEpoch;
}
