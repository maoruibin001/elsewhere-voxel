import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  createGameplayRuntimeHost,
  createPrairieLevelHost,
  startGameModules,
} from './game.ts';
import { ChunkPatchService } from './src/contracts/services/chunk-patch.ts';
import { LevelService } from './src/contracts/services/levels.ts';
import { RouterService } from './src/contracts/services/router.ts';
import { StoredStructureService } from './src/contracts/services/stored-structures.ts';
import { StoreService } from './src/contracts/services/world.ts';
import { initialWorldState, planWorldCommand, validateWorldState } from './world-state.mjs';

function installBrowserStorageShim() {
  const tables = new Map<string, Map<string, unknown>>([
    ['worlds', new Map()],
    ['requests', new Map()],
    ['heads', new Map()],
    ['log', new Map()],
    ['checkpoints', new Map()],
    ['episodes', new Map()],
  ]);
  const heldLocks = new Set<string>();

  function asyncReq<T>(fn: () => T) {
    const req: { result?: T; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
    queueMicrotask(() => {
      try {
        req.result = fn();
        req.onsuccess?.();
      } catch (err) {
        req.error = err;
        req.onerror?.();
      }
    });
    return req;
  }

  const fakeIdb = {
    open(_name: string, version = 2) {
      const req: {
        result?: unknown;
        error?: unknown;
        transaction?: { abort(): void };
        onupgradeneeded?: () => void;
        onsuccess?: () => void;
        onerror?: () => void;
        onblocked?: () => void;
      } = {};
      const db = {
        version,
        objectStoreNames: {
          contains: (s: string) => tables.has(s),
        },
        createObjectStore(s: string) {
          if (!tables.has(s)) tables.set(s, new Map());
        },
        transaction(storeNames: string | string[], _mode = 'readonly') {
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          for (const n of names) if (!tables.has(n)) tables.set(n, new Map());
          let aborted = false;
          const tx = {
            error: null as unknown,
            oncomplete: undefined as (() => void) | undefined,
            onabort: undefined as (() => void) | undefined,
            onerror: undefined as (() => void) | undefined,
            abort() {
              aborted = true;
              queueMicrotask(() => tx.onabort?.());
            },
            objectStore(name: string) {
              const tbl = tables.get(name)!;
              const encodeKey = (k: unknown) => JSON.stringify(k);
              return {
                get: (k: unknown) => asyncReq(() => structuredClone(tbl.get(encodeKey(k)))),
                getKey: (k: unknown) => asyncReq(() => (tbl.has(encodeKey(k)) ? k : undefined)),
                count: () => asyncReq(() => tbl.size),
                getAll: () => asyncReq(() => [...tbl.values()].map((v) => structuredClone(v))),
                getAllKeys: () => asyncReq(() => [...tbl.keys()].map((k) => JSON.parse(k))),
                put: (v: unknown, k: unknown) => asyncReq(() => {
                  tbl.set(encodeKey(k), structuredClone(v));
                  return k;
                }),
                add: (v: unknown, k: unknown) => asyncReq(() => {
                  const ek = encodeKey(k);
                  if (tbl.has(ek)) throw new DOMException('Key exists', 'ConstraintError');
                  tbl.set(ek, structuredClone(v));
                  return k;
                }),
                delete: (k: unknown) => asyncReq(() => {
                  tbl.delete(encodeKey(k));
                }),
              };
            },
          };
          setTimeout(() => {
            if (!aborted) tx.oncomplete?.();
          }, 0);
          return tx;
        },
        close() {},
      };
      queueMicrotask(() => {
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  const fakeLocks = {
    async request(name: string, _opts: unknown, cb: (lock: object | null) => Promise<unknown>) {
      if (heldLocks.has(name)) return cb(null);
      heldLocks.add(name);
      try {
        return await cb({ name });
      } finally {
        heldLocks.delete(name);
      }
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: fakeIdb });
  Object.defineProperty(globalThis, 'IDBKeyRange', { configurable: true, value: { bound: (lower: unknown, upper: unknown) => ({ lower, upper }) } });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { ...(globalThis.navigator ?? {}), locks: fakeLocks },
  });
}

const dummyCaptureSource = {
  async sample() {
    throw new Error('Unused in headless unit test');
  },
};

test('P0-1 Heart-Wish (心想事成) playable slice: 创造一个小屋 -> 加层 -> 改色 -> 撤销 -> 重开续做 + 视角指代 + 变更流 + 暗色回执', async () => {
  installBrowserStorageShim();
  const runtime = await startGameModules(dummyCaptureSource, () => {});
  try {
    const host = createGameplayRuntimeHost(runtime);
    const router = runtime.read(RouterService);
    const storeService = runtime.read(StoreService);
    const slot = `p0-wish-${Date.now()}`;
    const options = { slot, initialState: initialWorldState(), validateState: validateWorldState };
    const geometry = { width: 5, depth: 5.5, floorHeight: 2.25, maxFloors: 2 };
    const player = { x: 0.125, y: 0.54, z: 6.5 };
    const anchor = { x: 0, z: 0 };

    async function commitPlan(s: Awaited<ReturnType<typeof storeService.openWorld>>, plan: { nextState: unknown; receipt: unknown }, reqId: string, fp: string) {
      const res = await s.commit({
        requestId: reqId,
        fingerprint: fp,
        expectedRevision: s.state.revision,
        nextState: plan.nextState as typeof s.state,
        receipt: plan.receipt as never,
        admittedTick: runtime.simTick + 1,
      });
      assert.equal(res.ok, true, !res.ok ? res.message : '');
      return res.ok ? res : null;
    }
    // Session 1: Create cabin -> Add floor -> Paint door blue -> Undo
    let store = await storeService.openWorld(options);
    const cmd1 = router.parseLocal('创造一个小屋');
    assert.deepEqual(cmd1, { type: 'build' });
    const p1 = planWorldCommand(store.state, cmd1, { anchor, player, houseGeometry: geometry });
    assert.equal(p1.ok, true);
    const c1 = (await commitPlan(store, p1, 'req-1', 'fp-1'))!;
    assert.ok(c1);
    assert.equal(c1.state.houses.length, 1);
    assert.equal(c1.state.houses[0].floors, 1);
    const houseId = String(('houseId' in c1.receipt ? c1.receipt.houseId : c1.state.houses[0].id) ?? c1.state.houses[0].id);
    host.recordWorldCommitInStream('entity-added', { worldId: slot, entityId: houseId }, c1.state.revision, '创造一个小屋');
    const vm1 = host.showDarkReceipt({ requestId: 'req-1', status: 'committed', observation: { state: 'observed', frameId: 1 } }, {
      routeLabel: '真实模型/快道对齐', latencyMs: 12.4, worldRevision: c1.state.revision,
    });
    assert.equal(vm1?.theme, 'dark');
    assert.ok(vm1?.stagesCompleted.includes('observed'));

    // Add floor
    const cmd2 = router.parseLocal('给刚才那间再加一层');
    assert.deepEqual(cmd2, { type: 'add-floor' });
    const p2 = planWorldCommand(store.state, cmd2, { anchor, player, houseGeometry: geometry });
    const c2 = (await commitPlan(store, p2, 'req-2', 'fp-2'))!;
    assert.ok(c2);
    assert.equal(c2.state.houses[0].floors, 2);
    host.recordWorldCommitInStream('entity-updated', { worldId: slot, entityId: houseId }, c2.state.revision, '再加一层');

    // Paint door blue
    const cmd3 = router.parseLocal('把门改成蓝色');
    assert.deepEqual(cmd3, { type: 'paint-door', color: '#315ebf' });
    const p3 = planWorldCommand(store.state, cmd3, { anchor, player, houseGeometry: geometry });
    const c3 = (await commitPlan(store, p3, 'req-3', 'fp-3'))!;
    assert.ok(c3);
    assert.equal(c3.state.houses[0].doorColor, '#315ebf');
    host.recordWorldCommitInStream('entity-updated', { worldId: slot, entityId: houseId }, c3.state.revision, '把门改成蓝色');

    // Undo paint-door
    const cmd4 = router.parseLocal('撤销刚才的操作');
    assert.deepEqual(cmd4, { type: 'undo' });
    const p4 = planWorldCommand(store.state, cmd4, { anchor, player, houseGeometry: geometry });
    const c4 = (await commitPlan(store, p4, 'req-4', 'fp-4'))!;
    assert.ok(c4);
    assert.notEqual(c4.state.houses[0].doorColor, '#315ebf');
    assert.equal(c4.state.houses[0].floors, 2);
    host.recordWorldUndoInStream(c3.state.revision, c4.state.revision, [{ worldId: slot, entityId: houseId }]);

    // View-relative spatial selection (`QS-03` 7,200-tick token)
    const sel = host.resolveViewSelection('front', [0.125, 1.65, 6.5], 0, 0, store.state.revision, [{
      ref: { worldId: slot, entityId: houseId },
      name: '小屋 1',
      aliases: ['小屋'],
      role: '小屋',
      boundsMeters: { min: [-2.5, 0, -2.75], max: [2.5, 4.5, 2.75] },
    }]);
    assert.equal(sel.status, 'selected');
    if (sel.status === 'selected') {
      assert.equal(sel.expiresAtTick - sel.issuedAtTick, 7200);
    }

    // Multi-client change stream poll (`QS-04`)
    const polled = host.changeStream.poll(null, 16);
    assert.equal(polled.status, 'ok');
    if (polled.status === 'ok') {
      assert.ok(polled.events.some((e) => e.kind === 'undo-reverted'));
    }

    // Close & Reopen world store (`重开续做`)
    await store.close();
    store = await storeService.openWorld(options);
    assert.equal(store.state.houses.length, 1);
    assert.equal(store.state.houses[0].floors, 2);
    const cmd5 = router.parseLocal('把门刷成绿色');
    const p5 = planWorldCommand(store.state, cmd5, { anchor, player, houseGeometry: geometry });
    const c5 = (await commitPlan(store, p5, 'req-5', 'fp-5'))!;
    assert.ok(c5);
    assert.equal(c5.state.houses[0].doorColor, '#307e57');
    await store.close();
  } finally {
    runtime.dispose();
  }
});

test('P0-2 Level Switcher enters Arena & Robocraft from main game entry and completes full player loops', async () => {
  installBrowserStorageShim();
  const runtime = await startGameModules(dummyCaptureSource, () => {});
  try {
    const host = createGameplayRuntimeHost(runtime);
    const levels = runtime.read(LevelService);
    const stores = runtime.read(StoreService);
    const structures = runtime.read(StoredStructureService);
    const chunkPatchId = ChunkPatchService.id;
    const slot = 'prairie';
    const defaults = { slot, initialState: initialWorldState(), validateState: validateWorldState };
    const initialStore = await stores.openWorld(defaults);
    const head = await stores.head(slot);
    await initialStore.close();
    assert.ok(head);
    const levelHost = createPrairieLevelHost(levels, stores, structures, defaults, head, chunkPatchId)!;
    assert.ok(levelHost);

    const levelIds = new Set(levelHost.choices.map((c) => c.selection.id));
    for (const expected of ['prairie', 'combat-arena', 'robocraft-proving-ground', 'red-cliff', 'flood-lab', 'flood-town']) {
      assert.ok(levelIds.has(expected), `Missing level in selector: ${expected}`);
    }

    // 1. Enter Combat Arena (`combat-arena@1 / A`)
    const arenaPrepared = await levelHost.prepare({ id: 'combat-arena', revision: 1, slotId: 'A' });
    assert.equal(arenaPrepared.state.levelBase?.id, 'combat-arena');
    await arenaPrepared.store.close();
    levelHost.session.cancel(arenaPrepared.candidate);

    host.onLevelActivated('combat-arena', 'A', 1, 0);
    host.arenaSetLocomotion('track');
    host.syncPlayerTick({ x: 0, y: 1, z: 0 }, 0);
    host.arenaPushCrate(0, 0);
    const initialArena = host.readArenaHud();
    assert.ok(initialArena.targets.length > 0);
    for (const t of initialArena.targets) {
      host.arenaAttackTarget(t.targetId, 600);
      host.arenaAttackTarget(t.targetId, 600);
    }
    const wonArena = host.readArenaHud();
    assert.equal(wonArena.victory, 'blue-victory');
    const arenaActors = host.buildVisualActors();
    assert.ok(arenaActors.some((a) => a.id === 'arena-crate'));
    const restarted = host.arenaRestartMatch();
    assert.ok(restarted.resetCount >= 1);
    assert.equal(host.readArenaHud().victory, 'ongoing');

    // 2. Enter Robocraft Proving Ground (`robocraft-proving-ground@1 / A`)
    const rcPrepared = await levelHost.prepare({ id: 'robocraft-proving-ground', revision: 1, slotId: 'A' });
    assert.equal(rcPrepared.state.levelBase?.id, 'robocraft-proving-ground');
    await rcPrepared.store.close();
    levelHost.session.cancel(rcPrepared.candidate);

    host.onLevelActivated('robocraft-proving-ground', 'A', 1, 0);
    const airPreset = host.readRobocraftHud().presets[2]?.presetId ?? 'scout-buggy';
    host.robocraftSelectPreset(airPreset);
    assert.equal(host.robocraftBoard().ok, true);
    for (let i = 0; i < 20; i++) {
      runtime.advanceFrame(1000 / 60);
      host.robocraftDriveStep(1, 0.1, 0.8);
    }
    const beforeHit = host.readRobocraftHud();
    assert.equal(beforeHit.prefabCount, 34);
    assert.equal(beforeHit.validation?.valid, true);
    assert.ok((beforeHit.vehicle?.groundEffectFactor ?? 0) >= 1.0);

    const rotorPart = beforeHit.vehicle!.activePartIds.find((id) => id.includes('rotor') || id.includes('thruster') || id.includes('vtol'))
      ?? beforeHit.vehicle!.activePartIds[beforeHit.vehicle!.activePartIds.length - 1]!;
    const dmg = host.robocraftImpactPart(rotorPart, 2000);
    assert.ok(dmg);
    assert.ok(dmg.destroyedPartIds.length > 0);
    const rcVisuals = host.buildVisualActors();
    assert.ok(rcVisuals.length > 0);
  } finally {
    runtime.dispose();
  }
});

test('P0-3 & P0-4 Mechanics/Dynamics in main loop + Real Decodable WB-08 WebM + 60-frame 8-Channel Live WebDataset', async () => {
  installBrowserStorageShim();
  const runtime = await startGameModules(dummyCaptureSource, () => {});
  const host = createGameplayRuntimeHost(runtime);
  try {
    assert.deepEqual(host.buildVisualActors(), []);
    assert.deepEqual(host.behavior.listBehaviors(), []);
    assert.equal(host.dynamics.readRibbonPool('prairie-ribbon'), null);
    assert.equal(host.prepareMechanicsDemo('gravel-court', 'A'), undefined);
    const mechanics = await host.prepareMechanicsDemo('gravel-court', 'mechanics-demo');
    assert.ok(mechanics);
    assert.ok(host.buildMechanicsActors(mechanics).some(actor => actor.id === 'beh-gate'));
    host.adoptMechanicsDemo(mechanics);
    host.onLevelActivated('gravel-court', 'mechanics-demo', 1, 0);

    host.pluckRibbonWave(0.9);
    host.fireSeekingParticles();
    for (let i = 0; i < 65; i++) {
      runtime.advanceFrame(1000 / 60);
      host.advanceMechanicsDemo({ x: 0.125, y: 0.54, z: 2.0 });
    }
    host.recallParticles(1);
    host.extinguishBeaconEmitter();
    host.applyCustomScript('pos = 42');
    runtime.advanceFrame(1000 / 60);
    host.advanceMechanicsDemo({ x: 0.125, y: 0.54, z: 2.0 });
    const mech = host.readMechanicsHud();
    assert.ok(mech.recentRuleActivations.some((r) => r.ruleId === 'beacon-pulse-rule'));
    assert.ok((mech.dynamics.emitter?.afterglowTicksRemaining ?? 0) > 0);
    const faulted = mech.behaviors.find((b) => b.id === 'player-custom-script');
    assert.equal(faulted?.status, 'faulted');
    const runningCount = mech.behaviors.filter((b) => b.status === 'running').length;
    assert.ok(runningCount >= 3);

    // WB-08 archive real decodable WebM + JSONL into acceptance/parity/AC-WB-08/voxel/
    host.onLevelActivated('flood-town', 'A', 1, 0);
    assert.deepEqual(host.buildVisualActors(), []);
    assert.equal(host.hasMechanicsDemo(), false);
    assert.throws(() => mechanics.clock.stepTo(mechanics.clock.simTick + 1), /disposed/);
    assert.equal(host.dynamics.readRibbonPool('prairie-ribbon'), null);
    host.webStartRecording();
    host.webSaveCheckpoint('A');
    for (let i = 0; i < 90; i++) runtime.advanceFrame(1000 / 60);
    host.webApplyPreset('storm');
    host.webSaveCheckpoint('B');
    for (let i = 0; i < 90; i++) runtime.advanceFrame(1000 / 60);
    host.webRestoreCheckpoint('A');
    host.webApplyPreset('build-levee');
    for (let i = 0; i < 120; i++) runtime.advanceFrame(1000 / 60);
    const wbRec = host.webStopRecording();

    const wbDir = resolve('acceptance/parity/AC-WB-08/voxel');
    mkdirSync(wbDir, { recursive: true });
    const webmFile = join(wbDir, 'hud-free-flood-town-ab.webm');
    const jsonlFile = join(wbDir, 'hud-free-flood-town-ab.jsonl');
    writeFileSync(webmFile, wbRec.webmHeaderBytes);
    writeFileSync(jsonlFile, wbRec.jsonlLines.join('\n') + '\n', 'utf8');

    const ffprobeOut = JSON.parse(execFileSync('/opt/homebrew/bin/ffprobe', [
      '-v', 'error', '-count_frames', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,nb_read_frames:format=duration',
      '-of', 'json', webmFile,
    ], { encoding: 'utf8' }));
    assert.equal(ffprobeOut.streams[0].codec_name, 'vp8');
    assert.ok(Number(ffprobeOut.streams[0].nb_read_frames) >= 145);

    // Live 8-channel short recording (60 frames, exact same pipeline as 1280x720)
    const w = 320, h = 180, px = w * h;
    const liveSession = host.openEightChannelRecording('short-align-check', w, h);
    for (let f = 0; f < 60; f++) {
      const simTick = 1000 + f * 2;
      const rgb = new Uint8Array(px * 4);
      rgb[0] = f & 0xff;
      const ok = liveSession.ingestFrame({
        frameIndex: f,
        simTick,
        worldRevision: 3,
        stateDigestHex: `rev3-tick${simTick}`,
        rgbRgba: rgb,
        depthMeters: new Float32Array(px),
        normalXyz: new Float32Array(px * 3),
        instanceIds: new Uint32Array(px),
        semanticIds: new Uint16Array(px),
        cameraJson: '{"fov":60}',
        actionJson: `{"simTick":${simTick}}`,
        receiptJson: '{"worldRevision":3}',
      });
      assert.equal(ok, true);
    }
    const shard = await liveSession.finalizeShard();
    const audit = host.verifyEightChannelManifest(shard.manifest);
    assert.equal(audit.ok, true);
    assert.equal(shard.manifest.frameCount, 60);
    assert.equal(shard.manifest.droppedFrames, 0);
    assert.equal(shard.manifest.usagePolicy, 'internal-evaluation-only');
    assert.equal(shard.manifest.legalReview, 'pending-D29');
  } finally {
    host.adoptMechanicsDemo();
    runtime.dispose();
  }
});
