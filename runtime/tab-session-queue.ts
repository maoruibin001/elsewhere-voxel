export type PeerTabStatus = 'active' | 'queued' | 'disconnected';

export interface PeerTabInfo {
  readonly tabId: string;
  readonly slot: string;
  readonly status: PeerTabStatus;
  readonly joinedAt: number;
  readonly lastSeenAt: number;
  readonly isSelf: boolean;
}

export type PeerDisconnectScope = 'others' | 'self' | 'all';

interface PeerWireMessage {
  readonly type: 'hello' | 'heartbeat' | 'state' | 'bye' | 'disconnect';
  readonly tabId: string;
  readonly slot: string;
  readonly status?: PeerTabStatus;
  readonly joinedAt?: number;
  readonly sentAt: number;
  readonly scope?: PeerDisconnectScope;
}

export interface TabSessionQueueOptions {
  readonly slot: string;
  readonly tabId?: string;
  readonly channelFactory?: (name: string) => BroadcastChannelLike;
  readonly now?: () => number;
  readonly heartbeatMs?: number;
  readonly staleAfterMs?: number;
  readonly onPeersChanged?: (peers: readonly PeerTabInfo[]) => void;
  readonly onDisconnectRequested?: (info: { readonly scope: PeerDisconnectScope; readonly fromTabId: string }) => void;
}

export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  close(): void;
}

export interface TabSessionQueue {
  readonly tabId: string;
  readonly slot: string;
  setStatus(status: PeerTabStatus): void;
  listPeers(): readonly PeerTabInfo[];
  disconnectOthers(): void;
  disconnectSelf(): void;
  disconnectAll(): void;
  dispose(): void;
}

function defaultTabId(): string {
  const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `tab-${random}`;
}

export function createTabSessionQueue(options: TabSessionQueueOptions): TabSessionQueue {
  const slot = options.slot || 'prairie';
  const tabId = options.tabId || defaultTabId();
  const now = options.now ?? (() => Date.now());
  const heartbeatMs = options.heartbeatMs ?? 1200;
  const staleAfterMs = options.staleAfterMs ?? 4000;
  const joinedAt = now();

  let selfStatus: PeerTabStatus = 'queued';
  let disposed = false;

  const remotePeers = new Map<string, { status: PeerTabStatus; joinedAt: number; lastSeenAt: number }>();

  const channelName = `elsewhere-voxel-tab-queue:${slot}`;
  let channel: BroadcastChannelLike | undefined;
  try {
    if (options.channelFactory) {
      channel = options.channelFactory(channelName);
    } else if (typeof BroadcastChannel === 'function') {
      channel = new BroadcastChannel(channelName);
    }
  } catch {
    channel = undefined;
  }

  function post(message: Omit<PeerWireMessage, 'tabId' | 'slot' | 'sentAt'>): void {
    if (disposed || !channel) return;
    try {
      channel.postMessage({
        ...message,
        tabId,
        slot,
        sentAt: now(),
      } satisfies PeerWireMessage);
    } catch {
      // Ignore closed channel errors during unload.
    }
  }

  function pruneStale(currentNow: number): boolean {
    let changed = false;
    for (const [id, entry] of remotePeers.entries()) {
      if (currentNow - entry.lastSeenAt > staleAfterMs) {
        remotePeers.delete(id);
        changed = true;
      }
    }
    return changed;
  }

  function snapshotPeers(): readonly PeerTabInfo[] {
    const currentNow = now();
    pruneStale(currentNow);
    const list: PeerTabInfo[] = [
      {
        tabId,
        slot,
        status: selfStatus,
        joinedAt,
        lastSeenAt: currentNow,
        isSelf: true,
      },
    ];
    for (const [id, entry] of remotePeers.entries()) {
      list.push({
        tabId: id,
        slot,
        status: entry.status,
        joinedAt: entry.joinedAt,
        lastSeenAt: entry.lastSeenAt,
        isSelf: false,
      });
    }
    list.sort((a, b) => (a.joinedAt - b.joinedAt) || a.tabId.localeCompare(b.tabId));
    return list;
  }

  function emitPeers(): void {
    options.onPeersChanged?.(snapshotPeers());
  }

  function onMessage(event: { data: unknown }): void {
    if (disposed) return;
    const msg = event?.data as Partial<PeerWireMessage> | null;
    if (!msg || typeof msg !== 'object' || msg.slot !== slot || typeof msg.tabId !== 'string' || msg.tabId === tabId) {
      return;
    }
    const currentNow = now();
    if (msg.type === 'bye') {
      if (remotePeers.delete(msg.tabId)) emitPeers();
      return;
    }
    if (msg.type === 'hello' || msg.type === 'heartbeat' || msg.type === 'state') {
      const nextStatus: PeerTabStatus = msg.status === 'active' || msg.status === 'queued' || msg.status === 'disconnected'
        ? msg.status
        : 'queued';
      const nextJoinedAt = typeof msg.joinedAt === 'number' && Number.isFinite(msg.joinedAt)
        ? msg.joinedAt
        : currentNow;
      const prev = remotePeers.get(msg.tabId);
      remotePeers.set(msg.tabId, { status: nextStatus, joinedAt: nextJoinedAt, lastSeenAt: currentNow });
      if (msg.type === 'hello') {
        post({ type: 'state', status: selfStatus, joinedAt });
      }
      if (!prev || prev.status !== nextStatus) emitPeers();
      return;
    }
    if (msg.type === 'disconnect') {
      const scope = msg.scope;
      if (scope === 'others' || scope === 'all') {
        options.onDisconnectRequested?.({ scope, fromTabId: msg.tabId });
      }
    }
  }

  channel?.addEventListener('message', onMessage);

  const timer = typeof setInterval === 'function'
    ? setInterval(() => {
        if (disposed) return;
        post({ type: 'heartbeat', status: selfStatus, joinedAt });
        if (pruneStale(now())) emitPeers();
      }, heartbeatMs)
    : undefined;

  if (typeof timer === 'object' && timer !== null && 'unref' in timer && typeof timer.unref === 'function') {
    timer.unref();
  }

  // Announce presence immediately on open.
  post({ type: 'hello', status: selfStatus, joinedAt });
  emitPeers();

  return {
    tabId,
    slot,
    setStatus(status: PeerTabStatus): void {
      if (disposed || selfStatus === status) return;
      selfStatus = status;
      post({ type: 'state', status: selfStatus, joinedAt });
      emitPeers();
    },
    listPeers(): readonly PeerTabInfo[] {
      return snapshotPeers();
    },
    disconnectOthers(): void {
      if (disposed) return;
      post({ type: 'disconnect', scope: 'others' });
    },
    disconnectSelf(): void {
      if (disposed) return;
      options.onDisconnectRequested?.({ scope: 'self', fromTabId: tabId });
    },
    disconnectAll(): void {
      if (disposed) return;
      post({ type: 'disconnect', scope: 'all' });
      options.onDisconnectRequested?.({ scope: 'all', fromTabId: tabId });
    },
    dispose(): void {
      if (disposed) return;
      post({ type: 'bye' });
      disposed = true;
      if (timer !== undefined) clearInterval(timer);
      channel?.removeEventListener('message', onMessage);
      try { channel?.close(); } catch {}
    },
  };
}
