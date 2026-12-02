import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type RuntimePaths = { sdkRoot: string; modulesRoot: string };

export function modulesForStage(stage: string): RuntimePaths {
  return JSON.parse(readFileSync(join(stage, 'mounts.json'), 'utf8')) as RuntimePaths;
}
