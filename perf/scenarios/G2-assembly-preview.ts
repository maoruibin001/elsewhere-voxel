import type { PerfScenario } from '../runner/scenario.ts';
import type { AssemblyPart } from '../../src/robocraft/internal/assembly.ts';
import type { CellCoord } from '../../src/contracts/world.ts';

export async function measureAssemblyPreview(validatorPath: string) {
  const { validateAssembly } = await import(validatorPath) as typeof import('../../src/robocraft/internal/assembly.ts');
  const gridSize = 0.25;
  const density = 128;
  const cells: CellCoord[] = [];
  for (let z = 0; z < 2; z++) {
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) cells.push([x, y, z]);
    }
  }

  const parts: AssemblyPart[] = [];
  for (let z = 0; z < 4; z++) {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        parts.push({
          definition: { partId: 'fixture-' + parts.length, semanticClass: 'building-component',
            occupancy: { cellSizeMeters: gridSize, cells } },
          material: { id: 'fixture-material', semanticClass: 'fixture', density },
          origin: [x * 4, y * 4, z * 2], orientation: [1, 2, 3],
        });
      }
    }
  }
  const reversed = parts.toReversed();
  const warmupSamples = 40;
  const sampleCount = 160;
  const previewMs: number[] = [];
  for (let index = 0; index < warmupSamples + sampleCount; index++) {
    const snapshot = index % 2 === 0 ? parts : reversed;
    const start = performance.now();
    const result = validateAssembly(snapshot, gridSize);
    const elapsed = performance.now() - start;
    if (!result.ok || result.partIds.length !== 256 || result.occupiedCells !== 8_192 || result.massKg !== 16_384 ||
        Math.abs(result.centerOfMassMeters[0] - 4) > 1e-12 || Math.abs(result.centerOfMassMeters[1] - 4) > 1e-12 ||
        Math.abs(result.centerOfMassMeters[2] - 1) > 1e-12) {
      throw new Error('Assembly preview fixture must validate a connected 32×32×8 volume with the expected mass and center');
    }
    if (index >= warmupSamples) previewMs.push(elapsed);
  }
  return { samples: { previewMs }, details: { parts: parts.length, cells: parts.length * cells.length,
    gridSize, warmupSamples, sampleCount, density } };
}

export const scenario: PerfScenario = {
  id: 'G2-assembly-preview',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(measureAssemblyPreview, '/src/robocraft/internal/assembly.js');
  },
};
