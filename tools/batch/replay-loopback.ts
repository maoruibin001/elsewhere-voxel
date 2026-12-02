import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { RawEpisodeFrame } from '../../src/capture/raw-episode-format.ts';
import { maxReplayFrameBytes, unpackReplayFrame } from './replay-frame-wire.ts';

interface PendingUpload {
  readonly frameId: number;
  started: boolean;
  frame?: RawEpisodeFrame;
  error?: Error;
}

async function readUpload(req: IncomingMessage, limit: number): Promise<RawEpisodeFrame> {
  const declared = req.headers['content-length'];
  const length = Number(declared);
  if (!Number.isSafeInteger(length) || length < 1 || length > limit || req.headers['transfer-encoding']) {
    throw new Error('Invalid binary replay upload length');
  }
  const body = Buffer.allocUnsafe(length);
  let offset = 0;
  for await (const chunk of req) {
    if (!Buffer.isBuffer(chunk) || offset + chunk.byteLength > length) throw new Error('Binary replay upload exceeds the declared length');
    chunk.copy(body, offset);
    offset += chunk.byteLength;
  }
  if (offset !== length) throw new Error('Truncated binary replay upload');
  return unpackReplayFrame(body);
}

export async function startReplayLoopback(options: {
  readonly stagePort: number;
  readonly browserModule: Uint8Array;
  readonly uploadLimit: number;
}) {
  const { stagePort, browserModule, uploadLimit } = options;
  if (!Number.isSafeInteger(uploadLimit) || uploadLimit < 1 || uploadLimit > maxReplayFrameBytes) throw new Error('Invalid replay transport byte budget');
  const route = `/replay-${randomBytes(16).toString('hex')}`;
  const modulePath = route + '/host.js';
  const uploadPath = route + '/frames';
  let origin: string;
  let host: string;
  let expected: PendingUpload | undefined;

  function serveStage(req: IncomingMessage, res: ServerResponse) {
    const proxy = request({ hostname: '127.0.0.1', port: stagePort, path: req.url, method: 'GET' }, upstream => {
      res.writeHead(upstream.statusCode ?? 502, upstream.headers);
      upstream.pipe(res);
      upstream.on('error', () => res.destroy());
    });
    proxy.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    res.on('close', () => proxy.destroy());
    proxy.end();
  }

  const server = createServer((req, res) => {
    if (req.headers.host !== host) { res.writeHead(403).end(); return; }
    const path = req.url ?? '';
    if (req.method === 'GET' && path === modulePath) {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' }).end(browserModule);
    } else if (req.method === 'GET' && (path === '/perf/runner/browser.html' ||
        /^\/(?:chunks|sdk|modules|shaders|src)\//.test(path) || /^\/[a-z0-9-]+\.(?:js|mjs|meshbin)$/.test(path))) {
      serveStage(req, res);
    } else if (req.method === 'POST' && req.headers.origin === origin && expected && !expected.started &&
        path === `${uploadPath}/${expected.frameId}`) {
      const pending = expected;
      pending.started = true;
      void readUpload(req, uploadLimit).then(frame => {
        if (frame.camera.frameId !== pending.frameId) throw new Error('Upload camera does not identify the requested frame');
        pending.frame = frame;
        res.writeHead(204).end();
      }).catch(error => {
        pending.error = error instanceof Error ? error : new Error(String(error));
        if (!res.destroyed) res.writeHead(400, { Connection: 'close' }).end();
      });
    } else {
      res.writeHead(404, { Connection: 'close' }).end();
    }
  });
  const ready = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await ready;
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not bind the replay transport to loopback');
  host = `127.0.0.1:${address.port}`;
  origin = `http://${host}`;

  return {
    origin, modulePath, uploadPath,
    /** Demand exactly one binary upload, without buffering any future frame. */
    async receive(frameId: number, trigger: () => Promise<void>): Promise<RawEpisodeFrame> {
      if (expected) throw new Error('A replay frame upload is already in flight');
      const pending: PendingUpload = { frameId, started: false };
      expected = pending;
      try {
        try { await trigger(); } catch (error) { throw pending.error ?? error; }
        if (!pending.frame) throw new Error(`No binary replay upload received for frame ${frameId}`);
        return pending.frame;
      } finally {
        expected = undefined;
      }
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    },
  };
}
