import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateScenario, readBudgets } from './budgets.ts';
import type { PerfSamples } from './scenario.ts';

test('rejects absent and erroneous budgets instead of creating a no-op run', () => {
  for (const scenarios of [
    {},
    { 'B-empty': { metrics: {} } },
    { 'B-empty': { metrics: { frameMs: { minSamples: 0, p95Max: 20 } } } },
    { 'B-empty': { metrics: { frameMs: { minSamples: 3, p50Mx: 20 } } } },
    { 'B-empty': { metrics: { frameMs: { minSamples: 3 } } } },
  ]) {
    assert.throws(() => readBudgets({ schemaVersion: 1, scenarios }));
  }
});

test('evaluates nearest-rank frame quantiles and measured cadence against exact thresholds', () => {
  const budgets = readBudgets({
    schemaVersion: 1,
    scenarios: { 'B-empty': { metrics: { frameMs: { minSamples: 20, p95Max: 16, p99Max: 33, fpsMin: 60 } } } },
  });
  const frameMs = [33, ...Array<number>(19).fill(16)];
  const result = evaluateScenario(budgets['B-empty'], { samples: { frameMs } });
  assert.equal(result.issues.length, 1);
  assert.match(result.issues[0], /frameMs.fpsMin: actual 59\.34/);
  assert.deepEqual(result.metrics.frameMs.thresholds.slice(0, 2), [
    { limit: 'p95Max', budget: 16, actual: 16, passed: true },
    { limit: 'p99Max', budget: 33, actual: 33, passed: true },
  ]);
});

test('zero samples, non-finite values and undersampling each fail', () => {
  const budget = { metrics: { editMs: { minSamples: 2, max: 350 } } };
  const invalidSamples: PerfSamples['samples'][] = [{}, { editMs: [] }, { editMs: [100] }, { editMs: [100, NaN] }];
  for (const samples of invalidSamples) {
    const result = evaluateScenario(budget, { samples });
    assert.match(result.issues[0], /valid numeric samples/);
  }
  const incorrect = evaluateScenario(
    { metrics: { correctness: { minSamples: 3, meanMin: 0.95 } } },
    { samples: { correctness: [1, 1, 0] } },
  );
  assert.match(incorrect.issues[0], /meanMin/);
});
