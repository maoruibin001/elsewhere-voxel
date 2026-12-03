import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { domainModules, translateModelFireWeatherProposal } from './game.ts';
import { PhysicsService } from './src/contracts/services/physics.ts';
import { bootstrap } from './src/kernel/index.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)));

function expected90Capabilities(): Set<string> {
  const orders = readFileSync(join(root, 'docs/dispatch/ORDERS.md'), 'utf8');
  const table = orders.split('## 分配总表')[1]!.split(/^---\s*$/m)[0]!;
  const ids = new Set<string>();
  for (const row of table.split('\n')) {
    const col = row.split('|')[3] ?? '';
    for (const [, prefix, start, end] of col.matchAll(/\b([A-Z]{2})-(\d{2})(?:\.\.(\d{2}))?\b/g)) {
      for (let idx = Number(start); idx <= Number(end ?? start); idx++) {
        ids.add(`${prefix}-${String(idx).padStart(2, '0')}`);
      }
    }
  }
  return ids;
}

test('H domainModules manifest covers all 90 capabilities with zero missing and zero duplicate assignments', () => {
  const expected = expected90Capabilities();
  assert.equal(expected.size, 90);
  assert.equal(expected.has('AI-02'), false);

  const seen = new Map<string, string>();
  for (const mod of domainModules) {
    for (const cap of mod.capabilities ?? []) {
      assert.equal(seen.has(cap), false, `Duplicate capability ${cap} across ${seen.get(cap)} and ${mod.id}`);
      assert.equal(expected.has(cap), true, `Unknown capability ${cap} in ${mod.id}`);
      seen.set(cap, mod.id);
    }
  }

  const missing = [...expected].filter((id) => !seen.has(id));
  assert.deepEqual(missing, []);
  assert.equal(seen.size, 90);
});

test('H boots all 22 domain modules and produces identical state regardless of module installation order', async () => {
  const forward = await bootstrap([...domainModules], { seed: 2026 });
  const reversed = await bootstrap([...domainModules].reverse(), { seed: 2026 });
  try {
    assert.deepEqual(forward.moduleIds, reversed.moduleIds);
    forward.read(PhysicsService).upsertBody({
      entityId: 'crate-order-test',
      kind: 'dynamic',
      positionMeters: [0, 3, 0],
      shapes: [{ shapeId: 's1', kind: 'box', localBoundsMeters: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, densityKgPerM3: 620 }],
    }, 1);
    reversed.read(PhysicsService).upsertBody({
      entityId: 'crate-order-test',
      kind: 'dynamic',
      positionMeters: [0, 3, 0],
      shapes: [{ shapeId: 's1', kind: 'box', localBoundsMeters: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, densityKgPerM3: 620 }],
    }, 1);

    forward.stepTo(60);
    reversed.stepTo(60);
    assert.deepEqual(
      forward.read(PhysicsService).readBody('crate-order-test'),
      reversed.read(PhysicsService).readBody('crate-order-test'),
    );
  } finally {
    forward.dispose();
    reversed.dispose();
  }
});

test('E2-11 host translation maps compass wind directions and standing ignition to atomic StoredFireWeatherEditRequest', () => {
  const baseState = {
    schemaVersion: 1 as const,
    revision: 5,
    houses: [],
    undo: [],
  };
  const igniteNoGround = translateModelFireWeatherProposal(baseState, { kind: 'ignite-here', targetRef: 'f1' }, null);
  assert.equal(igniteNoGround.ok, false);

  const igniteOk = translateModelFireWeatherProposal(baseState, { kind: 'ignite-here', targetRef: 'f1' }, [1, 0, 2]);
  assert.equal(igniteOk.ok, true);

  const weatherOk = translateModelFireWeatherProposal(
    baseState,
    { kind: 'weather', rain: 'start', windToward: 'west' },
    [0, 0, 0],
  );
  assert.equal(weatherOk.ok, true);
  if (weatherOk.ok) {
    assert.equal(weatherOk.request.weather?.windYawDegrees, 180);
    assert.equal((weatherOk.request.weather?.rainRate ?? 0) > 0, true);
  }
});
