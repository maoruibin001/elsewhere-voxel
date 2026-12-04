#!/Users/maoruibin/.nvm/versions/node/v24.14.1/bin/node

import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
if (process.argv.includes('--version')) {
  process.stdout.write('codex-cli 0.173.0\n');
  process.exit(0);
}
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') {
    await wait(20);
    send({ id, result: { userAgent: 'codex-cli/0.173.0', codexHome: '/tmp', platformFamily: 'unix', platformOs: 'macos' } });
  } else if (method === 'account/read') {
    await wait(10);
    send({ id, result: { account: { type: 'chatgpt' } } });
  } else if (method === 'thread/start') {
    await wait(10);
    send({
      id,
      result: {
        model: params.model,
        modelProvider: 'openai',
        cwd: params.cwd,
        serviceTier: params.serviceTier,
        approvalPolicy: 'never',
        sandbox: { type: 'readOnly', networkAccess: false },
        thread: { id: 'browser-qa-thread', ephemeral: true },
      },
    });
  } else if (method === 'turn/start') {
    await wait(15);
    send({ id, result: { turn: { id: 'browser-qa-turn', serviceTier: params.serviceTier ?? 'default' } } });
    await wait(20);
    send({ method: 'item/started', params: { threadId: params.threadId, turnId: 'browser-qa-turn', item: { type: 'reasoning' } } });
    const text = "{\"action\":\"paint-door\",\"color\":\"#315ebf\",\"message\":null,\"structure\":null,\"query\":null,\"water\":null}";
    await wait(25);
    send({ method: 'item/agentMessage/delta', params: { threadId: params.threadId, turnId: 'browser-qa-turn', delta: text } });
    await wait(20);
    send({ method: 'item/completed', params: { threadId: params.threadId, turnId: 'browser-qa-turn', item: { type: 'agentMessage', phase: 'final_answer', text } } });
    await wait(15);
    send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'browser-qa-turn', status: 'completed', model: params.model, serviceTier: params.serviceTier ?? 'default' } } });
  }
}
