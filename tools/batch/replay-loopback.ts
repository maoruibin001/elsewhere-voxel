import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { createInterface } from 'node:readline';
import { maxReplayFrameBytes, type ReplayRawFrame } from '../../src/capture/replay-frame-wire.ts';

import { readRawFrameUpload } from './read-raw-frame-upload.ts';

interface PendingUpload {
  readonly frameId: number;
  started: boolean;
  frame?: ReplayRawFrame;
  error?: Error;
}

export async function serveFrozenStage(stage: string) {
  const child = spawn(process.execPath, ['serve.mjs'], {
    cwd: stage, env: { EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout });
  try {
    const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
    const port = Number(line);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Frozen stage server did not return a loopback port');
    return { port, close: () => child.kill('SIGTERM') };
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  } finally { lines.close(); }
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
        /^\/(?:chunks|sdk|modules|shaders|src|runtime)\//.test(path) || /^\/[a-z0-9-]+\.(?:js|mjs|meshbin)$/.test(path))) {
      serveStage(req, res);
    } else if (req.method === 'POST' && req.headers.origin === origin && expected && !expected.started &&
        path === `${uploadPath}/${expected.frameId}`) {
      const pending = expected;
      pending.started = true;
      void readRawFrameUpload(req, uploadLimit).then(frame => {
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
    async receive(frameId: number, trigger: () => Promise<void>): Promise<ReplayRawFrame> {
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
