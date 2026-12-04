import type { PerfScenario } from '../runner/scenario.ts';

export const scenario: PerfScenario = {
  id: 'C-phased-step',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(async () => {
      const kernelPath = '/src/kernel/index.js';
      const contractsPath = '/src/contracts/kernel.js';
      const { bootstrap } = await import(kernelPath) as typeof import('../../src/kernel/index.ts');
      const { PHASES } = await import(contractsPath) as typeof import('../../src/contracts/kernel.ts');
      const cells = new Int32Array(4096);
      const systemsPerPhase = 4;
      const innerSteps = 128;
      const warmupTicks = 120;
      const measuredTicks = 300;
      let workerVerified = false;
      const host = await bootstrap([{
        id: 'phased-fixture',
        deterministic: true,
        async install(ctx) {
          for (const [phaseIndex, phase] of PHASES.entries()) {
            for (let order = 0; order < systemsPerPhase; order++) {
              const offset = (phaseIndex * systemsPerPhase + order) * innerSteps;
              ctx.schedule({ id: phase + '-' + order, phase, order, run(step) {
                for (let index = 0; index < innerSteps; index++) {
                  const cell = (offset + index + step.simTick) & 4095;
                  cells[cell] = (cells[cell]! + cell + step.simTick) | 0;
                }
              } });
            }
          }

          const script = URL.createObjectURL(new Blob([
            'self.onmessage = ({data}) => self.postMessage({id:data.id,ok:true,value:data.payload[0]+data.payload[1]});',
          ], { type: 'text/javascript' }));
          try {
            const bytes = new Uint8Array([51, 73]);
            const value = await ctx.workers.submit<Uint8Array, number>({
              script: new URL(script), payload: bytes, transfer: [bytes.buffer],
            });
            workerVerified = value === 124 && bytes.byteLength === 0;
            if (!workerVerified) throw new Error('Worker transfer round trip was inconsistent');
          } finally {
            URL.revokeObjectURL(script);
          }
        },
      }]);
      try {
        host.stepTo(warmupTicks);
        const stepMs: number[] = [];
        for (let count = 0; count < measuredTicks; count++) {
          const start = performance.now();
          host.stepTo(host.simTick + 1);
          stepMs.push(performance.now() - start);
        }
        let checksum = 0;
        for (const value of cells) checksum = (checksum + value) | 0;
        if (!checksum || host.simTick !== warmupTicks + measuredTicks) {
          throw new Error('Phased scheduler did not complete the workload');
        }
        return {
          samples: { stepMs },
          details: {
            ticks: host.simTick, warmupTicks, systems: PHASES.length * systemsPerPhase,
            editsPerTick: PHASES.length * systemsPerPhase * innerSteps, checksum, workerVerified,
          },
        };
      } finally {
        host.dispose();
      }
    });
  },
};
