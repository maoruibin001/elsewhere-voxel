import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  PreparedTemplateProgram, ShaderTemplateManifest,
} from '../../node_modules/@forgeax/engine/node_modules/@forgeax/engine-shader/dist/index.js';
import { sdkRoot } from './verify-sdk.ts';

type ShaderSdk = typeof import('../../node_modules/@forgeax/engine/node_modules/@forgeax/engine-shader/dist/index.js');
type CompilerSdk = typeof import('../../node_modules/@forgeax/engine/node_modules/@forgeax/engine-shader-compiler/dist/program.js');

const archiveSha256 = '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b';
const pbrSkin = 'forgeax::pbr-skin#7cf0f24b64674c84e06c0784f0e4afbf25467507903486349af2597ee23e3a19';
const pbr = 'forgeax::default-standard-pbr#07a844856ab7f28d2b0d1a36d9ceda6a3358a5044e663408fea64f4d66dd3726';
const shadowCaster = 'forgeax::default-shadow-caster#174d6aaa9d309a662b955544896bedbdc8d596a744f22d54d61535f7f8e05dcb';
const forwardDirectionalShadow = 'forgeax::engine-forward-directional-shadow#766b091922a90948d2ca2eb293b264ba23e39580cc6c6995127ba996426a9a38';

type StartupProgram = {
  readonly program: string;
  readonly enabled: readonly string[];
  readonly sourceDigest: string;
};

// Exact selections observed before the first ready WebGPU frame of fresh prairie.
// For these pinned template identities, all declared axes outside enabled are false.
const startupPrograms: readonly StartupProgram[] = [
  {
    program: pbrSkin,
    enabled: ['STORAGE_BUFFER_AVAILABLE', 'ATMOSPHERE_AVAILABLE', 'EXTENDED_LIGHTING_AVAILABLE',
      'PROJECTOR_AVAILABLE', 'FORWARD_INLINE_SSR', 'CLIPPING_PLANES'],
    sourceDigest: '5b2364eb9dbad319ec69f0247a1e39152e6742257fb9cec490759d491e71238a',
  },
  {
    program: pbr,
    enabled: ['STORAGE_BUFFER_AVAILABLE', 'ATMOSPHERE_AVAILABLE', 'EXTENDED_LIGHTING_AVAILABLE', 'PROJECTOR_AVAILABLE'],
    sourceDigest: '4982e2fb23ba931276c5192480869931cbfbef41b339fdb5610c17a7bb28fd68',
  },
  {
    program: shadowCaster,
    enabled: ['STORAGE_BUFFER_AVAILABLE', 'SKINNING_DISABLED'],
    sourceDigest: '8f755bbdcf88e85642554cb1bc456cfd81af946941b4fd0d74b840df217253b9',
  },
  {
    program: pbr,
    enabled: ['STORAGE_BUFFER_AVAILABLE', 'GPU_DRIVEN_SCENE_INDEX_AVAILABLE', 'STANDARD_LEAN_INPUTS'],
    sourceDigest: '41bfdf5b2b6412a87b60b433268a849364e55fa186a9ac5e9615f7264aba0823',
  },
  {
    program: pbr,
    enabled: ['STORAGE_BUFFER_AVAILABLE', 'CLUSTER_FORWARD_AVAILABLE', 'GPU_DRIVEN_SCENE_INDEX_AVAILABLE',
      'STANDARD_LEAN_INPUTS'],
    sourceDigest: '750276f1cb5ff0daef6471fe8d34736369111c84042e4e917a0035e1cfdddf02',
  },
  {
    program: shadowCaster,
    enabled: ['STORAGE_BUFFER_AVAILABLE', 'SKINNING_DISABLED', 'GPU_DRIVEN_SCENE_INDEX_AVAILABLE', 'STANDARD_LEAN_INPUTS'],
    sourceDigest: '6860a5d62049241947044d67b21e3b4bb1cf040ed2821a0410931d5f5af9e545',
  },
  {
    program: forwardDirectionalShadow,
    enabled: [],
    sourceDigest: '78538f30ba8c07ba72d21081d6e9e1589393127ce444c67c0957a7f692859c33',
  },
  {
    program: pbr,
    enabled: ['STORAGE_BUFFER_AVAILABLE', 'CLUSTER_FORWARD_AVAILABLE'],
    sourceDigest: '89d694a2e8d0b0b7c316f2a2b54befea39d551e5890030257c2022347b9f0b9c',
  },
  {
    program: pbr,
    enabled: ['STORAGE_BUFFER_AVAILABLE', 'ATMOSPHERE_AVAILABLE', 'CLUSTER_FORWARD_AVAILABLE',
      'EXTENDED_LIGHTING_AVAILABLE', 'PROJECTOR_AVAILABLE'],
    sourceDigest: 'bccef7c42c3a023df48e0e3dc576ccd7e9d3fdfa9d9a4e9ba6e7fdc1b524fb55',
  },
  {
    program: pbr,
    enabled: ['STORAGE_BUFFER_AVAILABLE', 'ATMOSPHERE_AVAILABLE', 'CLUSTER_FORWARD_AVAILABLE',
      'EXTENDED_LIGHTING_AVAILABLE', 'PROJECTOR_AVAILABLE', 'GPU_DRIVEN_SCENE_INDEX_AVAILABLE', 'STANDARD_LEAN_INPUTS'],
    sourceDigest: 'fd327d502a3fc5f81cbf1f3bf420b6d0cc06ae6a13f63cf30727ccbe1d74d70a',
  },
];

