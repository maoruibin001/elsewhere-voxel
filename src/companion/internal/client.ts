import type { CompanionSnapshot } from '../../contracts/services/companion.ts';
import {
  discoveryChannel, inboxChannel, pollMs, protocolVersion, readHostMessage, readTurnRequest, sameSession,
  staleMs, type ClientMessage, type Receipt, type Session, type TurnRequest,
} from './protocol.ts';

const storageKey = 'elsewhere-voxel:companion-pending:v1';

export interface CompanionView {
  readonly snapshot?: CompanionSnapshot;
  readonly pending?: TurnRequest;
  readonly receipt?: Receipt;
  readonly cancelling: boolean;
  readonly connection: 'unavailable' | 'waiting' | 'connected';
}

function readPending(): TurnRequest | undefined {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    return readTurnRequest(value);
  } catch { /* Recover an empty reader from malformed or unavailable session storage. */ }
  return undefined;
}

function savePending(pending: TurnRequest | undefined) {
  try {
    if (pending) sessionStorage.setItem(storageKey, JSON.stringify(pending));
    else sessionStorage.removeItem(storageKey);
  } catch { /* The current tab still retains the request in memory. */ }
}

export function connectCompanion(render: (view: CompanionView) => void) {
  let pending = readPending();
  let receipt: Receipt | undefined;
  let cancelling = false;
  let session: Session | undefined;
  let snapshot: CompanionSnapshot | undefined;
  let lastReady = 0;
  let closed = false;
  const available = typeof BroadcastChannel !== 'undefined' && Boolean(globalThis.crypto?.randomUUID);
  const peer = available ? crypto.randomUUID() : undefined;
  const discovery = peer ? new BroadcastChannel(discoveryChannel) : undefined;
  const inbox = peer ? new BroadcastChannel(inboxChannel(peer)) : undefined;

  function update() {
    render({ snapshot, pending, receipt, cancelling, connection: snapshot ? 'connected' : available ? 'waiting' : 'unavailable' });
  }

  function post(message: ClientMessage): boolean {
    if (!inbox || closed) return false;
    try { inbox.postMessage({ ...message, v: protocolVersion }); return true; } catch { return false; }
  }

  function query() {
    if (!session || !snapshot || !pending || pending.scope.slot !== snapshot.slot) return false;
    return post({ kind: 'lookup', session, scope: pending.scope, requestId: pending.requestId });
  }

  function loseSession() {
    snapshot = undefined;
    session = undefined;
    cancelling = false;
    update();
  }

  function hello() {
    if (snapshot && performance.now() - lastReady > staleMs) loseSession();
    discovery?.postMessage({ v: protocolVersion, kind: 'hello', peer });
  }

  if (inbox) inbox.onmessage = (event: MessageEvent<unknown>) => {
    if (closed || event.origin !== location.origin) return;
    const message = readHostMessage(event.data);
    if (!message) return;
    if (message.kind === 'ready') {
      if (snapshot?.slot === message.snapshot.slot && message.snapshot.writerEpoch < snapshot.writerEpoch) return;
      const changed = !session || !sameSession(session, message.session) || snapshot?.slot !== message.snapshot.slot ||
        snapshot.writerEpoch !== message.snapshot.writerEpoch;
      session = message.session;
      snapshot = message.snapshot;
      lastReady = performance.now();
      if (changed) query();
      update();
      return;
    }
    if (!session || !sameSession(session, message.session)) return;
    if (message.kind === 'gone') { loseSession(); return; }
    if (!pending || message.requestId !== pending.requestId) return;
    receipt = message.receipt;
    if (receipt.status !== 'pending') cancelling = false;
    if (receipt.status !== 'pending' && receipt.status !== 'unknown') {
      pending = undefined;
      savePending(undefined);
    }
    update();
  };

  const timer = peer ? window.setInterval(hello, pollMs) : undefined;
  if (peer) hello();
  update();

  return {
    submit(input: string): string | undefined {
      const text = input.trim();
      if (!session || !snapshot || pending || !text || text.length > 140) return;
      const requestId = crypto.randomUUID();
      const scope = { slot: snapshot.slot, writerEpoch: snapshot.writerEpoch, worldRevision: snapshot.worldRevision };
      pending = { requestId, scope, input: text };
      receipt = { status: 'pending', message: '已发送到游戏，等待回执。', worldRevision: scope.worldRevision };
      savePending(pending);
      if (!post({ kind: 'submit', session, ...pending })) loseSession();
      else update();
      return requestId;
    },
    query,
    cancel(): boolean {
      if (!session || !snapshot || !pending || cancelling || receipt?.status !== 'pending' ||
          pending.scope.slot !== snapshot.slot || pending.scope.writerEpoch !== snapshot.writerEpoch) return false;
      cancelling = post({ kind: 'cancel', session, scope: pending.scope, requestId: pending.requestId });
      update();
      return cancelling;
    },
    dismiss(): void {
      if (!pending || receipt?.status !== 'unknown') return;
      pending = undefined;
      receipt = undefined;
      savePending(undefined);
      update();
    },
    close(): void {
      if (closed) return;
      if (session) post({ kind: 'bye', session });
      closed = true;
      if (timer !== undefined) window.clearInterval(timer);
      discovery?.close();
      inbox?.close();
    },
  };
}
