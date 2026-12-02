import type { ModelCommand } from '../../src/contracts/services/planner.ts';
import type { PerfScenario } from '../runner/scenario.ts';

export const localParserWorkload = {
  sampleCount: 200,
  passesPerSample: 16,
  warmupPasses: 64,
  cases: [
    ['造一间小屋', { type: 'build' }],
    ['　请﹐帮我在前面搭一个能走进去的房子｡', { type: 'build' }],
    ['给刚才那间加一层', { type: 'add-floor' }],
    ['把那间小屋再加一层，保留原来的门', { type: 'add-floor' }],
    ['把门刷成蓝色', { type: 'paint-door', color: '#315ebf' }],
    ['将房子的门改为棕色', { type: 'paint-door', color: '#995d39' }],
    ['撤销刚才的操作', { type: 'undo' }],
    ['撤回上一笔！', { type: 'undo' }],
    ['把那个入口挪到那边', null],
    ['不要造一间小屋', null],
    ['造一间小屋，撤销刚才的操作', null],
    ['　？！', null],
  ] satisfies (readonly [string, ModelCommand | null])[],
};

export const scenario: PerfScenario = {
  id: 'E1-local-parser',
  async run({ page, origin }) {
    await page.goto(origin + '/perf/runner/browser.html');
    return page.evaluate(async ({ cases, sampleCount, passesPerSample, warmupPasses }) => {
      const parserPath = '/src/command/local/internal/parser.js';
      const { parseLocalCommand } = await import(parserPath) as typeof import('../../src/command/local/internal/parser.ts');
      for (const [text, expected] of cases) {
        if (JSON.stringify(parseLocalCommand(text)) !== JSON.stringify(expected)) {
          throw new Error(`Local parser result differed for ${JSON.stringify(text)}`);
        }
      }

      const matchedPerPass = cases.filter(([, expected]) => expected !== null).length;
      function parsePasses(passes: number): number {
        let matched = 0;
        for (let pass = 0; pass < passes; pass++) {
          for (const [text] of cases) {
            if (parseLocalCommand(text)) matched++;
          }
        }
        return matched;
      }

      parsePasses(warmupPasses);
      const commandsPerSample = passesPerSample * cases.length;
      const parseMs: number[] = [];
      for (let sample = 0; sample < sampleCount; sample++) {
        const start = performance.now();
        const matched = parsePasses(passesPerSample);
        parseMs.push((performance.now() - start) / commandsPerSample);
        if (matched !== matchedPerPass * passesPerSample) throw new Error('Local parser match count changed');
      }
      return { samples: { parseMs }, details: { commandsPerSample, matchedPerPass, warmupPasses } };
    }, localParserWorkload);
  },
};
