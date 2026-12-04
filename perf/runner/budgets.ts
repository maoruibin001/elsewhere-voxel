import type { PerfSamples } from './scenario.ts';

const limits = ['min', 'max', 'p50Max', 'p95Max', 'p99Max', 'meanMin', 'fpsMin'] as const;
type Limit = typeof limits[number];
type MetricBudget = Readonly<Partial<Record<Limit, number>>> & { readonly minSamples: number };
export type ScenarioBudget = { readonly metrics: Readonly<Record<string, MetricBudget>> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readBudgets(input: unknown): Readonly<Record<string, ScenarioBudget>> {
  if (!isRecord(input) || input.schemaVersion !== 1 || !isRecord(input.scenarios)) {
    throw new Error('perf/budgets.json requires schemaVersion 1 and a scenarios object');
  }
  const scenarios = new Map<string, ScenarioBudget>();
  for (const [scenario, config] of Object.entries(input.scenarios)) {
    if (!/^[A-Z][A-Z0-9]*-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(scenario) ||
        !isRecord(config) || !isRecord(config.metrics) || Object.keys(config.metrics).length === 0) {
      throw new Error(`Invalid or empty metrics for budget '${scenario}'`);
    }
    const metrics = new Map<string, MetricBudget>();
    for (const [metric, budget] of Object.entries(config.metrics)) {
      if (!isRecord(budget) || !Object.keys(budget).every((key) => key === 'minSamples' || limits.some((limit) => key === limit)) ||
          !Number.isSafeInteger(budget.minSamples) || Number(budget.minSamples) <= 0 ||
          !limits.some((key) => Object.hasOwn(budget, key)) ||
          !limits.every((key) => !Object.hasOwn(budget, key) ||
            (typeof budget[key] === 'number' && Number.isFinite(budget[key]) && budget[key] >= 0))) {
        throw new Error(`Invalid metric budget '${scenario}.${metric}'`);
      }
      metrics.set(metric, budget as MetricBudget);
    }
    scenarios.set(scenario, { metrics: Object.fromEntries(metrics) });
  }
  if (scenarios.size === 0) throw new Error('perf/budgets.json has zero scenarios');
  return Object.fromEntries(scenarios);
}

export type ThresholdResult = {
  readonly limit: Limit;
  readonly budget: number;
  readonly actual: number;
  readonly passed: boolean;
};

export function evaluateScenario(budget: ScenarioBudget, observation: PerfSamples) {
  const issues: string[] = [];
  const metrics: Record<string, { sampleCount: number; thresholds: ThresholdResult[] }> = Object.create(null);
  if (!isRecord(observation) || !isRecord(observation.samples)) {
    return { metrics, issues: ['Scenario did not return numeric samples'] };
  }

  for (const [name, bounds] of Object.entries(budget.metrics)) {
    const values = observation.samples[name];
    const sampleCount = Array.isArray(values) ? values.length : 0;
    const metric = { sampleCount, thresholds: [] as ThresholdResult[] };
    metrics[name] = metric;
    if (!Array.isArray(values) || sampleCount < bounds.minSamples ||
        Array.from(values).some((sample) => typeof sample !== 'number' || !Number.isFinite(sample) || sample < 0 ||
          (bounds.fpsMin !== undefined && sample === 0))) {
      issues.push(`${name}: need at least ${bounds.minSamples} valid numeric samples; got ${sampleCount}`);
      continue;
    }
    const ordered = [...values].sort((left, right) => left - right);
    const sum = ordered.reduce((total, value) => total + value, 0);
    const percentile = (q: number) => ordered[Math.ceil(q * sampleCount) - 1];
    const statistics = {
      min: ordered[0], max: ordered.at(-1)!, p50Max: percentile(0.50),
      p95Max: percentile(0.95), p99Max: percentile(0.99), meanMin: sum / sampleCount,
      fpsMin: sampleCount * 1000 / sum,
    };
    for (const key of limits) {
      const limit = bounds[key];
      if (limit === undefined) continue;
      const actual = statistics[key];
      const passed = Number.isFinite(actual) && (key === 'min' || key.endsWith('Min') ? actual >= limit : actual <= limit);
      metric.thresholds.push({ limit: key, budget: limit, actual, passed });
      if (!passed) issues.push(`${name}.${key}: actual ${actual}, budget ${limit}`);
    }
  }
  return { metrics, issues };
}
