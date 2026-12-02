import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { isModelId } from '../../src/command/planner/protocol.ts';
import { PlanningError } from './errors.ts';

export interface CodexConfig {
  binary: string;
  identityDirectory: string;
  model: string;
  requestLimit: number;
  approvedModels: ReadonlySet<string>;
  verifyCatalog: boolean;
}

export function readCodexConfig(env: NodeJS.ProcessEnv): CodexConfig {
  const identity = env.EW_MIMI_CODEX_HOME?.trim();
  const model = env.EW_MIMI_MODEL?.trim();
  const binary = env.EW_MIMI_CODEX_BIN?.trim();
  const approved = env.EW_MIMI_ALLOWED_MODELS;
  const limit = env.EW_MIMI_REQUEST_LIMIT ?? '200';
  if (!identity || !model) {
    throw new PlanningError('MODEL_PLAN_NOT_CONFIGURED', 503, '真实模型尚未配置。');
  }
  const selected = approved === undefined ? [model] : approved.split(',').map(value => value.trim());
  const approvedModels = new Set(selected);
  if (!isAbsolute(identity) || (binary && !isAbsolute(binary)) || !isModelId(model) || selected.length > 16 ||
      !approvedModels.has(model) || !selected.every(isModelId) || approvedModels.size !== selected.length ||
      !/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > 200) {
    throw new PlanningError('MODEL_PLAN_BAD_CONFIG', 503, '真实模型配置无效。');
  }

  let directory: string;
  try {
    directory = realpathSync(identity);
    if (!statSync(directory).isDirectory()) throw new Error();
  } catch {
    throw new PlanningError('MODEL_PLAN_BAD_CONFIG', 503, '找不到配置的 MIMI 会话目录。');
  }
  const choices = binary ? [binary] : (env.PATH ?? '').split(delimiter).filter(isAbsolute).map(dir => join(dir, 'codex'));
  for (const filename of choices) {
    try {
      accessSync(filename, constants.X_OK);
      if (statSync(filename).isFile()) {
        return { binary: filename, identityDirectory: directory, model, requestLimit: Number(limit),
          approvedModels, verifyCatalog: approved !== undefined };
      }
    } catch {}
  }
  throw new PlanningError('MODEL_PLAN_CLI_UNAVAILABLE', 503, '找不到配置的 Codex 程序。');
}
