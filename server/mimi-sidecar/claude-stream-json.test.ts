import assert from 'node:assert/strict';
import test from 'node:test';
import { createWarmSessionSelector, parseClaudeStreamJsonLines } from './claude-stream-json.ts';

test('AI-04 Claude stream-json adapter parses plan coarse bounds, modules, and warm next-turn model switch', () => {
  const lines = [
    JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1', model: 'claude-sonnet-4' }),
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [{
          type: 'tool_use',
          name: 'plan',
          input: {
            planId: 'porch',
            bounds: { min: [0, 0, 0], max: [12, 8, 6] },
            modules: [{ moduleId: 'col', bounds: { min: [0, 0, 0], max: [4, 8, 4] }, dependsOn: [] }],
          },
        }],
      },
    }),
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [{
          type: 'tool_use',
          name: 'module',
          input: { moduleId: 'col', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
        }],
      },
    }),
    JSON.stringify({ type: 'result', result: 'done' }),
  ];
  const progress = parseClaudeStreamJsonLines(lines, true);
  assert.equal(progress[0]?.stage, 'init');
  assert.equal(progress[1]?.stage, 'plan-bounds');
  assert.equal(progress[2]?.stage, 'module');
  assert.equal(progress[3]?.stage, 'completed');
  assert.equal(progress[3]?.finalResult?.kind, 'structure');

  const warm = createWarmSessionSelector('gpt-5-codex');
  assert.equal(warm.beginTurn().warmHit, false);
  assert.equal(warm.beginTurn().warmHit, true);
  warm.stageModelForNextTurn('gpt-5.1-codex-mini');
  assert.equal(warm.currentModel(), 'gpt-5-codex');
  assert.equal(warm.beginTurn().model, 'gpt-5.1-codex-mini');
});
