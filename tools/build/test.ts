import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

const roots = ['src', 'runtime', 'tools', 'server', 'test', 'tests', 'perf'];
const files = readdirSync('.', { withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name);
for (const root of roots) {
  if (!existsSync(root)) continue;
  const entries = readdirSync(root, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile()) files.push(relative('.', resolve(entry.parentPath, entry.name)));
  }
}
const tests = files.filter((name) =>
  /\.test\.(?:mjs|ts)$/.test(name) && !/\.vitest\.test\.ts$/.test(name) &&
  !name.split(sep).includes('node_modules')
);
if (tests.length > 0) {
  const result = spawnSync(process.execPath, ['--test', ...tests.sort()], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
