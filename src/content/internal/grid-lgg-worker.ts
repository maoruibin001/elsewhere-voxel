import type { LggCompiler, LggCompileResult } from '../../contracts/services/content.ts';
import type { WorkerRequest, WorkerResponse } from '../../contracts/workers.ts';
import { compileGridLgg } from './grid-lgg.ts';

export type GridLggJob = Parameters<LggCompiler['compile']>;

const worker = globalThis as unknown as Pick<DedicatedWorkerGlobalScope, 'addEventListener' | 'postMessage'>;
worker.addEventListener('message', (event: MessageEvent<WorkerRequest<GridLggJob>>) => {
  const { id, payload } = event.data;
  let reply: WorkerResponse<LggCompileResult>;
  try {
    reply = { id, ok: true, value: compileGridLgg(...payload) };
  } catch (error) {
    reply = { id, ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  worker.postMessage(reply);
});
