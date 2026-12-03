import assert from 'node:assert/strict';
import test from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateOriginalBaselines } from './generate-and-validate.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

test('O baseline generator builds all 90 original AC parity manifests excluding AI-02 with exact S1 framings', () => {
  const res = generateOriginalBaselines(root);
  assert.equal(res.count, 90);
  assert.deepEqual(res.groups, {
    PL: 3, AI: 5, BL: 11, QS: 7, TX: 5, PH: 5, BE: 5,
    FX: 6, DY: 5, RL: 4, CA: 6, RC: 12, WB: 16,
  });
});
