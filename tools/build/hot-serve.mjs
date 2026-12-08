import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { dirname, resolve } from 'node:path';

const listenPort = Number(process.env.EW_PROBE_PORT ?? 29455);
const pointerFile = resolve(process.env.EW_HOT_POINTER ?? '.runtime-cache/live-stage-current.txt');
const initialStage = process.env.EW_HOT_INITIAL_STAGE ? resolve(process.env.EW_HOT_INITIAL_STAGE) : undefined;

const sseClients = new Set();
let active = null; // { stageDir, port, child, version }
let switching = false;
let pendingStage = null;
let versionSeq = 0;

const HOT_RELOAD_SNIPPET = `
<script>
(() => {
  if (window.__elsewhereHotClient) return;
  window.__elsewhereHotClient = true;
  let toast;
  function showToast(text, clickable) {
    if (!toast) {
      toast = document.createElement('div');
      toast.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:99999;background:rgba(20,28,22,0.94);color:#e6f4ea;border:1px solid rgba(140,210,150,0.45);padding:8px 16px;border-radius:999px;font:13px/1.4 system-ui,-apple-system,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.38);backdrop-filter:blur(8px);cursor:default;';
      document.body.appendChild(toast);
    }
    toast.textContent = text;
    if (clickable) {
      toast.style.cursor = 'pointer';
      toast.onclick = () => location.reload();
    }
  }
  function scheduleReload() {
    const sendBtn = document.querySelector('#send');
    const busy = sendBtn && sendBtn.dataset && sendBtn.dataset.pending === 'true';
    if (busy) {
      showToast('✨ 新版本已热部署就绪（当前指令完成后自动更新，点此立即刷新）', true);
      const timer = setInterval(() => {
        const s = document.querySelector('#send');
        if (!s || s.dataset.pending !== 'true') {
          clearInterval(timer);
          showToast('✨ 正在无缝更新到最新版本…', false);
          setTimeout(() => location.reload(), 600);
        }
      }, 600);
      return;
    }
    showToast('✨ 已热更新到最新版本，正在无缝刷新…', false);
    setTimeout(() => location.reload(), 700);
  }
  function connect() {
    const es = new EventSource('/__hot/events');
    es.addEventListener('update', () => scheduleReload());
    es.onerror = () => {
      es.close();
      setTimeout(connect, 1500);
    };
  }
  connect();
})();
</script>`;

function broadcastUpdate(stageDir, version) {
  const payload = `event: update\ndata: ${JSON.stringify({ stageDir, version, ts: Date.now() })}\n\n`;
  for (const res of [...sseClients]) {
    try { res.write(payload); }
    catch { sseClients.delete(res); }
  }
}

function readPointerStage() {
  if (!existsSync(pointerFile)) return null;
  const raw = readFileSync(pointerFile, 'utf8').trim();
  if (!raw) return null;
  const dir = resolve(raw);
  return existsSync(resolve(dir, 'serve.mjs')) && statSync(dir).isDirectory() ? dir : null;
}

function waitForStatus(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolveReady, rejectReady) => {
    function attempt() {
      if (Date.now() > deadline) {
        rejectReady(new Error(`Upstream on port ${port} did not become healthy in time`));
        return;
      }
      const req = httpRequest({ hostname: '127.0.0.1', port, path: '/api/model-plan/status', method: 'GET', timeout: 2000 }, res => {
        res.resume();
        if (res.statusCode === 200) resolveReady();
        else setTimeout(attempt, 150);
      });
      req.on('error', () => setTimeout(attempt, 150));
      req.on('timeout', () => { req.destroy(); setTimeout(attempt, 150); });
      req.end();
    }
    attempt();
  });
}

function spawnUpstream(stageDir) {
  return new Promise((resolveChild, rejectChild) => {
    const child = spawn(process.execPath, ['serve.mjs'], {
      cwd: stageDir,
      env: { ...process.env, EW_PROBE_PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdoutBuf = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGTERM');
        rejectChild(new Error(`Timed out waiting for serve.mjs port in ${stageDir}`));
      }
    }, 15_000);
    child.stdout.on('data', chunk => {
      stdoutBuf += chunk.toString('utf8');
      const line = stdoutBuf.split('\n')[0]?.trim();
      const port = Number(line);
      if (!settled && Number.isInteger(port) && port > 0) {
        settled = true;
        clearTimeout(timer);
        waitForStatus(port)
          .then(() => resolveChild({ stageDir, port, child }))
          .catch(err => {
            child.kill('SIGTERM');
            rejectChild(err);
          });
      }
    });
    child.on('exit', code => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        rejectChild(new Error(`serve.mjs exited early with code ${code}`));
      }
    });
  });
}

async function switchToStage(stageDir, notify = true) {
  const target = resolve(stageDir);
  if (!existsSync(resolve(target, 'serve.mjs'))) return false;
  if (active && active.stageDir === target) return true;
  if (switching) {
    pendingStage = target;
    return false;
  }
  switching = true;
  try {
    const next = await spawnUpstream(target);
    const previous = active;
    versionSeq++;
    active = { ...next, version: versionSeq };
    // Auto-recover if active child unexpectedly dies later
    next.child.on('exit', () => {
      if (active?.child === next.child) {
        console.error(`[hot-serve] upstream ${next.port} exited unexpectedly, respawning...`);
        const dir = next.stageDir;
        active = null;
        void switchToStage(dir, false);
      }
    });
    if (previous) {
      // Gracefully drain in-flight requests on previous upstream for 15s before stopping
      setTimeout(() => {
        try { previous.child.kill('SIGTERM'); } catch {}
      }, 15_000);
    }
    if (notify) broadcastUpdate(target, versionSeq);
    console.log(`[hot-serve] live -> port ${next.port} (${target}, v${versionSeq})`);
    return true;
  } catch (error) {
    console.error('[hot-serve] switch failed, keeping current live upstream:', error.message);
    return false;
  } finally {
    switching = false;
    if (pendingStage && pendingStage !== active?.stageDir) {
      const queued = pendingStage;
      pendingStage = null;
      void switchToStage(queued, true);
    }
  }
}

