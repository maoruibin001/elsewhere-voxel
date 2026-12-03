import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const project = fileURLToPath(new URL('../../', import.meta.url));
export const sdkRoot = resolve(project, 'node_modules/@forgeax/engine');
export const engineSha = 'aca315b7e93a50ce3266c2432e82171bde1073e0';
export const modelingGitlink = '77f74892193cbf5fc4f57b839b5450b6a0fb60bb';
export const sdkSha = '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b';

const pinnedWasm = {
  'engine-physics-rapier3d/pkg/rapier.wasm': '0d52f44b7d393d58f6fecc63ff89f766b8905b03576c21659eb2a95ceedf4bdf',
  'modeling-kernel-wasm/dist/modeling_kernel.wasm': '09c99855a521b5c69a8eb25d7a62a988d67732fd0100cdccb92eabddcc021003',
  'modeling-kernel-wasm/pkg/modeling_kernel.wasm': '09c99855a521b5c69a8eb25d7a62a988d67732fd0100cdccb92eabddcc021003',
  'engine-render-kernel/dist/forgeax_render_kernel_wasm_bg.wasm': 'f8a77e815d39e7404b912dc1f24f49410150acdc6407f812f4663d0a6c63b049',
  'engine-render-kernel/wasm/forgeax_render_kernel_wasm_bg.wasm': 'f8a77e815d39e7404b912dc1f24f49410150acdc6407f812f4663d0a6c63b049',
  'engine-wgpu-wasm/pkg/wgpu_wasm_bg.wasm': '15261ad444f07d5d96147850c2c66c371df713a90bccfcb1db2b14d0aa5689a8',
} as const;

const rapierSimdPath = 'node_modules/@forgeax/engine-physics-rapier3d/pkg/rapier-simd.mjs';
const rapierSimdDigest = '6831f5e4b55a1e682b3f395b1f1308e607ada69d4da62006681eb7260f3eeec9';

export function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Verifies the installed SDK WASM, CLI, lockfile & Rapier SIMD digests inside `node_modules/@forgeax/engine` offline. */
export function verifyInstalledSdk(root = project) {
  const localSdkRoot = resolve(root, 'node_modules/@forgeax/engine');
  const installed = JSON.parse(readFileSync(resolve(localSdkRoot, 'package.json'), 'utf8'));
  const expectedVersion = `0.0.0-dev.${engineSha.slice(0, 12)}`;
  if (installed.name !== '@forgeax/engine' || installed.version !== expectedVersion) {
    throw new Error(`Installed ForgeaX package does not identify pinned commit ${engineSha}`);
  }
  const wasmDigests: Record<string, string> = {};
  for (const [path, expected] of Object.entries(pinnedWasm)) {
    const installedPath = `node_modules/@forgeax/${path}`;
    const digest = sha256(resolve(localSdkRoot, installedPath));
    if (digest !== expected) {
      throw new Error(`ForgeaX installed WASM SHA-256 mismatch: ${path}`);
    }
    wasmDigests[`/sdk/${installedPath}`] = digest;
  }
  if (sha256(resolve(localSdkRoot, rapierSimdPath)) !== rapierSimdDigest) {
    throw new Error('ForgeaX installed Rapier SIMD module SHA-256 mismatch');
  }
  const lock = resolve(root, 'package-lock.json');
  return {
    engineSha,
    modelingGitlink,
    installedVersion: expectedVersion,
    sdkVersion: expectedVersion,
    lockDigest: sha256(lock),
    cliIdentity: sha256(resolve(localSdkRoot, installed.bin.forgeax)),
    wasmDigests,
    sdkJsDigests: { [`/sdk/${rapierSimdPath}`]: rapierSimdDigest },
  };
}

export function verifySdk(archiveOverride?: string) {
  const requested = JSON.parse(readFileSync(resolve(project, 'package.json'), 'utf8'));
  const dependency = requested.dependencies['@forgeax/engine'];
  if (typeof dependency !== 'string' || !dependency.startsWith('file:')) {
    throw new Error('ForgeaX SDK requires the fixed local file: dependency');
  }
  const sdkPath = archiveOverride ?? resolve(project, dependency.slice(5));
  const info = verifyInstalledSdk(project);
  let sdkDigest = sdkSha;
  if (archiveOverride !== undefined || existsSync(sdkPath)) {
    sdkDigest = sha256(sdkPath);
    if (sdkDigest !== sdkSha) {
      throw new Error(`ForgeaX SDK SHA-256 mismatch: expected ${sdkSha}, found ${sdkDigest}`);
    }
    const lock = resolve(project, 'package-lock.json');
    const locked = JSON.parse(readFileSync(lock, 'utf8')).packages['node_modules/@forgeax/engine'];
    const sdkIntegrity = 'sha512-' + createHash('sha512').update(readFileSync(sdkPath)).digest('base64');
    if (locked?.version !== info.sdkVersion || locked.integrity !== sdkIntegrity) {
      throw new Error('Installed ForgeaX SDK does not match the npm lock and verified archive');
    }
  }
  return {
    engineSha: info.engineSha,
    modelingGitlink: info.modelingGitlink,
    sdkDigest,
    sdkVersion: info.sdkVersion,
    lockDigest: info.lockDigest,
    cliIdentity: info.cliIdentity,
    wasmDigests: info.wasmDigests,
    sdkJsDigests: info.sdkJsDigests,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const identity = verifySdk(process.argv[2]);
  console.log(`ForgeaX ${identity.sdkVersion}: ${identity.sdkDigest}`);
}
