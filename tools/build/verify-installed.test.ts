import assert from 'node:assert/strict';
import test from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBoundaries } from './check-boundaries.ts';
import { engineSha, modelingGitlink, verifyInstalledSdk } from './verify-sdk.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

test('installed ForgeaX SDK matches pinned engine version, WASM, and Rapier SIMD digests', () => {
  const verified = verifyInstalledSdk(root);
  assert.equal(verified.engineSha, engineSha);
  assert.equal(verified.modelingGitlink, modelingGitlink);
  assert.equal(verified.installedVersion, '0.0.0-dev.aca315b7e93a');
  assert.equal(Object.keys(verified.wasmDigests).length, 6);
});

test('repository module boundaries pass with zero architectural or determinism issues', () => {
  const issues = checkBoundaries(root);
  assert.deepEqual(issues, []);
});
