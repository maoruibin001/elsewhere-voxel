import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

type ModelPlanHandler = (request: IncomingMessage, response: ServerResponse) => Promise<boolean>;

const planPath = '/api/model-plan';
const statusPath = '/api/model-plan/status';
const cancelPath = '/api/model-plan/cancel';

function json(response: ServerResponse, status: number, body: object, headers?: Record<string, string>) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  }).end(JSON.stringify(body));
}

export async function loadModelPlanRoute(stage: string) {
  const entry = join(stage, '.server/model-plan.mjs');
  let handleModelPlan: ModelPlanHandler | undefined;
  if (existsSync(entry)) {
    try {
      const bundle = await import(pathToFileURL(entry).href);
      const handler: unknown = bundle.createModelPlanHandler();
      if (typeof handler !== 'function') throw new TypeError('Expected a model handler');
      handleModelPlan = handler as ModelPlanHandler;
    } catch {
      // Transport bootstrap failures must not include environment or provider details.
      console.error('Model planning transport could not be loaded');
    }
  }

  return (pathname: string): ModelPlanHandler | undefined => {
    if (pathname !== planPath && pathname !== statusPath && pathname !== cancelPath) return undefined;

    return async (request, response) => {
      const isStatus = pathname === statusPath;
      const method = isStatus ? 'GET' : 'POST';
      const failure = (code: string, message: string) => isStatus
        ? { configured: false, code, message }
        : { ok: false, code, message };
      const port = request.socket.localPort;
      const host = `127.0.0.1:${port}`;
      const origin = port === 80 ? 'http://127.0.0.1' : `http://${host}`;
      const expectedHost = request.headers.host === host ||
        (port === 80 && request.headers.host === '127.0.0.1');
      const fetchSite = request.headers['sec-fetch-site'];
      const expectedOrigin = request.headers.origin === origin;
      if (port === undefined || !expectedHost ||
          (request.headers.origin !== undefined && !expectedOrigin) ||
          (!isStatus && request.method === 'POST' && !expectedOrigin) ||
          (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none')) {
        json(response, 403, failure('MODEL_PLAN_ORIGIN_DENIED', '请从同源本地游戏页面使用模型规划。'));
        return true;
      }
      if (request.method !== method) {
        json(response, 405, failure('MODEL_PLAN_METHOD_NOT_ALLOWED', '该端点不支持此 HTTP 方法。'), { Allow: method });
        return true;
      }

      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      try {
        if (handleModelPlan && await handleModelPlan(request, response)) return true;
        if (!response.headersSent) {
          json(response, 503, failure('MODEL_PLAN_UNAVAILABLE', '本地模型规划服务暂不可用。'));
        } else if (!response.writableEnded) {
          response.destroy();
        }
      } catch {
        if (!response.headersSent) {
          json(response, 500, failure('MODEL_PLAN_INTERNAL_ERROR', '本地模型规划暂时失败。'));
        } else if (!response.writableEnded) {
          response.destroy();
        }
      }
      return true;
    };
  };
}
