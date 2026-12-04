import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Observer for the diagnostic run only. Append logging after original assertions.
const observers = new Map([
  ['src/world/chunk-patch.test.ts', {
    after: '  assert.equal(altered.find((row, index) => row.sha256 !== online[index]?.sha256)?.simTick, 3);',
    label: 'chunk-patch',
    expression: '{ online, replay, altered }',
  }],
  ['src/world/structure-edit.test.ts', {
    after: '  assert.equal(new Set(archive.hashes.map(row => row.sha256)).size, 3);',
    label: 'stored-structure-delete-undo',
    expression: 'archive.hashes',
  }],
  ['src/world/stored-fire-weather.test.ts', {
    after: '    assert.equal(new Set(rows.map(row => row.sha256)).size, 3);',
    label: 'stored-fire-snapshot-and-undo',
    expression: 'rows',
  }],
  ['src/world/stored-surface.test.ts', {
    after: '    assert.equal(new Set(readback.map(row => row.sha256)).size, 5);',
    label: 'stored-surface-checkpoint-and-restore',
    expression: 'readback',
  }],
].map(([filename, observer]) => [pathToFileURL(resolve(filename)).href, observer]));

registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    const observer = observers.get(url);
    if (!observer) return result;
    const before = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');
    const { after, label, expression } = observer;
    if (before.split(after).length !== 2) throw new Error(`Unexpected V16 test source for ${label}`);
    const output = `\nconsole.log('QA_READBACK ' + JSON.stringify({ label: '${label}', rows: ${expression} }));`;
    return { ...result, source: before.replace(after, after + output) };
  },
});