function proxyRequest(req, res) {
  if (!active) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Upstream starting...');
    return;
  }
  const upstreamPort = active.port;
  const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  const isHtmlRoot = req.method === 'GET' && (pathname === '/' || pathname === '/index.html');
  const headers = { ...req.headers, host: `127.0.0.1:${upstreamPort}` };
  if (headers.origin) {
    const allowedOrigins = new Set([`http://127.0.0.1:${listenPort}`, `http://localhost:${listenPort}`]);
    if (allowedOrigins.has(String(headers.origin))) {
      headers.origin = `http://127.0.0.1:${upstreamPort}`;
    }
  }
  if (isHtmlRoot) delete headers['accept-encoding'];

  const proxyReq = httpRequest(
    { hostname: '127.0.0.1', port: upstreamPort, path: req.url, method: req.method, headers },
    proxyRes => {
      if (isHtmlRoot && proxyRes.statusCode === 200 && String(proxyRes.headers['content-type'] ?? '').includes('text/html')) {
        const chunks = [];
        proxyRes.on('data', chunk => chunks.push(chunk));
        proxyRes.on('end', () => {
          const html = Buffer.concat(chunks).toString('utf8');
          const injected = html.includes('</body>') ? html.replace('</body>', `${HOT_RELOAD_SNIPPET}</body>`) : html + HOT_RELOAD_SNIPPET;
          const outHeaders = { ...proxyRes.headers, 'cache-control': 'no-store' };
          delete outHeaders['content-length'];
          res.writeHead(200, outHeaders).end(injected);
        });
        return;
      }
      const outHeaders = { ...proxyRes.headers };
      if (pathname.endsWith('.js') || pathname.endsWith('.mjs') || pathname.endsWith('.css')) {
        outHeaders['cache-control'] = 'no-store';
      }
      res.writeHead(proxyRes.statusCode ?? 502, outHeaders);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on('error', () => {
    if (!res.headersSent) res.writeHead(502).end('Upstream error');
    else res.destroy();
  });
  req.on('close', () => {
    if (!proxyReq.destroyed && !res.writableEnded) proxyReq.destroy();
  });
  req.pipe(proxyReq);
}

// Ensure pointer file exists
mkdirSync(dirname(pointerFile), { recursive: true });
if (initialStage && !existsSync(pointerFile)) {
  writeFileSync(pointerFile, `${initialStage}\n`, 'utf8');
} else if (initialStage) {
  writeFileSync(pointerFile, `${initialStage}\n`, 'utf8');
}

const firstStage = readPointerStage() ?? initialStage;
if (!firstStage) {
  console.error('EW_HOT_INITIAL_STAGE or pointer file with valid stage directory is required.');
  process.exit(1);
}
const booted = await switchToStage(firstStage, false);
if (!booted) process.exit(1);

const server = createServer((req, res) => {
  const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  if (pathname === '/__hot/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write(`event: ready\ndata: ${JSON.stringify({ version: active?.version ?? 0 })}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }
  if (pathname === '/__hot/status' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(
      JSON.stringify({ ok: Boolean(active), port: listenPort, upstreamPort: active?.port ?? null, stageDir: active?.stageDir ?? null, version: active?.version ?? 0 }),
    );
    return;
  }
  if (pathname === '/__hot/switch' && req.method === 'POST') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const nextDir = typeof body?.stageDir === 'string' ? resolve(body.stageDir) : null;
        if (!nextDir || !existsSync(resolve(nextDir, 'serve.mjs'))) {
          res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, message: 'Invalid stageDir' }));
          return;
        }
        writeFileSync(pointerFile, `${nextDir}\n`, 'utf8');
        const ok = await switchToStage(nextDir, true);
        res.writeHead(ok ? 200 : 500, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({ ok, version: active?.version ?? 0, stageDir: active?.stageDir ?? null }),
        );
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, message: String(err?.message ?? err) }));
      }
    });
    return;
  }
  proxyRequest(req, res);
});

server.listen(listenPort, '127.0.0.1', () => {
  console.log(String(listenPort));
});

// Watch pointer file for atomic updates
let lastSeenStage = firstStage;
function checkPointer() {
  const next = readPointerStage();
  if (next && next !== lastSeenStage) {
    lastSeenStage = next;
    void switchToStage(next, true);
  }
}
try { watch(dirname(pointerFile), () => checkPointer()); } catch {}
setInterval(checkPointer, 1000).unref();

// Heartbeat SSE every 25s
setInterval(() => {
  for (const res of [...sseClients]) {
    try { res.write(': ping\n\n'); }
    catch { sseClients.delete(res); }
  }
}, 25_000).unref();

process.on('SIGTERM', () => {
  try { active?.child.kill('SIGTERM'); } catch {}
  server.close(() => process.exit(0));
});
process.on('SIGINT', () => {
  try { active?.child.kill('SIGTERM'); } catch {}
  server.close(() => process.exit(0));
});
