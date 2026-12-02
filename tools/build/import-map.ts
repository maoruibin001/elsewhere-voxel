import { existsSync, globSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { project, sdkRoot } from './verify-sdk.ts';

type ConditionalExport = string | null | ConditionalExport[] | { [condition: string]: ConditionalExport };

function browserExport(entry: ConditionalExport): string | undefined {
  if (typeof entry === 'string') return entry;
  if (entry === null) return undefined;
  if (Array.isArray(entry)) {
    for (const candidate of entry) {
      const match = browserExport(candidate);
      if (match) return match;
    }
    return undefined;
  }
  for (const condition of ['browser', 'import', 'module', 'default']) {
    if (condition in entry) {
      const match = browserExport(entry[condition]);
      if (match) return match;
    }
  }
  return undefined;
}

export function createImportMap() {
  const imports: Record<string, string> = {};
  const external = ['@noble/hashes', 'earcut', 'uuidv7', 'clipper2-ts', 'acorn', '@bokuweb/zstd-wasm'];
  const forgeax = resolve(sdkRoot, 'node_modules/@forgeax');
  const packages = [
    { path: sdkRoot, url: '/sdk/' },
    ...readdirSync(forgeax).map((name) => ({
      path: join(forgeax, name),
      url: `/sdk/node_modules/@forgeax/${name}/`,
    })),
    ...external.map((name) => ({ path: resolve(project, 'node_modules', name), url: `/modules/${name}/` })),
  ];

  for (const { path, url } of packages) {
    const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
    const exported = manifest.exports as ConditionalExport | undefined;
    const entrypoints = exported && typeof exported === 'object' && !Array.isArray(exported) &&
      Object.keys(exported).some((key) => key.startsWith('.'))
      ? exported as Record<string, ConditionalExport>
      : { '.': exported ?? './' + (manifest.module ?? manifest.main ?? 'index.js') };

    for (const [key, entry] of Object.entries(entrypoints)) {
      const target = browserExport(entry);
      if (!target?.startsWith('./')) continue;
      const pathPattern = target.slice(2);
      const bareName = manifest.name + (key === '.' ? '' : key.slice(1));
      if (bareName.includes('*') && pathPattern.includes('*')) {
        const [head, tail] = pathPattern.split('*');
        const matches = globSync(pathPattern.replace('*', '**/*'), { cwd: path }).sort();
        for (const hit of matches) {
          if (!hit.startsWith(head) || !hit.endsWith(tail) || !lstatSync(join(path, hit)).isFile()) continue;
          const token = hit.slice(head.length, hit.length - tail.length);
          imports[bareName.replace('*', token)] = url + hit.split(sep).join('/');
        }
      } else {
        const absolute = resolve(path, pathPattern);
        if (existsSync(absolute) && lstatSync(absolute).isFile()) {
          imports[bareName] = url + relative(path, absolute).split(sep).join('/');
        }
      }
    }
  }

  imports['@deepseek-ai/cordis'] = '/cordis.mjs';
  imports.pako = '/pako.mjs';
  return { imports };
}