function sdkExportUrl(imports: Readonly<Record<string, string>>, name: string): string {
  const publicExport = imports[name];
  if (!publicExport?.startsWith('/sdk/')) throw new Error(`Missing SDK shader export: ${name}`);
  return pathToFileURL(resolve(sdkRoot, publicExport.slice('/sdk/'.length))).href;
}

export async function preparePrairieShaderPrograms(
  manifest: ShaderTemplateManifest,
  sdkDigest: string,
  imports: Readonly<Record<string, string>>,
): Promise<ShaderTemplateManifest> {
  if (sdkDigest !== archiveSha256) throw new Error('Prairie shader selections require their recorded fixed SDK SHA-256');
  const [shader, compiler]: [ShaderSdk, CompilerSdk] = await Promise.all([
    import(sdkExportUrl(imports, '@forgeax/engine-shader')),
    import(sdkExportUrl(imports, '@forgeax/engine-shader-compiler/program')),
  ]);
  const { programs } = shader.admitShaderTemplateManifest(manifest).unwrap();
  const prepared = (await compiler.prepareShaderProgramCompiler()).unwrap();
  const existing = manifest.preparedPrograms ?? [];
  const compiled: PreparedTemplateProgram[] = [];
  for (const pin of startupPrograms) {
    const declaration = programs.get(pin.program);
    if (!declaration || !pin.program.endsWith('#' + declaration.identity)) {
      throw new Error(`Prairie shader program identity mismatch: ${pin.program}`);
    }
    const { axes } = declaration.template;
    const enabled = new Set(pin.enabled);
    if (enabled.size !== pin.enabled.length || pin.enabled.some(axis => !axes.includes(axis))) {
      throw new Error(`Prairie shader axes mismatch: ${pin.program}`);
    }
    const selection = Object.fromEntries(axes.map(axis => [axis, enabled.has(axis)]));
    const { key, defines } = shader.selectShaderProgramDefines(declaration, selection).unwrap();
    const artifact = prepared.compile(declaration.template, defines).unwrap();
    const sourceDigest = shader.manifestShaderSource(artifact.manifestEntry).identity;
    if (sourceDigest !== pin.sourceDigest) {
      throw new Error(`Prairie shader digest mismatch: ${pin.program} (${key}); expected ${pin.sourceDigest}, got ${sourceDigest}`);
    }
    compiled.push({
      program: pin.program, programIdentity: declaration.identity, selection, selectionKey: key, sourceDigest, artifact,
    });
  }
  return shader.admitShaderTemplateManifest({ ...manifest, preparedPrograms: [...existing, ...compiled] }).unwrap().wire;
}
