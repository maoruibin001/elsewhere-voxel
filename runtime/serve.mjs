import { createServer } from 'node:http';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { extname, resolve, join, sep } from 'node:path';
const core = resolve(readFileSync('core-path.txt', 'utf8').trim());
const root = process.cwd();
const imports = JSON.parse(readFileSync(join(root, 'import-map.json')));
const deps = JSON.parse(readFileSync(join(root, 'external-map.json')));
const html = readFileSync(join(root, 'index.html'), 'utf8').replace('@@IMPORTS@@', JSON.stringify({ imports: {...imports, ...deps} }));
const type = { '.mjs':'text/javascript', '.js':'text/javascript', '.html':'text/html', '.css':'text/css; charset=utf-8', '.wasm':'application/wasm', '.json':'application/json', '.bin':'application/octet-stream' };
const server = createServer((req,res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
    const dir = url.pathname.startsWith('/core/') ? core : root;
    const file = resolve(dir, '.' + (dir===core ? url.pathname.slice(5) : url.pathname));
    if (!file.startsWith(dir + sep) || !statSync(file).isFile()) throw Error('missing');
    res.writeHead(200, {'Content-Type':type[extname(file)] || 'application/octet-stream'});
    createReadStream(file).pipe(res);
  } catch { res.writeHead(404).end(); }
});
server.listen(Number(process.env.EW_PROBE_PORT || 0), '127.0.0.1', () => console.log(server.address().port));
