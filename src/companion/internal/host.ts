import type { CompanionHostAdapter, CompanionHostReceipt, CompanionScope, CompanionService } from '../../contracts/services/companion.ts';
import {
  discoveryChannel, hostLock, inboxChannel, protocolVersion, readClientMessage, readDiscovery, readReceipt, readSnapshot,
  sameSession, sameWorld, type ClientMessage, type Receipt, type Session,
} from './protocol.ts';

const maxPeers = 32;
const maxRecords = 256;
const peerIdleMs = 20_000;
type CompanionHost = NonNullable<Awaited<ReturnType<CompanionService['startHost']>>>;

interface Peer {
  readonly inbox: BroadcastChannel;
  readonly session: Session;
  seen: number;
}

interface RequestRecord {
  readonly input: string;
  readonly scope: CompanionScope;
  readonly controller: AbortController;
  readonly listeners: Set<Peer>;
  receipt?: CompanionHostReceipt;
}

function reply(seek: CompanionScope, status: CompanionHostReceipt['status'], message: string): CompanionHostReceipt {
  return { status, message, worldRevision: seek.worldRevision };
}

function sameRevision(left: CompanionScope, right: CompanionScope) {
  return sameWorld(left, right) && left.worldRevision === right.worldRevision;
}

function openHost(adapter: CompanionHostAdapter, release: () => void): CompanionHost {
  const host = crypto.randomUUID();
  const discovery = new BroadcastChannel(discoveryChannel);
  const peers = new Map<string, Peer>();
  const records = new Map<string, RequestRecord>();
  let active: RequestRecord | undefined;
  let closed = false;

  function snapshot() {
    try { return readSnapshot(adapter.snapshot()); } catch { return undefined; }
  }

  function send(peer: Peer, payload: object) {
    try { peer.inbox.postMessage({ ...payload, v: protocolVersion, session: peer.session }); } catch { /* The reader may already be closed. */ }
  }

  function receipt(peer: Peer, requestId: string, result: Receipt) { send(peer, { kind: 'receipt', requestId, receipt: result }); }

  function pending(scope: CompanionScope): Receipt {
    return { status: 'pending', message: '游戏正在处理这条指令。', worldRevision: scope.worldRevision };
  }

  function ready(peer: Peer, current: ReturnType<typeof snapshot>) {
    send(peer, current ? { kind: 'ready', snapshot: current } : { kind: 'gone' });
  }

  function detach(id: string, peer: Peer) {
    peer.inbox.close();
    peers.delete(id);
    active?.listeners.delete(peer);
  }

  function discover(event: MessageEvent<unknown>) {
    if (closed || event.origin !== location.origin) return;
    const id = readDiscovery(event.data);
    if (!id) return;
    const now = performance.now();
    for (const [key, peer] of peers) if (now - peer.seen > peerIdleMs) detach(key, peer);
    let peer = peers.get(id);
    if (!peer) {
      if (peers.size >= maxPeers) return;
      const inbox = new BroadcastChannel(inboxChannel(id));
      const fresh: Peer = { inbox, session: { host, token: crypto.randomUUID() }, seen: now };
      inbox.onmessage = message => {
        if (closed || message.origin !== location.origin) return;
        const packet = readClientMessage(message.data);
        if (!packet || !sameSession(fresh.session, packet.session)) return;
        if (packet.kind === 'bye') detach(id, fresh);
        else void receive(fresh, packet);
      };
      peer = fresh;
      peers.set(id, peer);
    }
    peer.seen = now;
    ready(peer, snapshot());
  }

  async function lookup(requestId: string): Promise<CompanionHostReceipt | null> {
    const found = readReceipt(await adapter.lookup(requestId));
    return found && found.status !== 'pending' ? found : null;
  }

  async function submit(peer: Peer, packet: Extract<ClientMessage, { kind: 'submit' }>, current: CompanionScope) {
    const { requestId, input, scope } = packet;
    const record = records.get(requestId);
    if (record) {
      if (record.input !== input || !sameRevision(record.scope, scope)) {
        receipt(peer, requestId, reply(current, 'rejected', '该请求编号已用于另一条指令。'));
      } else if (record.receipt) receipt(peer, requestId, record.receipt);
      else {
        record.listeners.add(peer);
        receipt(peer, requestId, pending(current));
      }
      return;
    }
    if (!sameRevision(scope, current)) {
      receipt(peer, requestId, reply(current, 'rejected', '世界版本已变化，请核对当前场景后重新发送。'));
      return;
    }
    if (active) {
      receipt(peer, requestId, reply(current, 'rejected', '游戏正在处理另一条指令，请稍后再发送。'));
      return;
    }
    if (records.size >= maxRecords) {
      const oldest = records.keys().next().value;
      if (oldest) records.delete(oldest);
    }
    const job: RequestRecord = { input, scope, controller: new AbortController(), listeners: new Set([peer]) };
    active = job;
    records.set(requestId, job);
    receipt(peer, requestId, pending(current));
    let result: CompanionHostReceipt;
    let rediscovered: CompanionHostReceipt | null = null;
    try {
      rediscovered = await lookup(requestId);
      const freshScope = snapshot();
      if (rediscovered) {
        result = reply(freshScope ?? current, 'rejected', '请求编号已有历史回执，请按原编号查询。');
      } else if (job.controller.signal.aborted || closed) {
        result = reply(freshScope ?? current, 'cancelled', '已取消这条指令。');
      } else if (!freshScope || !sameRevision(scope, freshScope)) {
        result = reply(freshScope ?? current, 'rejected', '世界版本已变化，请核对当前场景后重新发送。');
      } else {
        const candidate = readReceipt(await adapter.submit({ requestId, input, scope, signal: job.controller.signal }));
        result = candidate && candidate.status !== 'pending' ? candidate : reply(snapshot() ?? current, 'unknown', '暂未取得最终回执，请按原编号查询。');
      }
    } catch {
      result = reply(snapshot() ?? current, 'unknown', '暂未取得最终回执，请按原编号查询。');
    }
    job.receipt = rediscovered ?? result;
    active = undefined;
    if (!closed) for (const listener of job.listeners) receipt(listener, requestId, result);
    job.listeners.clear();
  }

  async function receive(peer: Peer, packet: Exclude<ClientMessage, { kind: 'bye' }>) {
    const current = snapshot();
    if (!current || (packet.kind === 'lookup' ? packet.scope.slot !== current.slot : !sameWorld(packet.scope, current))) {
      receipt(peer, packet.requestId, reply(current ?? packet.scope, 'unknown', '原请求的场景当前未连接。'));
      return;
    }
    if (packet.kind === 'submit') {
      await submit(peer, packet, current);
      return;
    }
    const record = records.get(packet.requestId);
    if (record && record.scope.slot === current.slot && record.receipt && record.receipt.status !== 'unknown') {
      receipt(peer, packet.requestId, record.receipt);
      return;
    }
    if (record && record === active && sameWorld(record.scope, current)) {
      record.listeners.add(peer);
      if (packet.kind === 'cancel') record.controller.abort();
      receipt(peer, packet.requestId, pending(current));
      return;
    }
    try {
      const original = await lookup(packet.requestId);
      receipt(peer, packet.requestId, original ?? reply(snapshot() ?? current, 'unknown', '尚未查到这条指令的最终回执。'));
    } catch {
      receipt(peer, packet.requestId, reply(snapshot() ?? current, 'unknown', '暂时无法核对原请求。'));
    }
  }

  discovery.onmessage = discover;
  return {
    publish() {
      const current = snapshot();
      for (const peer of peers.values()) ready(peer, current);
    },
    close() {
      if (closed) return;
      closed = true;
      active?.controller.abort();
      for (const peer of peers.values()) {
        send(peer, { kind: 'gone' });
        peer.inbox.close();
      }
      peers.clear();
      discovery.close();
      release();
    },
  };
}

export function startCompanionHost(adapter: CompanionHostAdapter): Promise<CompanionHost | null> {
  const locks = globalThis.navigator?.locks;
  if (!locks?.request || typeof BroadcastChannel === 'undefined' || !globalThis.crypto?.randomUUID) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const lease = locks.request(hostLock, { mode: 'exclusive', ifAvailable: true }, async lock => {
      if (!lock) { resolve(null); return; }
      await new Promise<void>(release => { resolve(openHost(adapter, release)); });
    });
    void lease.catch(reject);
  });
}
