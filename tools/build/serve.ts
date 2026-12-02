import { createServer } from 'node:http';
import { createReadStream, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

type Mounts = { sdkRoot: string; modulesRoot: string };

const root = process.cwd();
const { sdkRoot, modulesRoot } = JSON.parse(readFileSync('mounts.json', 'utf8')) as Mounts;
const imports = readFileSync('import-map.json', 'utf8');
const contentTypes: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
};

const server = createServer((req, res) => {
  try {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (pathname === '/mounts.json' || pathname.split('/').some((part) => part.startsWith('.'))) {
      res.writeHead(404).end();
      return;
    }
    const sdk = pathname.startsWith('/sdk/');
    const modules = pathname.startsWith('/modules/');
    const directory = sdk ? sdkRoot : modules ? modulesRoot : root;
    const localPath = sdk ? pathname.slice(5) : modules ? pathname.slice(9) : pathname.slice(1);
    const path = realpathSync(resolve(directory, localPath || 'index.html'));
    if (!path.startsWith(realpathSync(directory) + sep) || !statSync(path).isFile()) {
      res.writeHead(404).end();
      return;
    }
    const extension = extname(path);
    const type = contentTypes[extension] ?? 'application/octet-stream';
    if (extension === '.html') {
      res.writeHead(200, { 'Content-Type': type }).end(
        readFileSync(path, 'utf8').replaceAll('@@IMPORTS@@', imports),
      );
      return;
    }
    res.writeHead(200, { 'Content-Type': type });
    createReadStream(path).on('error', () => res.destroy()).pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(404).end();
    else res.destroy();
  }
});

server.listen(Number(process.env.EW_PROBE_PORT ?? 29341), '127.0.0.1', () => {
  const address = server.address();
  if (address && typeof address === 'object') console.log(address.port);
});
