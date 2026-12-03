import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright';
import type { StoredWorldEpisode, StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from '../../src/contracts/stored-world-episode.ts';
import { decodePlayerTeleportEpisodeCompanion, decodeWorldEditEpisode, encodePlayerInputEpisode,
  replayStoredWorldEpisode, validatePlayerTeleportEpisodeCompanion } from '../../src/kernel/index.ts';
import type { CaptureEpisode } from '../../src/capture/internal/episode.ts';
import { decodeConstructionPresentationTrace, maxConstructionTraceBytes } from './construction-presentation-trace.ts';
import { rawMetadataLimit, rawRecordsLimit, type RawCaptureReceipt, type RawMaterialPreparationReceipt,
  type RawStructurePreparationReceipt } from '../../src/capture/raw-episode-format.ts';
import { writeRawEpisodeWebDataset } from './raw-episode-webdataset.ts';
import { serveFrozenStage, startReplayLoopback } from './replay-loopback.ts';
import type { RenderReplayHost, RenderReplayPlan } from './replay-world-render-host.ts';
import { maxPlayerProofBytes, maxPlayerStateBytes, validatePlayerKinematicEvidence } from './player-kinematic-evidence.ts';
import type { ReplayRawFrame } from '../../src/capture/replay-frame-wire.ts';
import { checkInitialStructurePreparations, checkStructurePreparationGap, structureReplayTransitions } from './replay-structure-preparation.ts';
import { structureReplayStates } from './replay-structure-surfaces.ts';
import { verifyReplaySingleLevel } from './replay-level-base.ts';
import { assertSupportedWaterReplay } from './replay-world-timeline.ts';
import { materialReplayTransitions, replayMaterialScope } from './replay-material-surfaces.ts';

declare global { interface Window { offlineWorldRender?: RenderReplayHost } }

type StageManifest = Omit<CaptureEpisode['candidate'], 'candidateId'> & {
  readonly trackedClean: boolean;
  readonly shaderDigest: string;
  readonly importMapDigest: string;
  readonly jsDigests: Readonly<Record<string, string>>;
  readonly sdkJsDigests?: Readonly<Record<string, string>>;
  readonly serverDigests: Readonly<Record<string, string>>;
};

const pinnedSdk = '070659ea57569a07f0de394e738df0b7adb740025f6c152964b20c91c0b0d27b';
const jsonl = (items: readonly unknown[]) => items.map(item => JSON.stringify(item) + '\n').join('');
const sha256 = (body: Uint8Array) => createHash('sha256').update(body).digest('hex');
const width = 1280;
const height = 720;
const maxTeleportTraceBytes = 32 * 1024 * 1024;
const uploadLimit = 4 + rawMetadataLimit + rawRecordsLimit + [4, 4, 8, 16]
  .reduce((total, value) => total + Math.ceil(width * value / 256) * 256 * height, 0);

async function verifyAsset(root: string, name: string, expected: string) {
  const path = resolve(root, name);
  if (!path.startsWith(root + sep) || !/^[a-f0-9]{64}$/.test(expected)) throw new Error(`Invalid staged resource ${name}`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw new Error(`Frozen stage digest mismatch for ${name}`);
}

function assertStableHouseSet(episode: StoredWorldEpisode) {
  const initial = new Set(episode.initialState.world.houses.map(house => house.id));
  for (const edit of episode.transactions) {
    if (!('state' in edit.payload)) continue;
    const current = new Set(edit.payload.state.houses.map(house => house.id));
    if (current.size !== initial.size || [...current].some(id => !initial.has(id))) {
      throw new Error(`This capture host requires the same stable entity set throughout, changed at tick ${edit.admittedTick}`);
    }
  }
}

async function readEvidence(path: string, limit: number) {
  const information = await stat(path);
  if (!information.isFile() || information.size < 1 || information.size > limit) throw new Error(`Invalid evidence file size: ${path}`);
  return readFile(path);
}

async function preflight(stage: string, world: string, requestedFrames?: number,
  player?: { readonly statePath: string; readonly proofPath: string }, constructionPath?: string, teleportPath?: string) {
  const manifest = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8')) as StageManifest;
  const original = await readFile(world);
  const replaySourceSha256 = sha256(original);
  const source = new Blob([original]);
  const logged = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(source);
  if (manifest.trackedClean !== true || manifest.gameSha !== logged.metadata.candidateId || manifest.sdkDigest !== pinnedSdk) {
    throw new Error('Frozen stage, recorded candidate and pinned SDK identities must agree');
  }
  if (logged.metadata.projection !== 'authoritative-world' || logged.metadata.tickRateHz !== 60) {
    throw new Error('Offline replay requires a 60 Hz authoritative world episode');
  }
  assertSupportedWaterReplay(logged);
  const materialScope = replayMaterialScope(logged);
  if (materialScope.usesMaterials && (!manifest.jsDigests['/src/contracts/services/stored-surface.js'] ||
      !manifest.jsDigests['/src/contracts/services/surface-render.js'])) {
    throw new Error('The frozen stage lacks native material contracts for the recorded durable material slots');
  }
  const { firstTick, endTick, seed, candidateId } = logged.metadata;
  const firstSampleTick = firstTick + (firstTick % 2);
  const availableFrames = Math.floor((endTick - firstSampleTick) / 2) + 1;
  const frameCount = requestedFrames ?? availableFrames;
  if (!Number.isSafeInteger(frameCount) || frameCount < 1 || frameCount > availableFrames) throw new Error(`Choose 1…${availableFrames} replay frames`);
  assertStableHouseSet(logged);
  const levelBase = verifyReplaySingleLevel(logged);
  const { sdkRoot } = JSON.parse(await readFile(join(stage, 'mounts.json'), 'utf8')) as { sdkRoot: string };
  for (const [name, digest] of Object.entries({ ...manifest.jsDigests, ...manifest.packDigests,
    '/shaders/manifest.json': manifest.shaderDigest, '/import-map.json': manifest.importMapDigest,
    '/serve.mjs': manifest.serverDigests['serve.mjs'],
  })) await verifyAsset(stage, '.' + name, digest);
  for (const [name, digest] of Object.entries({ ...manifest.wasmDigests, ...manifest.sdkJsDigests })) {
    if (!name.startsWith('/sdk/')) throw new Error('Frozen SDK asset is outside the SDK mount');
    await verifyAsset(resolve(sdkRoot), name.slice('/sdk/'.length), digest);
  }
  const replayed = await replayStoredWorldEpisode(source);
  let construction: { trace: ReturnType<typeof decodeConstructionPresentationTrace>; bytes: Uint8Array; sha256: string } | undefined;
  if (constructionPath) {
    const bytes = await readEvidence(constructionPath, maxConstructionTraceBytes);
    construction = { bytes, sha256: sha256(bytes), trace: decodeConstructionPresentationTrace(bytes, { world: logged, worldSha256: replaySourceSha256 }) };
  }
  const input = encodePlayerInputEpisode(logged.metadata, logged.playerInput);
  const planning: CaptureEpisode['planning'][number][] = [];
  const receipts: unknown[] = [];
  for (const { kind, payload, admittedTick, requestId, ...transaction } of logged.transactions) {
    const proof = transaction.planning;
    if (proof) {
      if (typeof proof.input !== 'string' || typeof proof.rawOutput !== 'string') {
        throw new Error(`Actual planner prompt or output is missing for recorded edit ${requestId}`);
      }
      planning.push({ requestId, provider: proof.route.kind, model: proof.route.model, route: JSON.stringify(proof.route),
        prompt: proof.input, output: proof.rawOutput });
    }
    receipts.push({ kind, admittedTick, requestId, receipt: 'receipt' in payload ? payload.receipt : payload.checkpoint });
  }
  let poses: Uint8Array = new Uint8Array();
  let playerProof: Uint8Array | undefined;
  let playerKinematics: ReturnType<typeof validatePlayerKinematicEvidence> | undefined;
  if (player) {
    [poses, playerProof] = await Promise.all([readEvidence(player.statePath, maxPlayerStateBytes),
      readEvidence(player.proofPath, maxPlayerProofBytes)]);
    playerKinematics = validatePlayerKinematicEvidence(poses, playerProof, { candidateId, sdkSha256: manifest.sdkDigest,
      sourceWorldSha256: replaySourceSha256, initialTick: firstTick - 1, endTick, worldRows: replayed.length });
    const finalRevision = logged.transactions.at(-1)?.worldRevision ?? logged.metadata.initialRevision;
    if (playerKinematics.finalRevision !== finalRevision) throw new Error('Player replay proof has the wrong final world revision');
  }
  const teleportProof = playerKinematics?.teleport;
  if (Boolean(teleportPath) !== Boolean(teleportProof)) {
    throw new Error('A teleport episode requires both --teleport-trace and its matching player proof');
  }
  let teleport: { trace: Awaited<ReturnType<typeof decodePlayerTeleportEpisodeCompanion>>; bytes: Uint8Array; sha256: string } | undefined;
  if (teleportPath && teleportProof) {
    const bytes = await readEvidence(teleportPath, maxTeleportTraceBytes);
    const digest = sha256(bytes);
    if (digest !== teleportProof.traceSha256) throw new Error('Teleport trace digest differs from the player proof');
    const trace = await validatePlayerTeleportEpisodeCompanion(await decodePlayerTeleportEpisodeCompanion(new Blob([bytes])), {
      world: source, poses: new Blob([new Uint8Array(poses)]),
      identity: { candidateId, sdkSha256: manifest.sdkDigest, worldId: teleportProof.worldId, sessionEpoch: teleportProof.sessionEpoch },
    });
    replayMaterialScope(logged, trace.metadata);
    teleport = { bytes, trace, sha256: digest };
  }
  const replay = {
    snapshot: Buffer.from(JSON.stringify(logged.initialState) + '\n'), inputs: new Uint8Array(await input.arrayBuffer()),
    poses, ...(playerProof ? { playerKinematicProof: playerProof } : {}), commands: jsonl(logged.transactions), receipts: jsonl(receipts),
    ...(construction ? { constructionPresentation: { bytes: construction.bytes, sha256: construction.sha256 } } : {}),
    ...(teleport ? { playerTeleportTrace: { bytes: teleport.bytes, sha256: teleport.sha256 } } : {}),
    capturedHashes: logged.hashes, replayedHashes: replayed, hashWindow: { firstInputTick: firstTick, endTick, scope: logged.metadata.projection },
  };
  const full = frameCount === availableFrames;
  const sourceId = teleport ? 't-' + sha256(Buffer.from(replaySourceSha256 + teleport.sha256)).slice(0, 24) : replaySourceSha256.slice(0, 24);
  const episodeId = `world-${sourceId}${full ? '' : '-pilot-' + frameCount}`;
  return { stage, logged, manifest, replay, replaySourceSha256, seed, candidateId, full, frameCount, firstSampleTick,
    lastSampleTick: firstSampleTick + 2 * (frameCount - 1), episodeId, planning, playerKinematics, construction, levelBase, teleport, materialScope };
}

async function bounded<T>(task: Promise<T>, milliseconds: number, context: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([task, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out ${context}`)), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

async function checkDestination(destination: string) {
  if (!(await stat(dirname(destination))).isDirectory()) throw new Error('Archive destination requires an existing parent directory');
  const exists = await lstat(destination).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return false;
  });
  if (exists) throw new Error('Archive destination already exists');
}

async function renderArchive(input: Awaited<ReturnType<typeof preflight>>, destination: string) {
  await checkDestination(destination);
  const { stage, manifest, logged, replay, replaySourceSha256, seed, candidateId, full, frameCount, firstSampleTick,
    lastSampleTick, episodeId, planning, playerKinematics, construction, levelBase, teleport, materialScope } = input;
  const [module] = (await build({ entryPoints: [join(dirname(fileURLToPath(import.meta.url)), 'replay-world-render-host.ts')],
    bundle: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent', target: 'es2023' })).outputFiles;
  const staged = await serveFrozenStage(stage);
  let transport: Awaited<ReturnType<typeof startReplayLoopback>> | undefined;
  let browser: Browser | undefined;
  let page: Page | undefined;
  try {
    transport = await startReplayLoopback({ stagePort: staged.port, browserModule: module.contents, uploadLimit });
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    page = await browser.newPage({ viewport: { width, height } });
    let pageError: Error | undefined;
    page.on('pageerror', error => { pageError ??= error; });
    await page.goto(transport.origin + '/perf/runner/browser.html', { waitUntil: 'domcontentloaded', timeout: 20_000 });
    const plan: RenderReplayPlan = { frameCount, firstSampleTick, width, height, episodeId, uploadPath: transport.uploadPath };
    const { metadata, initialState, transactions, playerInput } = logged;
    const { idMap, preRoll, initialStructurePreparationFrames } = await bounded(page.evaluate(async ({ modulePath, plan, episode, constructionTrace, teleportTrace }) => {
      const { openRenderReplay } = await import(modulePath) as typeof import('./replay-world-render-host.ts');
      const host = await openRenderReplay(plan, episode, constructionTrace, teleportTrace);
      window.offlineWorldRender = host;
      return { idMap: host.idMap, preRoll: host.preRoll, initialStructurePreparationFrames: host.initialStructurePreparationFrames };
    }, { modulePath: transport.modulePath, plan, episode: { metadata, initialState, transactions, playerInput },
      constructionTrace: construction?.trace, teleportTrace: teleport?.trace }),
    60_000, 'preparing the real renderer');
    const chrome = browser.version();
    const preRollProof = { historyVersion: preRoll.historyVersion, receipt: { ...preRoll.receipt },
      camera: { ...preRoll.camera, intrinsics: { ...preRoll.camera.intrinsics } } };
    const hasStructures = structureReplayStates(logged).length > 0;
    if (hasStructures !== Array.isArray(initialStructurePreparationFrames)) throw new Error('Missing or unexpected structure replay boot proof');
    const structureReplay = hasStructures ? { preRoll: preRoll.receipt, initialTick: metadata.firstTick - 1,
      transitions: structureReplayTransitions(logged) } : undefined;
    const materialReplay = materialScope.usesMaterials ? { preRoll: preRoll.receipt, initialTick: metadata.firstTick - 1,
      transitions: materialReplayTransitions(logged).transitions } : undefined;
    if (initialStructurePreparationFrames && structureReplay) {
      checkInitialStructurePreparations(initialStructurePreparationFrames, preRoll.receipt, structureReplay.initialTick, metadata.initialRevision);
    }
    const episode: CaptureEpisode = { episodeId, candidate: { candidateId, gameSha: manifest.gameSha,
      engineSha: manifest.engineSha, modelingGitlink: manifest.modelingGitlink, lockDigest: manifest.lockDigest,
      sdkDigest: manifest.sdkDigest, cliIdentity: manifest.cliIdentity, wasmDigests: manifest.wasmDigests,
      packDigests: manifest.packDigests, browserBackend: 'webgpu' },
      platformClass: `${process.platform}/${process.arch} Chrome ${chrome}`, source: 'game', kind: 'play', result: 'success',
      instructionCategory: 'recorded-world-edit', scene: { id: levelBase?.id ?? 'prairie', ...(levelBase ? { levelRevision: levelBase.revision } : {}),
        replaySourceSha256, renderScope: full ? 'full' : 'pilot',
        replayStart: 'durable-world-snapshot', recordedPlayerPoses: playerKinematics ? 'EWPS v1' : 'unavailable', preRoll: preRollProof,
        ...(construction ? { constructionCapture: { traceSha256: construction.sha256, profile: 'native-scene-geometry',
          presentations: construction.trace.presentations.length } } : {}),
        ...(teleport ? { teleportCapture: { traceSha256: teleport.sha256, profile: 'fixed-admit-native',
          events: teleport.trace.events.length } } : {}),
        ...(materialScope.usesMaterials ? { surfaceCapture: { profile: 'native-durable-material-slots', worldId: materialScope.worldId } } : {}),
        ...(initialStructurePreparationFrames ? { structureSurfaceIdentity: 'chunk',
          initialStructurePreparationFrames: initialStructurePreparationFrames.map(frame => ({ ...frame })) } : {}) },
      seed, profile: { width, height, fps: 30 }, tickRateHz: logged.metadata.tickRateHz, firstTick: firstSampleTick, frameCount, planning,
    };
    const activePage = page;
    const link = transport;
    const start = process.hrtime.bigint();
    let tailStructurePreparationFrames: readonly RawStructurePreparationReceipt[] = [];
    let tailMaterialPreparationFrames: readonly RawMaterialPreparationReceipt[] = [];
    let teleportAdmission: { applied: number; lastTick: number | null } | undefined;
    async function* frames(): AsyncGenerator<ReplayRawFrame> {
      let previousReceipt: RawCaptureReceipt = preRoll.receipt;
      for (let frameId = 0; frameId < frameCount; frameId++) {
        if (pageError) throw pageError;
        const tick = firstSampleTick + frameId * 2;
        let raw: ReplayRawFrame;
        try {
          raw = await bounded(link.receive(frameId, () => activePage.evaluate(async id => {
            await window.offlineWorldRender!.renderNext(id);
          }, frameId)), 30_000, `reading frame ${frameId} tick ${tick}`);
        } catch (error) { throw new Error(`Offline frame ${frameId} tick ${tick}: ${(error as Error).message}`, { cause: error }); }
        if (pageError) throw pageError;
        previousReceipt = raw.receipt;
        yield raw;
        if ((frameId + 1) % 120 === 0 || frameId + 1 === frameCount) {
          process.stderr.write(`Archived ${frameId + 1}/${frameCount} frames through tick ${tick}\n`);
        }
      }
      const final = await bounded(activePage.evaluate(async () => {
        const host = window.offlineWorldRender!;
        const result = await host.finish();
        host.close();
        delete window.offlineWorldRender;
        return result;
      }), 30_000, 'finishing the world replay');
      const finalTick = full ? logged.metadata.endTick : lastSampleTick;
      const finalRevision = logged.transactions.findLast(edit => edit.admittedTick <= finalTick)?.worldRevision ?? logged.metadata.initialRevision;
      if (final.simTick !== finalTick || final.worldRevision !== finalRevision || pageError) {
        throw pageError ?? new Error('Real renderer replay did not complete at the expected tick and durable revision');
      }
      if (teleport) {
        const included = teleport.trace.events.filter(event => event.simTick <= finalTick);
        if (final.teleports?.applied !== included.length || final.teleports.lastTick !== (included.at(-1)?.simTick ?? null)) {
          throw new Error('The renderer did not consume the expected native teleports');
        }
        teleportAdmission = final.teleports;
      }
      tailStructurePreparationFrames = final.structurePreparationFrames ?? [];
      tailMaterialPreparationFrames = final.materialPreparationFrames ?? [];
      if (tailMaterialPreparationFrames.length && !materialReplay) throw new Error('Unexpected material preparations after the final sampled tick');
      checkStructurePreparationGap(previousReceipt, lastSampleTick, undefined, finalTick, tailStructurePreparationFrames, structureReplay?.transitions,
        materialReplay && { proofs: tailMaterialPreparationFrames, transitions: materialReplay.transitions });
    }
    const index = await writeRawEpisodeWebDataset({ destination, episode, idMap, replay, frames: frames(), structureReplay, materialReplay });
    return { destination, candidateId, replaySourceSha256, firstSampleTick, lastSampleTick, frameCount: index.frameCount,
      shardCount: index.shards.length, elapsedMs: Number(process.hrtime.bigint() - start) / 1e6, chrome, scope: replay.hashWindow.scope,
      ...(hasStructures ? { tailStructurePreparationFrames } : {}),
      ...(tailMaterialPreparationFrames.length ? { tailMaterialPreparationFrames } : {}),
      ...(construction ? { constructionTraceSha256: construction.sha256 } : {}),
      ...(teleport ? { teleportTraceSha256: teleport.sha256, teleportAdmission } : {}),
      ...(playerKinematics ? { playerKinematics } : {}) };
  } finally {
    try { await browser?.close(); } finally {
      try { await transport?.close(); } finally { staged.close(); }
    }
  }
}

const [stageArg, worldArg, destination, ...p] = process.argv.slice(2);
if (!stageArg || !worldArg || !destination) {
  throw new Error('Use: node tools/batch/replay-world-to-webdataset.ts STAGE WORLD DESTINATION [--frames N] [--verify-only] [--player-state EWPS --player-proof READBACK] [--construction-trace FILE] [--teleport-trace FILE]');
}
let requestedFrames: number | undefined;
let verifyOnly = false;
let statePath: string | undefined;
let proofPath: string | undefined;
let constructionPath: string | undefined;
let teleportPath: string | undefined;
for (let index = 0; index < p.length; index++) {
  if (p[index] === '--verify-only' && !verifyOnly) verifyOnly = true;
  else if (p[index] === '--frames' && requestedFrames === undefined && /^(?:[1-9][0-9]*)$/.test(p[index + 1] ?? '')) requestedFrames = Number(p[++index]);
  else if (p[index] === '--player-state' && statePath === undefined && p[index + 1] && !p[index + 1].startsWith('--')) statePath = p[++index];
  else if (p[index] === '--player-proof' && proofPath === undefined && p[index + 1] && !p[index + 1].startsWith('--')) proofPath = p[++index];
  else if (p[index] === '--construction-trace' && constructionPath === undefined && p[index + 1] && !p[index + 1].startsWith('--')) constructionPath = resolve(p[++index]);
  else if (p[index] === '--teleport-trace' && teleportPath === undefined && p[index + 1] && !p[index + 1].startsWith('--')) teleportPath = resolve(p[++index]);
  else throw new Error(`Unexpected offline replay option ${p[index]}`);
}
if (!!statePath !== !!proofPath) throw new Error('Supply both --player-state and --player-proof for the same real world episode');
const input = await preflight(resolve(stageArg), resolve(worldArg), requestedFrames,
  statePath && proofPath ? { statePath: resolve(statePath), proofPath: resolve(proofPath) } : undefined, constructionPath, teleportPath);
const result = verifyOnly ? {
  candidateId: input.candidateId, replaySourceSha256: input.replaySourceSha256, hashesVerified: input.replay.replayedHashes.length,
  hashWindow: input.replay.hashWindow, frameCount: input.frameCount, firstSampleTick: input.firstSampleTick, lastSampleTick: input.lastSampleTick,
  ...(input.teleport ? { teleportTraceSha256: input.teleport.sha256, teleportEvents: input.teleport.trace.events.length } : {}),
  ...(input.playerKinematics ? { playerKinematics: input.playerKinematics } : {}),
  ...(input.construction ? { constructionTraceSha256: input.construction.sha256,
    constructionPresentations: input.construction.trace.presentations.length } : {}),
  ...(input.levelBase ? { levelBase: { id: input.levelBase.id, revision: input.levelBase.revision } } : {}),
} : await renderArchive(input, resolve(destination));
process.stdout.write(JSON.stringify(result) + '\n');
