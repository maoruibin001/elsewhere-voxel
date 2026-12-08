import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
export const courtyardInnStructure = {
  plan: {
    planId: 'courtyard-two-hut-inn',
    bounds: { min: [-12, 0, -10], max: [12, 12, 10] },
    modules: [
      { moduleId: 'yard-front-wall', bounds: { min: [-12, 0, 9], max: [12, 6, 10] }, dependsOn: [] },
      { moduleId: 'yard-back-wall', bounds: { min: [-12, 0, -10], max: [12, 6, -9] }, dependsOn: [] },
      { moduleId: 'yard-left-wall', bounds: { min: [-12, 0, -9], max: [-11, 6, 9] }, dependsOn: ['yard-front-wall'] },
      { moduleId: 'yard-right-wall', bounds: { min: [11, 0, -9], max: [12, 6, 9] }, dependsOn: ['yard-front-wall'] },
      { moduleId: 'west-hut-floor', bounds: { min: [-10, 0, -7], max: [-2, 1, 3] }, dependsOn: ['yard-left-wall'] },
      { moduleId: 'west-hut-walls', bounds: { min: [-10, 1, -7], max: [-2, 9, 3] }, dependsOn: ['west-hut-floor'] },
      { moduleId: 'west-hut-roof', bounds: { min: [-10, 9, -7], max: [-2, 11, 3] }, dependsOn: ['west-hut-walls'] },
      { moduleId: 'east-hut-floor', bounds: { min: [2, 0, -7], max: [10, 1, 3] }, dependsOn: ['yard-right-wall'] },
      { moduleId: 'east-hut-walls', bounds: { min: [2, 1, -7], max: [10, 9, 3] }, dependsOn: ['east-hut-floor'] },
      { moduleId: 'east-hut-roof', bounds: { min: [2, 9, -7], max: [10, 11, 3] }, dependsOn: ['east-hut-walls'] },
    ],
  },
  modules: [
    {
      moduleId: 'yard-front-wall', revision: 1, description: {
        kind: 'grid-box-v1' as const, materialId: 'stone',
        cutout: { min: [-3, 0, 9], max: [3, 5, 10] },
      },
    },
    { moduleId: 'yard-back-wall', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    { moduleId: 'yard-left-wall', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    { moduleId: 'yard-right-wall', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    { moduleId: 'west-hut-floor', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    {
      moduleId: 'west-hut-walls', revision: 1, description: {
        kind: 'grid-box-v1' as const, materialId: 'stone',
        cutout: { min: [-9, 1, -6], max: [-3, 8, 3] },
      },
    },
    { moduleId: 'west-hut-roof', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    { moduleId: 'east-hut-floor', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
    {
      moduleId: 'east-hut-walls', revision: 1, description: {
        kind: 'grid-box-v1' as const, materialId: 'stone',
        cutout: { min: [3, 1, -6], max: [9, 8, 3] },
      },
    },
    { moduleId: 'east-hut-roof', revision: 1, description: { kind: 'grid-box-v1' as const, materialId: 'stone' } },
  ],
};

const defaultModel = 'gpt-6.2-sol';
const innPrompt = '在我前面建一座有院墙和两间木屋的驿站';

async function createInnCodexFixture(
  t: TestContext,
  mode: 'progressive-inn' | 'stalled' | 'endless-trickle' | 'gated-inn',
  stepDelayMs = 45,
  requestLimit = '1',
) {
  const identityDirectory = await realpath(await mkdtemp(join(tmpdir(), 'elsewhere-inn-fixture-')));
  t.after(() => rm(identityDirectory, { recursive: true, force: true }));
  const spawnLogPath = join(identityDirectory, 'provider-spawns.log');
  const binary = join(identityDirectory, 'codex-inn-fixture.mjs');
  await writeFile(binary, '#!' + process.execPath + '\n' + `
    import { appendFileSync, existsSync } from 'node:fs';
    import { join } from 'node:path';
    import { createInterface } from 'node:readline';
    import { setTimeout } from 'node:timers/promises';

    const mode = ${JSON.stringify(mode)};
    const identity = ${JSON.stringify(identityDirectory)};
    const spawnLogPath = ${JSON.stringify(spawnLogPath)};
    const stepDelayMs = ${JSON.stringify(stepDelayMs)};
    const inn = ${JSON.stringify(courtyardInnStructure)};
    appendFileSync(spawnLogPath, 'spawn:' + process.pid + '\\n');
    const send = value => process.stdout.write(JSON.stringify(value) + '\\n');
    if (mode === 'stalled') setInterval(() => {}, 1_000);

    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      if (mode === 'stalled') continue;
      const respond = result => send({ id, result });
      if (method === 'initialize') respond({ userAgent: 'inn-fixture' });
      if (method === 'account/read') respond({ account: { type: 'chatgpt' } });
      if (method === 'model/list') {
        respond({
          data: [{
            model: ${JSON.stringify(defaultModel)},
            displayName: 'Fixture Sol',
            inputModalities: ['text'],
            additionalSpeedTiers: ['fast'],
            supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }],
          }],
        });
      }
      if (method === 'thread/start') {
        respond({
          model: params.model,
          modelProvider: 'openai',
          cwd: params.cwd,
          serviceTier: params.serviceTier,
          approvalPolicy: 'never',
          sandbox: { type: 'readOnly', networkAccess: false },
          thread: { id: 'inn-thread-1', ephemeral: true },
        });
      }
      if (method === 'turn/start') {
        const ref = { threadId: params.threadId, turnId: 'inn-turn-' + params.clientUserMessageId };
        respond({ turn: { id: ref.turnId, serviceTierForTurn: params.serviceTierForTurn } });
        send({ method: 'item/started', params: { ...ref, item: { type: 'reasoning' } } });
        send({ method: 'item/completed', params: { ...ref, item: { type: 'reasoning' } } });

        if (mode === 'endless-trickle') {
          send({ method: 'item/agentMessage/delta', params: { ...ref, delta: '{"action":"structure","color":null,"message":null,' } });
          for (let i = 0; i < 100; i++) {
            await setTimeout(stepDelayMs);
            send({ method: 'item/agentMessage/delta', params: { ...ref, delta: ' ' } });
          }
          continue;
        }

        const payload = { action: 'structure', color: null, message: null, structure: inn };
        for (const key of params.outputSchema?.required ?? []) if (!Object.hasOwn(payload, key)) payload[key] = null;
        appendFileSync(join(identity, 'turns.log'), JSON.stringify({ model: params.model, tier: params.serviceTierForTurn, effort: params.effort, id: params.clientUserMessageId }) + '\\n');
        const text = JSON.stringify(payload);
        const modulesKeyPos = text.indexOf('"modules":[', text.indexOf('"dependsOn"'));
        const coarsePrefix = text.slice(0, modulesKeyPos + '"modules":['.length);
        send({ method: 'item/agentMessage/delta', params: { ...ref, delta: coarsePrefix } });

        let cursor = coarsePrefix.length;
        for (let i = 0; i < inn.modules.length; i++) {
          await setTimeout(stepDelayMs);
          if (mode === 'gated-inn' && i === 0) {
            while (!existsSync(join(identity, 'release-first'))) await setTimeout(10);
          }
          if (mode === 'gated-inn' && i === 3) {
            while (!existsSync(join(identity, 'release-remaining'))) {
              await setTimeout(10);
            }
          }
          const modStr = JSON.stringify(inn.modules[i]);
          const nextEnd = cursor + modStr.length + (i + 1 < inn.modules.length ? 1 : 0);
          send({ method: 'item/agentMessage/delta', params: { ...ref, delta: text.slice(cursor, nextEnd) } });
          cursor = nextEnd;
        }
        send({ method: 'item/agentMessage/delta', params: { ...ref, delta: text.slice(cursor) } });
        send({ method: 'item/completed', params: { ...ref, item: { type: 'agentMessage', phase: 'final_answer', text } } });
        send({ method: 'turn/completed', params: { threadId: ref.threadId, turn: { id: ref.turnId, status: 'completed', model: params.model, serviceTierForTurn: params.serviceTierForTurn } } });
      }
    }
  `, 'utf8');
  await chmod(binary, 0o700);
  const env = {
    EW_MIMI_CODEX_HOME: identityDirectory,
    EW_MIMI_CODEX_BIN: binary,
    EW_MIMI_MODEL: defaultModel,
    EW_MIMI_REQUEST_LIMIT: requestLimit,
  };
  async function readSpawnCount(): Promise<number> {
    try {
      const content = await readFile(spawnLogPath, 'utf8');
      return content.split('\n').filter(Boolean).length;
    } catch {
      return 0;
    }
  }
  return { env, identityDirectory, readSpawnCount };
}


export {createInnCodexFixture, innPrompt};
