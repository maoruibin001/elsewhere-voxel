import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { verifySdk } from './verify-sdk.ts';

test('the SDK gate rejects modified archive bytes before applying a runtime stage', () => {
  const directory = mkdtempSync(join(tmpdir(), 'elsewhere-invalid-sdk-'));
  try {
    const archive = join(directory, 'invalid.tgz');
    writeFileSync(archive, 'invalid bytes');
    expect(() => verifySdk(archive)).toThrow(/SDK SHA-256 mismatch/);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});
