import type { FrameInfo, FrameMetrics, Telemetry } from '../contracts/kernel.ts';

const SYSTEM_SAMPLES = 480;
const FRAME_SAMPLES = 480;

const frameColumns = [
  'frameId', 'simTick', 'elapsedMs', 'runMs', 'drawCalls', 'triangles', 'activeChunks', 'workerQueue', 'droppedSteps',
] as const;

class SampleRing {
  readonly capacity: number;
  readonly width: number;
  readonly values: Float64Array;
  #next = 0;
  #size = 0;

  constructor(capacity: number, width: number) {
    this.capacity = capacity;
    this.width = width;
    this.values = new Float64Array(capacity * width);
  }

  pushRow(): number {
    const offset = this.#next * this.width;
    this.#next = (this.#next + 1) % this.capacity;
    this.#size = Math.min(this.capacity, this.#size + 1);
    return offset;
  }

  snapshot(): number[][] {
    const first = (this.#next + this.capacity - this.#size) % this.capacity;
    const rows: number[][] = [];
    for (let index = 0; index < this.#size; index++) {
      const start = ((first + index) % this.capacity) * this.width;
      rows.push(Array.from(this.values.subarray(start, start + this.width)));
    }
    return rows;
  }
}

export function createTelemetry(clock: () => number) {
  const frames = new SampleRing(FRAME_SAMPLES, frameColumns.length);
  const timings = new Map<string, {
    readonly budgetMs: number | undefined;
    readonly samples: SampleRing;
    count: number;
    overBudget: number;
  }>();
  const marks = new Map<string, number>();
  let droppedStepsTotal = 0;

  function createTimer(name: string, budgetMs?: number): (durationMs: number) => void {
    const samples = new SampleRing(SYSTEM_SAMPLES, 1);
    const timing = { budgetMs, samples, count: 0, overBudget: 0 };
    timings.set(name, timing);
    return (durationMs: number) => {
      samples.values[samples.pushRow()] = durationMs;
      timing.count++;
      if (budgetMs !== undefined && durationMs > budgetMs) timing.overBudget++;
    };
  }

  const telemetry: Telemetry = {
    mark(point) { marks.set(point, clock()); },
    span(name) {
      const key = 'span:' + name;
      const existing = timings.get(key);
      const start = clock();
      const record = existing
        ? (elapsed: number) => {
          existing.samples.values[existing.samples.pushRow()] = elapsed;
          existing.count++;
        }
        : createTimer(key);
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        record(clock() - start);
      };
    },
    exportJson() {
      return JSON.stringify({
        marks: Object.fromEntries(marks),
        timings: Object.fromEntries(Array.from(timings, ([key, value]) => [key, {
          budgetMs: value.budgetMs,
          count: value.count,
          overBudget: value.overBudget,
          samplesMs: value.samples.snapshot().map((row) => row[0]),
        }])),
        frameColumns,
        frames: frames.snapshot(),
        dropped_steps: droppedStepsTotal,
      });
    },
  };

  return {
    telemetry,
    createTimer,
    recordFrame(frame: FrameInfo, runMs: number, metrics: FrameMetrics | undefined, workerQueue: number) {
      const offset = frames.pushRow();
      const data = frames.values;
      data[offset] = frame.frameId;
      data[offset + 1] = frame.simTick;
      data[offset + 2] = frame.deltaMs;
      data[offset + 3] = runMs;
      data[offset + 4] = metrics?.drawCalls ?? NaN;
      data[offset + 5] = metrics?.triangles ?? NaN;
      data[offset + 6] = metrics?.activeChunks ?? NaN;
      data[offset + 7] = workerQueue;
      data[offset + 8] = frame.droppedSteps;
      droppedStepsTotal += frame.droppedSteps;
    },
  };
}
