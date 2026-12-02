import type { RegistryView } from '../../../contracts/kernel.ts';
import type { LevelDef, LevelFailure, LevelKey, LevelService } from '../../../contracts/services/levels.ts';
import { loadSceneCatalog, prepareScenePatch, sceneMetadata, SceneManifestError } from './scene-catalog.ts';

function failure(error: unknown): LevelFailure {
  if (!(error instanceof SceneManifestError)) throw error;
  return { ok: false, code: error.code, path: error.path, message: error.message };
}

function buildCatalog(registrations: ReturnType<RegistryView<LevelKey, LevelDef>['list']>) {
  const catalog = loadSceneCatalog(registrations.map(([key, def]) => {
    if (!def || key !== `${def.id}@${def.revision}`) {
      throw new SceneManifestError('INVALID_INPUT', 'catalog', `Registration '${key}' must match its scene ID and revision`);
    }
    return def;
  }));
  const metadata = new Map(catalog.list.map((scene) => [scene, sceneMetadata(scene)]));
  return { catalog, metadata, list: Object.freeze([...metadata.values()]) };
}

export function createLevelService(registry: RegistryView<LevelKey, LevelDef>): LevelService {
  let registrations: ReturnType<typeof registry.list> | undefined;
  let current: ReturnType<typeof buildCatalog>;

  function catalogSnapshot() {
    const next = registry.list();
    if (next !== registrations) {
      current = buildCatalog(next);
      registrations = next;
    }
    return current;
  }

  function find(id: string, revision: number) {
    if (typeof id !== 'string' || !Number.isSafeInteger(revision) || revision <= 0) {
      throw new SceneManifestError('INVALID_INPUT', 'catalog', 'Expected a scene ID and a positive exact revision');
    }
    const { catalog, metadata } = catalogSnapshot();
    const scene = catalog.get(id, revision);
    return { scene, level: metadata.get(scene)! };
  }

  return {
    list: () => catalogSnapshot().list,
    get(id, revision) {
      try {
        return { ok: true, level: find(id, revision).level };
      } catch (error) {
        return failure(error);
      }
    },
    prepare(id, revision, context) {
      try {
        const { scene, level } = find(id, revision);
        const patch = prepareScenePatch(scene, context);
        return { ok: true, level, worldRevision: context.worldRevision, patch };
      } catch (error) {
        return failure(error);
      }
    },
  };
}
