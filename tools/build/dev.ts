import { spawn } from 'node:child_process';
import { stageGame } from './stage.ts';

const stage = await stageGame();
const server = spawn(process.execPath, ['serve.mjs'], { cwd: stage, stdio: 'inherit' });
console.log(stage);
server.on('error', (error) => { throw error; });
server.on('exit', (code) => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.kill(signal));
}
