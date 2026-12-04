import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { checkBoundaries } from './check-boundaries.ts';
import { scaffoldModule } from './new-module.ts';

function fixture(files: Record<string, string>, run: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), 'voxel-architecture-'));
  try {
    for (const [name, text] of Object.entries(files)) {
      const file = join(root, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const construct = (id: string, props = '') =>
  `export const module: ModuleDef = { id: '${id}', install() {}, ${props} };`;
const known = new Set(['PL-01']);

test('accepts contracts, public kernel access and same-module source in nested layer folders', () => {
  fixture({
    'src/contracts/index.ts': 'export type Contract = string;',
    'src/kernel/index.ts': 'export function start() {}',
    'src/levels/entry/index.ts': `import type { Contract } from '../../contracts/index.js';
      import { start } from '../../kernel/index.js';
      import './internal/state.ts';
      ${construct('entry', "capabilities: ['PL-01'] as const")}`,
    'src/levels/entry/internal/state.ts': 'export const state = 1;',
  }, (root) => assert.deepEqual(checkBoundaries(root, known), []));
});

test('rejects re-export, alias, import type expression and private kernel crossing', () => {
  fixture({
    'tsconfig.json': JSON.stringify({ compilerOptions: {
      module: 'ESNext', moduleResolution: 'Bundler', paths: { '@other/*': ['./src/b/*'] },
    } }),
    'src/a/index.ts': construct('a'),
    'src/a/internal/state.ts': `
      export type { Secret } from '@other/internal/secret.js';
      type Secret = import('../../b/internal/secret.ts').Secret;
      import type { ModuleDef } from '../../b/index.ts';
      import '../../kernel/private.ts';
      import('../../../game.ts');
      import(readPath());
    `,
    'src/b/index.ts': construct('b'),
    'src/b/internal/secret.ts': 'export type Secret = string;',
    'src/kernel/private.ts': 'export const state = 1;',
    'game.ts': 'export {};',
  }, (root) => {
    const issues = checkBoundaries(root, known);
    assert.equal(issues.length, 6);
    assert.match(issues[0].message, /secret/);
    assert.match(issues[1].message, /secret/);
    assert.match(issues[2].message, /b\/index/);
    assert.match(issues[3].message, /kernel\/private/);
    assert.match(issues[4].message, /game/);
    assert.match(issues[5].message, /static string/);
  });
});

test('rejects incomplete manifests and unknown IDs even when no other file imports the module', () => {
  fixture({
    'src/no-entry/private.ts': 'export {};',
    'src/legacy/index.ts': 'export const legacy = 1;',
    'src/wrong/index.ts': construct('other', "capabilities: ['TYPO-00']"),
    'src/shorthand/index.ts': construct('shorthand', 'deterministic'),
  }, (root) => {
    assert.deepEqual(checkBoundaries(root, known).map((issue) => issue.message), [
      'index.ts must export only `export const module: ModuleDef` with a literal manifest',
      'module requires index.ts exporting exactly one ModuleDef',
      "ModuleDef manifest field 'deterministic' must use a literal initializer",
      "module id must equal its directory name 'wrong'",
      "unknown or non-literal module capability 'TYPO-00'",
    ]);
  });
});

test('checks flagged module and hot paths by AST, with reasoned comment exceptions', () => {
  fixture({
    'src/a/index.ts': construct('a', 'deterministic: true'),
    'src/a/internal/update.ts': `// @hot
      const debugText = "Date.now() and Math.random()";
      const now = globalThis.Date['now'];
      const { random: rng } = Math;
      for (const key in state) tick(key);
      const fail = new Array(4);
      apply(() => string + "!"); // @hot-allow diagnostic fixture has one audited allocation line
      const merged = [...source]; // @hot-allow
      const output = JSON.stringify(state); const text = "// @hot-allow not a real comment";
      someItems.filter(predicate);
      window.requestAnimationFrame(refresh);
    `,
  }, (root) => {
    const messages = checkBoundaries(root, known).map((issue) => issue.message);
    assert.deepEqual(messages, [
      '@hot-allow requires a reason',
      'non-deterministic operation: Date.now',
      'non-deterministic operation: non-deterministic API destructuring',
      'non-deterministic operation: for…in has order-dependent object enumeration',
      'hot path operation: constructor allocation',
      'hot path operation: array/object allocation',
      'hot path operation: spread allocation',
      'hot path operation: JSON.stringify',
      'hot path operation: .filter()',
      'non-deterministic operation: requestAnimationFrame',
    ]);
  });
});

test('scaffolds only new files and refuses duplicate or traversal input', () => {
  fixture({ 'src/contracts/kernel.ts': 'export type ModuleDef = { id: string };' }, (root) => {
    const files = scaffoldModule(root, 'original-sandbox');
    assert.equal(files.length, 4);
    assert.deepEqual(checkBoundaries(root, known), []);
    assert.equal(readFileSync(join(root, 'src/contracts/kernel.ts'), 'utf8'), 'export type ModuleDef = { id: string };');
    assert.throws(() => scaffoldModule(root, 'original-sandbox'), /already exists|EEXIST/);
    assert.throws(() => scaffoldModule(root, '../other'));
    assert.throws(() => scaffoldModule(root, 'kernel'));
  });
});
