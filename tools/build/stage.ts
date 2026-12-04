import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, globSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createImportMap } from './import-map.ts';
import { preparePrairieShaderPrograms } from './prairie-shader-programs.ts';
import { project, sdkRoot, sha256, verifySdk } from './verify-sdk.ts';

export async function stageGame(archiveOverride?: string): Promise<string> {
  const identity = verifySdk(archiveOverride);
  const cache = resolve(project, '.runtime-cache');
  mkdirSync(cache, { recursive: true });
  const stage = mkdtempSync(join(cache, 'sdk-stage-'));
  const writeJson = (name: string, data: object) =>
    writeFileSync(join(stage, name), JSON.stringify(data) + '\n');
  const modulesRoot = resolve(project, 'node_modules');

  try {
    const { buildEngineShaderTemplateManifest } = await import('@forgeax/engine/vite-plugin-shader');
    const importMap = createImportMap();
    const engineShaders = await buildEngineShaderTemplateManifest({ hdrpSsao: true });
    const shaders = await preparePrairieShaderPrograms(engineShaders, identity.sdkDigest, importMap.imports);
    mkdirSync(join(stage, 'shaders'));
    writeJson('shaders/manifest.json', shaders);
    writeJson('import-map.json', importMap);
    writeJson('mounts.json', { sdkRoot, modulesRoot });

    const files = [
      'index.html', 'game.css', 'game.mjs', 'scene.mjs', 'voice.mjs',
      'voice-worklet.mjs', 'world-state.mjs', 'world-store.mjs', 'runtime/empty.html',
      'perf/runner/browser.html', 'companion/index.html', 'companion/style.css',
    ];
    for (const file of files) {
      if (!existsSync(join(project, file))) continue;
      mkdirSync(dirname(join(stage, file)), { recursive: true });
      copyFileSync(join(project, file), join(stage, file));
    }
    copyFileSync(join(project, 'runtime/doorway.meshbin'), join(stage, 'doorway.meshbin'));

    const entryPoints = globSync(['game.ts', 'runtime/**/*.ts', 'src/**/*.ts'], { cwd: project })
      .filter((path) => !path.endsWith('.d.ts') && !path.endsWith('.test.ts')).sort();
    const browser = await build({
      absWorkingDir: project,
      entryPoints, bundle: true, splitting: true, packages: 'external', outbase: '.', outdir: stage,
      platform: 'browser', target: 'es2023', format: 'esm',
      chunkNames: 'chunks/[name]-[hash]', metafile: true,
    });
    const privateSources = join(project, 'server') + sep;
    if (Object.keys(browser.metafile.inputs).some((file) => resolve(project, file).startsWith(privateSources))) {
      throw new Error('Browser bundle must not include server sources');
    }
    copyFileSync(join(stage, 'runtime/ready-render-frame.js'), join(stage, 'ready-render-frame.mjs'));
    const serverPaths = ['serve.mjs'];
    await build({
      absWorkingDir: project,
      entryPoints: ['tools/build/serve.ts'], outfile: join(stage, 'serve.mjs'),
      bundle: true, platform: 'node', target: 'node22', format: 'esm',
    });
    const sidecarEntry = 'server/mimi-sidecar/handler.ts';
    if (existsSync(join(project, sidecarEntry))) {
      const sidecarOutput = '.server/model-plan.mjs';
      await build({
        absWorkingDir: project, entryPoints: [sidecarEntry], outfile: join(stage, sidecarOutput),
        bundle: true, packages: 'external', platform: 'node', target: 'node22', format: 'esm',
      });
      serverPaths.push(sidecarOutput);
    }
    await build({
      absWorkingDir: project,
      entryPoints: [join(sdkRoot, 'node_modules/@deepseek-ai/cordis/lib/index.js')],
      outfile: join(stage, 'cordis.mjs'),
      bundle: true, platform: 'browser', target: 'es2023', format: 'esm',
    });

    await build({
      absWorkingDir: project,
      stdin: {
        contents: "import pako from 'pako'; export const { deflate, inflate, gzip, ungzip } = pako; export default pako;",
        resolveDir: project,
      },
      outfile: join(stage, 'pako.mjs'),
      bundle: true, platform: 'browser', target: 'es2023', format: 'esm',
    });

    const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: project, encoding: 'utf8' });
    const gitStatus = spawnSync('git', ['status', '--porcelain'], { cwd: project, encoding: 'utf8' });
    const jsPaths = globSync(['*.mjs', '*.js', 'runtime/**/*.js', 'src/**/*.js', 'chunks/**/*.js'], { cwd: stage })
      .filter((path) => !serverPaths.includes(path)).sort();
    const jsDigests = Object.fromEntries(jsPaths.map((path) => ['/' + path, sha256(join(stage, path))]));
    const serverDigests = Object.fromEntries(serverPaths.map((path) => [path, sha256(join(stage, path))]));
    writeJson('candidate-manifest.json', {
      ...identity,
      gameSha: git.status === 0 ? git.stdout.trim() : null,
      trackedClean: gitStatus.status === 0 ? gitStatus.stdout.trim() === '' : null,
      nodeVersion: process.version,
      browserBackend: 'unverified',
      shaderProducer: 'buildEngineShaderTemplateManifest({ hdrpSsao: true }) + preparePrairieShaderPrograms',
      shaderDigest: sha256(join(stage, 'shaders/manifest.json')),
      importMapDigest: sha256(join(stage, 'import-map.json')),
      packDigests: { '/doorway.meshbin': sha256(join(stage, 'doorway.meshbin')) },
      jsDigests,
      serverDigests,
    });
    return stage;
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(await stageGame(process.argv[2]));
}
