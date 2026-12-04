import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const reserved = new Set(['contracts', 'kernel', 'command', 'levels', 'ui']);

export function scaffoldModule(root: string, id: string): string[] {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) || reserved.has(id)) {
    throw new Error('Choose a lowercase module ID (letters, digits, and hyphens) outside reserved source directories');
  }
  const directory = join(root, 'src', id);
  mkdirSync(directory); // Refuse an existing target before creating any files.
  const files = {
    'index.ts': `import type { ModuleDef } from '../contracts/kernel.ts';
import { install } from './internal/install.ts';

export const module: ModuleDef = {
  id: '${id}',
  deterministic: true,
  install,
};
`,
    'internal/install.ts': `import type { ModuleContext } from '../../contracts/kernel.ts';

export function install(_context: ModuleContext): void {}
`,
    'types.ts': 'export {};\n',
    'module.test.ts': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { module } from './index.ts';

test('declares the ${id} module', () => {
  assert.equal(module.id, '${id}');
  assert.equal(typeof module.install, 'function');
});
`,
  };

  try {
    mkdirSync(join(directory, 'internal'));
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(join(directory, name), text, { flag: 'wx' });
    }
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
  return Object.keys(files).map((file) => `src/${id}/${file}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    console.error('Usage: npm run new:module <id>');
    process.exitCode = 1;
  } else {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    for (const file of scaffoldModule(root, args[0])) console.log(file);
  }
}
