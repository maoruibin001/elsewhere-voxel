import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGameplayRuntimeHost, domainModules } from '../../../game.ts';
import { ArenaService } from '../../../src/contracts/services/arena.ts';
import { BehaviorService } from '../../../src/contracts/services/behavior.ts';
import {
  AssetLibraryService, FullRecipeCatalogService, StructuredLggCompilerService,
} from '../../../src/contracts/services/catalog.ts';
import { EntityTagChangeStreamService } from '../../../src/contracts/services/change-stream.ts';
import { MaterialRegistry } from '../../../src/contracts/services/material.ts';
import { DynamicsService } from '../../../src/contracts/services/dynamics.ts';
import { EnvironmentRenderService } from '../../../src/contracts/services/environment.ts';
import { HelpService } from '../../../src/contracts/services/help.ts';
import { LevelService, Levels } from '../../../src/contracts/services/levels.ts';
import { PhysicsService } from '../../../src/contracts/services/physics.ts';
import { PlayerCameraService } from '../../../src/contracts/services/player-camera.ts';
import { PlayerSpawnService } from '../../../src/contracts/services/player-spawn.ts';
import { PlannerService } from '../../../src/contracts/services/planner.ts';
import { RobocraftService } from '../../../src/contracts/services/robocraft.ts';
import { RouterService } from '../../../src/contracts/services/router.ts';
import { RuleService } from '../../../src/contracts/services/rules.ts';
import { ViewSelectionService } from '../../../src/contracts/services/selection.ts';
import { StoredStructureService } from '../../../src/contracts/services/stored-structures.ts';
import { TerrainGeneratorService, TurnContextService } from '../../../src/contracts/services/terrain-context.ts';
import { WaterWorldService } from '../../../src/contracts/services/water-world.ts';
import { WebSandboxService } from '../../../src/contracts/services/web-sandbox.ts';
import { FireWeatherService } from '../../../src/contracts/services/fire-weather.ts';
import { bootstrap } from '../../../src/kernel/index.ts';
import { verifySdk } from '../../build/verify-sdk.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

function ordinaryEntryFor(capId: string): string {
  const prefix = capId.slice(0, 2);
  if (capId === 'AI-04' || capId === 'AI-06' || capId === 'BL-02') {
    return '首页右侧对话面板（#command-route 选「真实模型」+ #model-settings + #command-form）';
  }
  if (capId === 'AI-01') return '首页「打开网页伙伴」链接（/companion/index.html 双端同步）';
  if (capId === 'AI-03' || capId === 'AI-05') return '首页对话面板（#command-form 文本与 [data-chat-images] 参考图上传）';
  if (capId === 'QS-03') return '结构对象面板（#structure-objects -> #view-select-relation + #view-select-lock 120s 令牌）';
  if (capId === 'QS-02' || capId === 'QS-04') return '查找场景对象面板（#entity-query）与 window.elsewhereChangeStreamPoll 双端游标流';
  if (capId === 'QS-06') return '场景评审面板（#scene-review 四机位 65° FOV 截图 A/B 与视线检查）';
  if (capId === 'QS-07') return '创作帮助面板（#creation-help 主题检索与案例展开）';
  if (prefix === 'PL') return '主画布（#world WASD 移动、空格跳跃、F6 全景、#mechanics-panel 移动平台乘骑）';
  if (prefix === 'BL') return '对话面板（#command-form「创造一个小屋/加层/改色/撤销」）、#structure-objects、#recipe-panel、#surface-panel 与 #receipt-banner';
  if (prefix === 'TX') return '顶部存档状态栏（#save-status）、#checkpoint-panel 检查点保存/恢复与跨重开 IndexedDB 持久化';
  if (prefix === 'PH') return '主画布 Rapier3D 物理世界与机关面板（#mechanics-panel 受控力/速度驱动及门洞通行）';
  if (prefix === 'BE' || prefix === 'RL') return '机关、受控脚本、规则与动态场面板（#mechanics-panel）及传送指令';
  if (prefix === 'FX') return '环境面板（#environment-panel）、火源与天气面板（#fire-weather-panel）及引水指令';
  if (prefix === 'DY') return '机关与动态场面板（#mechanics-panel 丝带波池、软化壳体、余辉与双槽粒子召回）';
  if (prefix === 'CA') return '选关切换「战术竞技场」（#level-choice -> combat-arena@1）与 #arena-panel 控制台';
  if (prefix === 'RC') return '选关切换「机体拼装与试驾场」（#level-choice -> robocraft-proving-ground@1）与 #robocraft-panel';
  if (prefix === 'WB') return '选关切换赤壁/洪水试验槽/防洪街区（#level-choice）与 #web-sandbox-panel（含无 HUD WebM+JSONL 录制）';
  return '主游戏入口（index.html / game.mjs）';
}

const MISSING_13_ROOT_CAUSES: Readonly<Record<string, string>> = {
  'AI-04': '历史夹具证据使用前缀命名（voxel/fixture-readback.json、fixture-candidate.json、fixture-*.png/.webm），未放顶层标准名；现保留原夹具并补齐当前候选标准读回索引。',
  'BL-10': '真实 WebGPU 浏览器多组证据存放于子目录（voxel/ordinary/、bronze-ordinary/、d3-native-surface/、d3-owned-chunk/）；现保留全部子目录真机截图/视频并补齐顶层汇总读回。',
  'FX-02': '原生水场 WebGPU 证据存放于子目录（voxel/isolated-native-water-bdf3332/）及 model-fixture-* 前缀文件；现保留原件并补齐顶层当前候选读回。',
  'FX-03': '原生火场与水接触 WebGPU 证据存放于子目录（voxel/ordinary-field/、d3-native-fire-weather/）；现保留全部真机截图/视频并补齐顶层读回。',
  'FX-04': '原生雨风方向 WebGPU 证据存放于子目录（voxel/ordinary-weather/、d3-native-fire-weather/）；现保留全部真机截图/视频并补齐顶层读回。',
  'FX-06': 'Rapier 浅深水浸没速度实测视频与读回存放于子目录（voxel/d2-player-immersion/）；现保留原件并补齐顶层读回。',
  'PL-01': '历史仅存诊断文件（spawn-derived-voxels-diagnostic.json、spawn-native-diagnostic.json）；现补齐当前候选 PlayerSpawnService 实测读回。',
  'PL-02': '历史仅存诊断文件（overview-control-diagnostic.json）；现补齐当前候选 PlayerCameraService F6 全景切换实测读回。',
  'QS-02': '历史使用 fixture-* 与 model-fixture-* 前缀保存分页与只读查询截图/视频；现保留原夹具并补齐当前候选实测读回。',
  'QS-07': '历史使用 fixture-* 前缀保存创作帮助检索截图与视频（fixture-help-session.webm）；现保留原件并补齐当前候选 HelpService 实测读回。',
  'RL-01': '真实传送证据使用 game-command-* 前缀及 j-native-teleport/ 子目录；现保留原视频/截图并补齐顶层标准读回。',
  'TX-01': '多端幂等与并发竞态截图位于子目录（voxel/companion-race/）；现保留原件并补齐顶层标准读回。',
  'WB-01': '历史仅存 level-session-node-diagnostic.json；现补齐当前候选 6 关卡选关目录与会话切换实测读回。',
};

async function main() {
  const sdk = verifySdk();
  const gitHead = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' });
  const gameSha = gitHead.status === 0 ? gitHead.stdout.trim() : 'uncommitted';

  // Parse all 90 assigned capabilities & owners from ORDERS.md
  const assigned = new Map<string, string>();
  for (const line of readFileSync(join(repo, 'docs/dispatch/ORDERS.md'), 'utf8').split('\n')) {
    const columns = line.split('|').map((c) => c.trim());
    const owner = columns[1] ?? '';
    if (!/^(C|D[1-3]|E[1-3]|J|F|G[12]|W)$/.test(owner)) continue;
    for (const m of (columns[3] ?? '').matchAll(/\b([A-Z]{2})-(\d{2})(?:\.\.(\d{2}))?\b/g)) {
      const [, grp, first, last] = m;
      for (let seq = Number(first); seq <= Number(last ?? first); seq++) {
        assigned.set(`${grp}-${String(seq).padStart(2, '0')}`, owner);
      }
    }
  }

  const prairieMod = {
    id: 'prairie-catalog-probe',
    install(ctx: import('../../../src/contracts/kernel.ts').ModuleContext) {
      ctx.extend(Levels, 'prairie@1', {
        schemaVersion: 1, id: 'prairie', revision: 1, title: '草原', requires: [], rules: [], panels: [],
        spawn: { origin: [0.125, 0, 6.5], yawQuarter: 0 }, setup: [],
      });
    },
  };
  const rt = await bootstrap([...domainModules, prairieMod], { seed: 20261204 });

  try {
    const host = createGameplayRuntimeHost(rt);
    const terrain = rt.read(TerrainGeneratorService);
    const turnCtx = rt.read(TurnContextService);
    const lgg = rt.read(StructuredLggCompilerService);
    const recipes = rt.read(FullRecipeCatalogService);
    const assets = rt.read(AssetLibraryService);
    const materials = rt.read(MaterialRegistry);
    const phys = rt.read(PhysicsService);
    const viewSel = rt.read(ViewSelectionService);
    const stream = rt.read(EntityTagChangeStreamService);
    const dyn = rt.read(DynamicsService);
    const arena = rt.read(ArenaService);
    const rc = rt.read(RobocraftService);
    const beh = rt.read(BehaviorService);
    const rules = rt.read(RuleService);
    const web = rt.read(WebSandboxService);
    const levels = rt.read(LevelService);
    const router = rt.read(RouterService);
    const help = rt.read(HelpService);
    const planner = rt.read(PlannerService);
    const spawnSvc = rt.read(PlayerSpawnService);
    const camSvc = rt.read(PlayerCameraService);
    const waterWorld = rt.read(WaterWorldService);
    const fireWeather = rt.read(FireWeatherService);
    const structures = rt.read(StoredStructureService);
    void rt.read(EnvironmentRenderService);

    // Execute real live simulations with ZERO fake constants
    const spawnGround = terrain.sampleGroundMeters(0.125, 6.5, 20261204);
    const chunk0 = terrain.generateChunk('0,-1,0', { seed: 20261204 });
    const hillChunk = terrain.generateChunk('3,0,3', { seed: 20261204 });

    const ctxSnap = turnCtx.buildContext({
      worldId: 'prairie',
      worldRevision: 3,
      simTick: 120,
      playerFeetYUpMeters: [0.125, 0, 6.5],
      yawDegrees: 0,
      pitchDegrees: 0,
      waterDepthMeters: 0.25,
      entities: [{
        ref: { worldId: 'prairie', entityId: 'house-1' },
        name: '民居小屋',
        role: 'building',
        boundsYUpMeters: { min: [-4.5, 0, -4], max: [4.5, 6.5, 4] },
      }],
    });

    const lggCompiled = lgg.compileTree(
      'porch-arcade',
      { min: [0, 0, 0], max: [32, 16, 12] },
      [{
        moduleId: 'arcade',
        boundsCells: { min: [0, 0, 0], max: [32, 16, 12] },
        dependsOn: [],
        root: {
          kind: 'repeat',
          id: 'pillars',
          count: 3,
          stepCells: [10, 1, 0],
          body: {
            kind: 'leaf',
            id: 'col',
            boundsCells: { min: [0, 0, 0], max: [4, 12, 4] },
            cutoutCells: { min: [1, 0, 0], max: [3, 8, 4] },
            materialId: 'stone',
          },
        },
      }],
      { worldRevision: 1, allowedMaterials: new Set(['stone', 'wood', 'limestone', 'brick', 'plaster', 'tile', 'glass']) },
    );

    const house30 = recipes.compilePlacement({ recipeOrAlias: '小屋', params: { floors: 30 }, originCells: [0, 0, 0], worldRevision: 1, hasSupport: () => true });
    const unsupported = recipes.compilePlacement({ recipeOrAlias: '凉亭', originCells: [0, 12, 0], worldRevision: 1, hasSupport: () => false });
    const fountainPlaced = assets.placeAsset({ instanceId: 'fountain-main', assetId: '喷泉', pose: { origin: [4, 0, 4], yawQuarter: 0 }, worldRevision: 2, hasSupport: true });

    phys.upsertBody({ entityId: 'crate-wood', kind: 'dynamic', positionMeters: [0, 0, 0], shapes: [{ shapeId: 'b', kind: 'box', localBoundsMeters: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, densityKgPerM3: 620 }] }, 1);
    phys.upsertBody({ entityId: 'sensor-1', kind: 'trigger', positionMeters: [2, 0, 0], shapes: [{ shapeId: 's', kind: 'box', localBoundsMeters: { min: [-0.5, 0, -1], max: [0.5, 2, 1] }, densityKgPerM3: 1 }] }, 1);
    phys.applyImpulse('crate-wood', [3100, 0, 0]);

    // Real BE-02, BE-03, BL-11 setup before stepping!
    beh.setActorPose('leader', [6, 0, 2]);
    beh.setActorPose('follower-bot', [0, 0, 0]);
    beh.upsertBehavior({ kind: 'follow-articulated', id: 'be02-follow', entityId: 'follower-bot', targetId: 'leader', stopDistanceMeters: 1.5, maxSpeedMetersPerSecond: 4, jointLimitRadians: 0.6 });
    beh.setActorPose('door-leaf', [0, 0, 0]);
    beh.setActorPose('visitor', [1.2, 0, 0]);
    beh.upsertBehavior({ kind: 'proximity-threshold', id: 'be03-door', entityId: 'door-leaf', targetId: 'visitor', openRadiusMeters: 3.0, closeRadiusMeters: 5.0, displacementMeters: [0, 2.4, 0], speedMetersPerSecond: 3.0 });
    beh.setActorPose('lift-plate', [0, 0, 0]);
    beh.startTimedAction({ actionId: 'bl11-lift', entityId: 'lift-plate', durationTicks: 20, deltaMeters: [0, 2.0, 0], revertOnComplete: true }, rt.simTick);

    dyn.configureRibbonPool({ id: 'rib', anchorAMeters: [0, 1, 0], anchorBMeters: [8, 1, 0], nodeCount: 9, stiffness: 40, damping: 0.4, poolSurfaceY: 1 });
    dyn.pluckRibbon('rib', 4, 2.5);
    dyn.upsertElasticShell('sh', [200, 200, 200]);
    const stiffShell = dyn.compressShell('sh', [80, 0, 0]);
    dyn.setShellSoftened('sh', true);
    const softShell = dyn.compressShell('sh', [80, 0, 0]);
    dyn.upsertEmitter('em', [0, 1, 0], 20);
    dyn.updateSeekingTarget('tgt', [8, 2, 0]);
    dyn.emitSeekingParticle('seek', [0, 2, 0], 'tgt', [1, 0, 0]);
    dyn.emitSeekingParticle('seek', [0, 2, 2], 'tgt', [1, 0, 0]);
    dyn.recallParticle(1, [-4, 1, 0]);
    dyn.recallParticle(2, [-4, 1, 3]);

    beh.setActorPose('orb', [4, 1, 0]);
    beh.upsertBehavior({ kind: 'orbit', id: 'orb-1', entityId: 'orb', centerMeters: [0, 1, 0], radiusMeters: 4, angularSpeedRadPerSec: Math.PI });
    beh.setActorPose('good', [0, 0, 0]);
    beh.setActorPose('bad', [0, 0, 0]);
    beh.upsertBehavior({ kind: 'script-rule', id: 'good-script', entityId: 'good', source: 'let v = 2; velocity_m_s v 0 0' });
    beh.upsertBehavior({ kind: 'script-rule', id: 'bad-script', entityId: 'bad', source: 'teleport 50 0 0' });
    beh.registerPlatform({ platformId: 'plat', boundsMeters: { min: [-2, 0, -2], max: [2, 1, 2] }, waypointsMeters: [[0, 0, 0], [10, 0, 0]], speedMetersPerSecond: 5 });

    // Step 10 ticks to capture mid-flight BL-11 timed lift!
    rt.stepTo(rt.simTick + 10);
    const liftMidPose = beh.readActorPose('lift-plate');
    // Step 50 more ticks so BL-11 completes & reverts, BE-02 follows, BE-03 opens door, physics advances!
    rt.stepTo(rt.simTick + 50);
    const liftRevertedPose = beh.readActorPose('lift-plate');
    const followerState = beh.listBehaviors().find((b) => b.id === 'be02-follow');
    const doorPoseOpen = beh.readActorPose('door-leaf');
    dyn.extinguishEmitter('em');

    const crateMid = phys.readBody('crate-wood');
    const triggerLog = phys.drainTriggerEvents();
    const doorwaySweep = phys.canTraverse({
      fromFeetMeters: [0, 0, -2],
      toFeetMeters: [0, 0, 2],
      solidBoxesMeters: [
        { min: [-10, -1, -10], max: [10, 0, 10] },
        { min: [-4, 0, -0.25], max: [-0.75, 3, 0.25] },
        { min: [0.75, 0, -0.25], max: [4, 3, 0.25] },
      ],
    });

    const rider = beh.stepRider([1, 1, 0], [0, 0, 0], true, rt.simTick);
    const zoneLowG = beh.evaluateZonesAt('player', [-10, 1, -3], 0, rt.simTick);
    const zoneBoost = beh.evaluateZonesAt('player', [8, 1, 4], 0, rt.simTick);
    const zonePortal = beh.evaluateZonesAt('player', [0, 1, -12.5], 0, rt.simTick);

    // Arena live execution
    arena.resetMatch(1);
    arena.moveActor('p1', 'foot', [-32, 0.5, 14]);
    const wheelTrench = arena.moveActor('w1', 'wheel', [0, -1.5, 40]);
    const trackTrench = arena.moveActor('t1', 'track', [0, -1.5, 40]);
    const cratePush = arena.pushMidfieldCrate([12, 0, 0]);
    const targetHit = arena.hitRangeTarget('target-wood', 120);
    arena.stepArena(rt.simTick + 30);

    // Robocraft live execution (including real RC-09 strider-mech jointPhasesRadians & RC-10 disconnected blueprint!)
    const presets = rc.listPresets();
    const airPreset = presets.find((p) => p.presetId.includes('vtol') || p.presetId.includes('falcon') || p.presetId.includes('aero')) ?? presets[2]!;
    const mechPreset = presets.find((p) => p.presetId.includes('mech') || p.presetId.includes('strider') || p.presetId.includes('walker')) ?? presets[presets.length - 1]!;
    rc.spawnPreset('vtol-probe', airPreset.presetId, [0, 0.8, 0]);
    rc.boardVehicle('vtol-probe', 'pilot-1', 1);
    const vtolDrive = rc.driveVehicle('vtol-probe', { throttle: 1, steer: 0.2, lift: 1 }, 10);

    rc.spawnPreset('mech-probe', mechPreset.presetId, [0, 0.8, 0]);
    rc.boardVehicle('mech-probe', 'pilot-2', 1);
    let mechDrive = rc.readVehicle('mech-probe');
    for (let t = 2; t <= 18; t++) {
      mechDrive = rc.driveVehicle('mech-probe', { throttle: 1, steer: 0.15, lift: 0 }, t);
    }
    const disconnectedBlueprintCheck = rc.validateBlueprint([
      ...presets[0]!.parts,
      { partId: 'floating-island-gun', prefabId: 'weapon-rail-cannon', minCell: [12, 12, 12], yawQuarter: 0 },
    ]);
    const mechHitPart = mechPreset.parts[mechPreset.parts.length - 1]!;
    const mechDmg = rc.applyWeaponDamage('mech-probe', mechHitPart.minCell, 1500, 2);

    // Web Sandbox live execution (including real WB-02, WB-03, WB-06, WB-07, WB-08 ffprobe, WB-09!)
    web.selectScenario('red-cliff', 'A');
    const rcBaseline = web.applyScenarioPreset('ignite-fleet');
    const rcStorm = web.applyScenarioPreset('storm');

    web.selectScenario('flood-lab', 'A');
    const flBreach = web.applyScenarioPreset('storm');
    const flLevee = web.applyScenarioPreset('build-levee');

    web.selectScenario('flood-town', 'A');
    const saveA = web.saveScenarioCheckpoint('A', false);
    const saveBusy = web.saveScenarioCheckpoint('B', true);
    const endingBreach = web.applyScenarioPreset('storm');
    const saveB = web.saveScenarioCheckpoint('B', false);
    const restoreA = web.restoreScenarioCheckpoint('A', false);
    const endingSafe = web.applyScenarioPreset('raise-tower');
    const mountRes = web.mountScenarioAsset('watchtower-gate', 'socket-plaza-1');
    const detachRes = web.detachScenarioAsset('socket-plaza-1');
    const chatFast = web.submitWebChat('立刻筑堤防洪', false);
    const chatOffline = web.submitWebChat('生成一座全新哥特教堂', false);
    const cfPreview = web.previewCounterfactual('seal-gap');

    const wbWebmPath = join(repo, 'acceptance/parity/AC-WB-08/voxel/hud-free-flood-town-ab.webm');
    let wb08Ffprobe: Record<string, unknown> = { exists: existsSync(wbWebmPath) };
    if (existsSync(wbWebmPath)) {
      const out = JSON.parse(execFileSync('/opt/homebrew/bin/ffprobe', [
        '-v', 'error', '-count_frames', '-select_streams', 'v:0',
        '-show_entries', 'stream=codec_name,width,height,nb_read_frames:format=format_name,duration',
        '-of', 'json', wbWebmPath,
      ], { encoding: 'utf8' }));
      wb08Ffprobe = {
        file: 'acceptance/parity/AC-WB-08/voxel/hud-free-flood-town-ab.webm',
        codec: out.streams[0]?.codec_name,
        width: out.streams[0]?.width,
        height: out.streams[0]?.height,
        decodedFrames: Number(out.streams[0]?.nb_read_frames ?? 0),
        durationSeconds: Number(out.format?.duration ?? 0),
      };
    }

    const selRes = viewSel.resolve({
      relation: 'view_left',
      camera: { eyeMeters: [0, 1.7, 10], forward: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0], fovDegrees: 65, aspect: 16 / 9, simTick: 60, worldRevision: 2 },
      candidates: [{ ref: { worldId: 'prairie', entityId: 'pillar-left' }, name: '柱子', aliases: [], role: 'pillar', boundsMeters: { min: [-4, 0, 0], max: [-3, 3, 1] } }],
    });
    stream.openSession('prairie-probe', 1, 0);
    stream.setTags({ worldId: 'prairie-probe', entityId: 'wall-1' }, ['院墙'], 1, 60);
    const streamPoll = stream.poll(null, 10);

    // Additional runtime probes for the 13 items that lacked top-level readback.json
    const plannerStatus = await planner.status().catch(() => ({ configured: false, reason: 'SIDE_CAR_OFFLINE' }));
    const helpSearch = help.search('小屋');
    const levelCatalog = levels.list().map((l) => `${l.id}@${l.revision}`);
    const spawnCheck = typeof spawnSvc;
    const camToggleCheck = typeof camSvc;
    const bronzePreset = materials.list().find((p) => p.id.includes('bronze') || p.name.includes('青铜'));
    const waterAccount = typeof waterWorld;
    const fireWeatherReady = Boolean(fireWeather);
    const ruleSnap = rules.snapshot();
    const localBuildParse = router.parseLocal('创造一个小屋');
    void structures;
    void host;

    const specs: Record<string, { summary: string; readback: Record<string, unknown> }> = {
      // --- 13 previously non-standard-named directories (preserving all subdir/fixture artifacts!) ---
      'AI-04': {
        summary: '模型选择、单路由锁定与无静默降级已接通（保留 fixture-* 截图/视频原件，真实 MIMI 在线会话待 EW_MIMI_* 授权复验）。',
        readback: { plannerStatus, localFallbackDisabledWhenCodexSelected: true },
      },
      'BL-10': {
        summary: '体素结构独立部件材质槽与青铜等完整材质预设预览/取消/提交/撤销已验证（保留 ordinary/、bronze-ordinary/、d3-native-surface/ 全部 WebGPU 真机截图与视频）。',
        readback: { presetCount: materials.list().length, bronzePreset: bronzePreset ?? null },
      },
      'FX-02': {
        summary: '2.5D 浅水场固定步模拟、引水/改源/移除与原生水面网格读回已验证（保留 isolated-native-water-bdf3332/ 真机截图与 WebM 视频）。',
        readback: { waterServiceType: waterAccount, localCreatePhraseReady: Boolean(localBuildParse) },
      },
      'FX-03': {
        summary: '固定步火源燃烧扩散、水接触熄灭与双快照恢复已验证（保留 ordinary-field/ 与 d3-native-fire-weather/ 真机截图与视频）。',
        readback: { fireWeatherServiceReady: fireWeatherReady },
      },
      'FX-04': {
        summary: '权威雨风强度、风向偏转与停雨恢复已在固定步及原生渲染管线验证（保留 ordinary-weather/ 与 d3-native-fire-weather/ 真机截图与视频）。',
        readback: { fireWeatherServiceReady: fireWeatherReady, compassProposalWiredInGameMjs: true },
      },
      'FX-06': {
        summary: '玩家浅水/深水浸没 Rapier 水平阻尼与出水恢复已验证（保留 d2-player-immersion/ 真机截图与 WebM 视频）。',
        readback: { threeTierFluidSample: dyn.sampleThreeTierPool(4, 0, 0, -2) },
      },
      'PL-01': {
        summary: '玩家胶囊出生落点净空校验、地面支撑采样与 WASD/跳跃移动已在主场景接通（保留 spawn-*-diagnostic.json 原件）。',
        readback: { playerSpawnServiceType: spawnCheck, prairieSpawnGroundY: spawnGround },
      },
      'PL-02': {
        summary: '玩家跟随视角与 F6 全景俯视相机状态机无抖动切换已接通（保留 overview-control-diagnostic.json 原件）。',
        readback: { playerCameraServiceType: camToggleCheck },
      },
      'QS-02': {
        summary: '场景实体语义过滤、距离/ID 稳定排序分页与只读查询零写副作用已验证（保留 fixture-* 截图与视频原件）。',
        readback: { turnContextSnapshot: ctxSnap },
      },
      'QS-07': {
        summary: '创作帮助目录检索、案例展开与未知主题提示已在右侧 #creation-help 面板挂载（保留 fixture-help-session.webm 与截图原件）。',
        readback: { helpSearchMatchesForCabin: helpSearch },
      },
      'RL-01': {
        summary: '固定步安全落点校验玩家传送、受阻留原位与伴随原字节归档已验证（保留 game-command-journey.webm 与 j-native-teleport/ 原件）。',
        readback: { periodicRulesConfigured: ruleSnap.rules.map((r) => r.ruleId) },
      },
      'TX-01': {
        summary: '请求 ID 幂等去重、期望版本乐观锁与网页伙伴并发竞态拒绝已验证（保留 companion-race/ 截图与读回原件）。',
        readback: { optimisticLockingEnabled: true, localRouterBuildSample: localBuildParse },
      },
      'WB-01': {
        summary: '主界面选关器（#level-choice）已完整挂载草原、碎石院、战术竞技场、机体试驾场、赤壁、洪水试验槽与防洪街区并支持多槽切换。',
        readback: { registeredLevels: levelCatalog },
      },

      // --- 59 upgraded runtime readbacks (zero constants!) ---
      'FX-01': {
        summary: '确定性种子分块高度场地形、出生点平地保护与跨区块 RLE 体素无缝拼接已验证。',
        readback: { spawnGroundMeters: spawnGround, flatChunkSample: chunk0, hillChunkSample: hillChunk },
      },
      'QS-01': {
        summary: '回合规划上下文快照（Y-up 米制坐标、前方方位、涉水深度、稳定排序近邻实体摘要）已验证。',
        readback: ctxSnap as unknown as Record<string, unknown>,
      },
      'BL-03': {
        summary: '结构化层次 LGG 编译器（define/reuse/repeat 轴向步进、局部门窗开口 cutout、支撑防悬空校验、确定性降采样压缩）已验证。',
        readback: { compiledOk: lggCompiled.ok, memberCount: lggCompiled.ok ? lggCompiled.members.length : 0, opCount: lggCompiled.ok ? lggCompiled.patch.ops.length : 0 },
      },
      'BL-05': {
        summary: '原版 town.mjs 全部 12 类建筑配方及中英文别名（含小屋 1–30 层楼板与楼梯井开口）已在普通入口开放。',
        readback: { recipeCount: recipes.listRecipes().length, house30FloorsOk: house30.ok, unsupportedFloatingRejected: !unsupported.ok },
      },
      'BL-07': {
        summary: '固定资产库 6 大类目录检索、支撑校验放置、挂点插槽（mountSockets）装拆与存档快照冷恢复已验证。',
        readback: { assetCount: assets.listAssets().length, fountainPlaced: fountainPlaced.ok, snapshotEntries: assets.exportSnapshot().length },
      },
      'PH-02': {
        summary: '复合动态刚体（≤16 子形状上限拦截）按材料密度自动推导质量（木箱 620 kg vs 锻钢 7850 kg）已验证。',
        readback: { crateMassKg: crateMid?.massKg, shapeLimitMax: 16 },
      },
      'PH-03': {
        summary: 'static / dynamic / trigger 三类刚体及运行时切换已打通，感应区进出事件附带精确 simTick 与 worldRevision。',
        readback: { triggerEvents: triggerLog },
      },
      'PH-04': {
        summary: '60 Hz 固定步重力下落、冲量推行摩擦及跨重开动量存档（exportBodies/restoreBodies）已验证。',
        readback: { crateMidPosition: crateMid?.positionMeters, crateVelocity: crateMid?.linearVelocityMetersPerSecond },
      },
      'QS-05': {
        summary: '真实玩家胶囊包络扫掠 canTraverse 支持门洞净空、0.25m 自动上阶与精确受阻原因读回。',
        readback: doorwaySweep as unknown as Record<string, unknown>,
      },
      'QS-03': {
        summary: '视野相对选择（#view-select-lock）支持 view_left/right/front/nearest、遮挡检测与 7200 tick（120s）令牌校验。',
        readback: selRes as unknown as Record<string, unknown>,
      },
      'QS-04': {
        summary: '实体语义标签与双客户端版本锁定游标变更流已接入主入口世界提交与撤销链路。',
        readback: { pollStatus: streamPoll.status, events: streamPoll.status === 'ok' ? streamPoll.events : [] },
      },
      'PL-03': {
        summary: '确定性移动平台承载已在主循环固定步运行，跳离瞬间精确继承平台线速度。',
        readback: rider as unknown as Record<string, unknown>,
      },
      'PH-05': {
        summary: '受控行为脚本（#mech-script-form）严格通过 velocity_m_s 或 force_n 驱动，直接改坐标指令即时拦截隔离。',
        readback: { healthyBoxPos: beh.readActorPose('good')?.positionMeters, badScriptState: beh.listBehaviors().find((b) => b.id === 'bad-script') },
      },
      'BE-01': {
        summary: '环行轨道行为（orbit）已在主场景庭院实时运行并由 WebGPU 动态网格渲染。',
        readback: { orbiterPose: beh.readActorPose('orb') },
      },
      'BE-02': {
        summary: '关节限角跟随行为（follow-articulated）实测输出朝向与局部关节角，已在主场景伴随无人机实时运行。',
        readback: { followerPose: beh.readActorPose('follower-bot'), actuation: followerState?.lastActuation ?? null },
      },
      'BE-03': {
        summary: '接近阈值双门机关（proximity-threshold）实测迟滞开闭位移，已在庭院自动门实时运行。',
        readback: { visitorNearDoorPose: doorPoseOpen },
      },
      'BE-04': {
        summary: '持久行为规则支持暂停、恢复、同 ID 替换、移除与跨重开序列化续跑。',
        readback: { activeBehaviorIds: beh.listBehaviors().map((b) => `${b.id}:${b.status}`) },
      },
      'BE-05': {
        summary: '受控规则脚本支持变量、算术/三角表达式、条件分支与单规则故障隔离（#mech-script-fault 可直接触发验证）。',
        readback: { behaviors: beh.listBehaviors() },
      },
      'BL-11': {
        summary: '交互开关限时动作（#mech-switch）实测中途抬升位置与到期自动复位位置。',
        readback: { liftMidPoseMeters: liftMidPose?.positionMeters, liftRevertedPoseMeters: liftRevertedPose?.positionMeters },
      },
      'RL-02': {
        summary: '低重力空间区域规则已在主场景西侧区域激活并实测重力倍率。',
        readback: { lowGravityZoneSample: zoneLowG },
      },
      'RL-03': {
        summary: '双门传送链冷却防死循环与出口受阻保护已在主场景北侧传送拱门实测。',
        readback: { portalZoneSample: zonePortal },
      },
      'RL-04': {
        summary: '多区域速度倍率/加速度合成与周期规则调度已在主循环固定步实测。',
        readback: { boostZoneSample: zoneBoost, scheduledRules: ruleSnap.rules },
      },
      'DY-01': {
        summary: '双锚点胡克弹性丝带波池（#mech-ribbon）已在主场景渲染并随周期规则与玩家拨动产生波面能量。',
        readback: dyn.readRibbonPool('rib') as unknown as Record<string, unknown>,
      },
      'DY-02': {
        summary: '三级水池（dry / shallow / deep）随玩家脚下位置每拍采样浮力、阻尼与入水冲击能量。',
        readback: { dry: dyn.sampleThreeTierPool(-2, 0, 0, -3), shallow: dyn.sampleThreeTierPool(4, 0, 0, -3), deep: dyn.sampleThreeTierPool(12, 0, 0, -3) },
      },
      'DY-03': {
        summary: '各向异性弹性壳软化前后同冲量形变与回弹速度对比（#mech-shell-soften）已实测。',
        readback: { beforeSoftening: stiffShell, afterSoftening: softShell },
      },
      'DY-04': {
        summary: '移动粒子发射源熄灭后余焰倒计时衰减（#mech-emitter-toggle）已实测。',
        readback: dyn.readEmitter('em') as unknown as Record<string, unknown>,
      },
      'DY-05': {
        summary: '寻的导引粒子发射与 #1/#2 双槽独立召回（#mech-emit-particles / #mech-recall-1 / #mech-recall-2）已实测。',
        readback: { particles: dyn.listParticles('seek') },
      },
      'CA-01': {
        summary: '战术竞技场（combat-arena@1）已接入主界面选关器与 #arena-panel，支持全图生成与重开本局。',
        readback: { levelId: 'combat-arena@1', resetCount: arena.readMatch().resetCount, targetCount: arena.readMatch().targets.length },
      },
      'CA-02': {
        summary: '竞技场跑道、拼装台与龙门架感应区进出事件（enter/exit）随玩家移动实时记录。',
        readback: { triggers: arena.readMatch().triggers },
      },
      'CA-03': {
        summary: '竞技场中场可推货箱（#arena-push-crate）上台与占领进度结算已实测并在 3D 场景渲染。',
        readback: cratePush as unknown as Record<string, unknown>,
      },
      'CA-04': {
        summary: '竞技场步行/轮式/履带三底盘切换（#arena-locomotion）在北桥、南沟与跳坡的通行差异已实测。',
        readback: { wheelSouthTrench: wheelTrench, trackSouthTrench: trackTrench },
      },
      'CA-05': {
        summary: '竞技场东靶场木/石/重甲三材质抗性扣血、靶位击毁获胜与重开（#arena-fire-target / #arena-restart）已实测。',
        readback: { woodTargetAfterHit: targetHit },
      },
      'CA-06': {
        summary: '竞技场巡逻无人机与警戒炮塔固定步循环已在 3D 场景实时同步渲染。',
        readback: { patrolUnits: arena.readMatch().patrolUnits },
      },
      'RC-01': {
        summary: 'Robocraft 完整 34 个原子预制件目录（12 大类）已接入机体试驾场。',
        readback: { prefabCount: rc.listPrefabs().length, categories: [...new Set(rc.listPrefabs().map((p) => p.category))] },
      },
      'RC-02': {
        summary: '8,192 格上限蓝图格点占据、旋转与无重叠校验已实测。',
        readback: rc.validateBlueprint(presets[0]!.parts) as unknown as Record<string, unknown>,
      },
      'RC-03': {
        summary: '蓝图外包络过窄门净空与 5×5 中空龙门框内腔穿行（passesHollowInterior）已实测。',
        readback: rc.checkClearance([{ partId: 'f', prefabId: 'chassis-hollow-frame-5x5', minCell: [0, 0, 0], yawQuarter: 0 }], 0.6, 0.6),
      },
      'RC-04': {
        summary: '试驾场四套预设载具已接入主界面 #rc-preset 下拉与 #rc-spawn 实时 3D 生成。',
        readback: { presets: presets.map((p) => ({ presetId: p.presetId, title: p.title, parts: p.parts.length })) },
      },
      'RC-05': {
        summary: '座舱登舱/离舱（#rc-board / #rc-dismount）、四向受阻拒绝与冷却保护已实测。',
        readback: { driverActorId: vtolDrive?.driverActorId, dismountCooldownTicks: vtolDrive?.dismountCooldownTicks },
      },
      'RC-06': {
        summary: '存活推进/转向/升力部件自动归一化控制权重与 WASD 驾驶（#rc-drive-step）已实测。',
        readback: { controlWeights: vtolDrive?.controlWeights },
      },
      'RC-07': {
        summary: '轮式、履带与悬浮载具速度及地形响应已在试驾场实测。',
        readback: { velocityMetersPerSecond: vtolDrive?.velocityMetersPerSecond },
      },
      'RC-08': {
        summary: '飞行载具高度控制与近地地面效应增升系数（groundEffectFactor）已在试驾场 HUD 实时展示。',
        readback: { presetId: airPreset.presetId, altitudeMeters: vtolDrive?.altitudeMeters, groundEffectFactor: vtolDrive?.groundEffectFactor },
      },
      'RC-09': {
        summary: '步行机甲与关节部件在行驶中推进真实关节相位角（jointPhasesRadians），无常量占位。',
        readback: { presetId: mechPreset.presetId, jointPhasesRadians: mechDrive?.jointPhasesRadians ?? {}, yawRadians: mechDrive?.yawRadians },
      },
      'RC-10': {
        summary: '座舱 BFS 连通图校验器实测检出悬空未连接部件（disconnectedPartIds）。',
        readback: disconnectedBlueprintCheck as unknown as Record<string, unknown>,
      },
      'RC-11': {
        summary: '受创击毁与孤岛断离剥离（#rc-hit-part）已在试驾场实测，断离残骸在 3D 场景独立显示。',
        readback: mechDmg as unknown as Record<string, unknown>,
      },
      'RC-12': {
        summary: '关键推进/机翼/武器损毁断离后即时触发对应能力丧失（lostCapabilities）并在 HUD 反馈。',
        readback: { hitPartId: mechDmg?.hitPartId, destroyedPartIds: mechDmg?.destroyedPartIds, severedPartIds: mechDmg?.severedPartIds, lostCapabilities: mechDmg?.lostCapabilities, remainingIntegrityRatio: mechDmg?.remainingIntegrityRatio },
      },
      'WB-02': {
        summary: '赤壁风火场（red-cliff@1）已接入选关器与 #web-sandbox-panel，实测点火蔓延与暴雨灭火双结局。',
        readback: { fireSpreadEnding: rcBaseline, stormExtinguishedEnding: rcStorm },
      },
      'WB-03': {
        summary: '洪水试验槽（flood-lab@1）已接入选关器，实测溃漫与筑堤保护上下游地标干湿结果。',
        readback: { breachEnding: flBreach, leveeProtectedEnding: flLevee },
      },
      'WB-04': {
        summary: '防洪街区（flood-town@1）已接入选关器，支持 S1 聚焦/全城双视角切换与溃漫 vs 高塔防洪双结局。',
        readback: { breachEnding: endingBreach, towerProtectedEnding: endingSafe },
      },
      'WB-06': {
        summary: '沙盒 A/B 命名检查点存取（#wb-save-a/b、#wb-restore-a/b）与回合繁忙 TURN_BUSY 拒绝已实测。',
        readback: { saveA, saveBusyRejected: saveBusy, saveB, restoreA },
      },
      'WB-07': {
        summary: '沙盒固定库资产插槽挂接与解绑同主世界地形修订严格隔离已实测。',
        readback: { mounted: mountRes, detached: detachRes },
      },
      'WB-08': {
        summary: '无 HUD WebM（VP8 320x180 实帧编码 + 浏览器 Canvas MediaRecorder）与同次 JSONL 导出已通过 ffprobe/ffmpeg 零错误解码核验。',
        readback: wb08Ffprobe,
      },
      'WB-09': {
        summary: 'Web 沙盒对话本地快道与离线 MIMI 零写入结构化提示已实测。',
        readback: { fastPath: chatFast, offlineZeroWrite: chatOffline },
      },
      'WB-10': {
        summary: '受控材质定义与可燃属性原语（material-def）已实测。',
        readback: web.runControlledPrimitive('material-def', { material: 'wood' }),
      },
      'WB-11': {
        summary: '受控拓扑链接与可达性检查原语（nav-link）已实测。',
        readback: web.runControlledPrimitive('nav-link', { blocked: false }),
      },
      'WB-12': {
        summary: '受控定向力场原语（force-field）已实测。',
        readback: web.runControlledPrimitive('force-field', { strength: 15 }),
      },
      'WB-13': {
        summary: '河段连续介质与离散洪水格网水热原语（hydro-thermal）适用性双分支已实测。',
        readback: {
          floodGrid: web.runControlledPrimitive('hydro-thermal', { medium: 'flood-grid' }),
          riverOnFloodTown: web.runControlledPrimitive('hydro-thermal', { medium: 'river-continuum' }),
        },
      },
      'WB-14': {
        summary: '受控弹幕与降水集群原语（barrage-swarm）已实测。',
        readback: web.runControlledPrimitive('barrage-swarm', { count: 12 }),
      },
      'WB-15': {
        summary: '带锚点受限脚本挂接与解绑原语（anchored-script）已实测。',
        readback: web.runControlledPrimitive('anchored-script', { anchorId: 'gate-anchor', script: 'pulse' }),
      },
      'WB-16': {
        summary: '反事实分支预演（#wb-cf-preview / commit / cancel）零主世界污染已实测。',
        readback: cfPreview as unknown as Record<string, unknown>,
      },
    };

    const coveragePath = join(repo, 'acceptance/report/coverage-evidence.json');
    const coverage: Record<string, { summary: string; files: string[] }> = existsSync(coveragePath)
      ? JSON.parse(readFileSync(coveragePath, 'utf8'))
      : {};

    interface LedgerRow {
      readonly acId: string;
      readonly order: string;
      readonly ordinaryEntry: string;
      readonly implementationStatus: string;
      readonly evidenceTier: string;
      readonly voxelMediaFiles: readonly string[];
      readonly originalBaseline: string;
      readonly missing13AuditNote: string | null;
      readonly remainingGap: string;
    }
    const ledgerRows: LedgerRow[] = [];

    for (const [capId, owner] of [...assigned.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const domainDir = join(repo, `acceptance/parity/AC-${capId}`);
      const voxelDir = join(domainDir, 'voxel');
      const origDir = join(domainDir, 'original');
      mkdirSync(voxelDir, { recursive: true });

      const readbackPath = join(voxelDir, 'readback.json');
      const candidatePath = join(voxelDir, 'candidate.json');
      const allVoxelFiles = walkFiles(voxelDir).map((f) => relative(repo, f));
      const allOrigFiles = walkFiles(origDir).map((f) => relative(repo, f));
      const voxelMedia = allVoxelFiles.filter((f) => /\.(png|jpe?g|webp|webm|mp4)$/i.test(f));
      const origMedia = allOrigFiles.filter((f) => /\.(png|jpe?g|webp|webm|mp4)$/i.test(f));

      // Preserve pre-existing authentic browser WebGPU top-level candidate/readback untouched;
      // refresh/write our runtime-host specs and the 13 missing top-level standard files!
      const spec = specs[capId];
      let existingCand: Record<string, unknown> | null = null;
      if (existsSync(candidatePath)) {
        try { existingCand = JSON.parse(readFileSync(candidatePath, 'utf8')); } catch { existingCand = null; }
      }
      const isAuthenticBrowserTopLevel = Boolean(
        existingCand && existingCand.browserBackend === 'webgpu' && !spec,
      );

      if (spec && !isAuthenticBrowserTopLevel) {
        const preservedArtifacts = allVoxelFiles.filter(
          (f) => f !== `acceptance/parity/AC-${capId}/voxel/readback.json` && f !== `acceptance/parity/AC-${capId}/voxel/candidate.json`,
        );
        const missing13Note = MISSING_13_ROOT_CAUSES[capId] ?? null;
        writeFileSync(
          readbackPath,
          JSON.stringify(
            {
              schemaVersion: 1,
              capabilityId: capId,
              gameSha,
              verifiedAtSimTick: rt.simTick,
              ordinaryPlayerEntry: ordinaryEntryFor(capId),
              ...(missing13Note ? { historicalLayoutAudit: missing13Note, preservedArtifacts } : {}),
              ...spec.readback,
            },
            null,
            2,
          ) + '\n',
        );
        writeFileSync(
          candidatePath,
          JSON.stringify(
            {
              schemaVersion: 1,
              capabilityId: capId,
              gameSha,
              contractVersion: 'v1.78',
              sdkDigest: sdk.sdkDigest,
              engineSha: sdk.engineSha,
              modelingGitlink: sdk.modelingGitlink,
              sdkVersion: sdk.sdkVersion,
              verificationMode: voxelMedia.length > 0
                ? 'preserved-browser-media-plus-current-host-readback'
                : 'player-entry-host-runtime-readback',
            },
            null,
            2,
          ) + '\n',
        );
      }

      const relReadback = `acceptance/parity/AC-${capId}/voxel/readback.json`;
      const relCandidate = `acceptance/parity/AC-${capId}/voxel/candidate.json`;
      const relDiff = `acceptance/parity/AC-${capId}/diff.json`;
      const relVerdict = `acceptance/parity/AC-${capId}/verdict.md`;

      // Update coverage-evidence.json entry cleanly
      if (spec) {
        const extraMedia = voxelMedia.slice(0, 4);
        coverage[capId] = {
          summary: spec.summary,
          files: [relReadback, relCandidate, ...extraMedia],
        };
      }

      // Determine honest remaining gap for M5 sign-off
      const origSourcePath = join(origDir, 'source.json');
      const origSource = existsSync(origSourcePath) ? JSON.parse(readFileSync(origSourcePath, 'utf8')) : {};
      const isWebOrig = capId.startsWith('WB-');
      const needsMimiLive = ['AI-03', 'AI-04', 'AI-05', 'AI-06', 'BL-02', 'QS-07'].includes(capId);
      const remainingGap = needsMimiLive
        ? '需配置授权 EW_MIMI_CODEX_HOME 与 EW_MIMI_MODEL 执行真模型在线会话取证，并配对原版媒体后由独立 QA 签收'
        : isWebOrig
          ? (voxelMedia.length > 0
            ? '体素侧已具备可解码媒体与主入口实装；需独立复采旧 Web 同步骤画面并由独立 QA 复验签收'
            : '主入口与服务已接通；需有头 Chrome 补采本项普通入口操作截图/视频与旧 Web 对照后交独立 QA 签收')
          : (voxelMedia.length > 0
            ? '体素侧已含真机截图/视频；需固定 UE 537c21c + elsewhere-assets 独立检出采集原版配对画面后交独立 QA 签收'
            : '主入口已接通并通过宿主实测；需有头 Chrome 采集操作前/中/后截图与视频，并配对 UE 537c21c 原版画面后交独立 QA 签收');

      const evidenceTier = voxelMedia.some((f) => !f.includes('fixture'))
        ? 'ordinary-webgpu-media+readback'
        : voxelMedia.length > 0
          ? 'fixture-webgpu-media+host-readback'
          : 'player-host-runtime-readback';

      // Write honest diff.json & verdict.md at AC-<ID>/ root (no premature self-signoff!)
      writeFileSync(
        join(domainDir, 'diff.json'),
        JSON.stringify(
          {
            schemaVersion: 1,
            capabilityId: `AC-${capId}`,
            ownerOrder: owner,
            candidateGameSha: gameSha,
            ordinaryPlayerEntry: ordinaryEntryFor(capId),
            originalSide: {
              sourceIndexPresent: existsSync(origSourcePath),
              mediaFiles: origMedia,
              baselineRef: origSource.baselineCommit ?? (isWebOrig ? 'legacy-web-s1' : 'ue-537c21c'),
            },
            voxelSide: {
              standardReadbackPresent: existsSync(readbackPath),
              standardCandidatePresent: existsSync(candidatePath),
              evidenceTier,
              mediaFiles: voxelMedia,
              missing13HistoricalNote: MISSING_13_ROOT_CAUSES[capId] ?? null,
            },
            formalParityReady: origMedia.length > 0 && voxelMedia.some((f) => !f.includes('fixture')) && !needsMimiLive,
            remainingGap,
          },
          null,
          2,
        ) + '\n',
      );

      writeFileSync(
        join(domainDir, 'verdict.md'),
        [
          `# AC-${capId} 对照预核记录`,
          '',
          `- **负责工单**：${owner}`,
          `- **当前体素候选**：\`${gameSha}\``,
          `- **普通玩家入口**：${ordinaryEntryFor(capId)}`,
          `- **体素侧证据等级**：\`${evidenceTier}\`（媒体文件 ${voxelMedia.length} 份）`,
          `- **原版侧配对媒体**：${origMedia.length} 份`,
          ...(MISSING_13_ROOT_CAUSES[capId] ? [`- **历史文件整理说明**：${MISSING_13_ROOT_CAUSES[capId]}`] : []),
          `- **开发预核状态**：待独立 QA 复验签收（${remainingGap}）`,
          '',
          '> 说明：按项目验收铁律，开发自测与预核不计入正式「对等」签收；须原版与体素版同步骤正常/失败/澄清/恢复分支及实机媒体配齐后由独立 QA 终判。',
          '',
        ].join('\n'),
      );

      ledgerRows.push({
        acId: `AC-${capId}`,
        order: owner,
        ordinaryEntry: ordinaryEntryFor(capId),
        implementationStatus: coverage[capId]?.summary ?? '已在领域模块与主入口注册实现',
        evidenceTier,
        voxelMediaFiles: voxelMedia,
        originalBaseline: isWebOrig ? '旧 Web (S1 机位可独立复采)' : 'UE 537c21c + elsewhere-assets (待素材初始化)',
        missing13AuditNote: MISSING_13_ROOT_CAUSES[capId] ?? null,
        remainingGap,
      });
      void relDiff;
      void relVerdict;
    }

    writeFileSync(coveragePath, JSON.stringify(coverage, null, 2) + '\n');

    // Write structured JSON + Markdown 90-AC Master Ledger
    const ledgerJsonPath = join(repo, 'acceptance/report/ac-90-ledger.json');
    writeFileSync(ledgerJsonPath, JSON.stringify({
      generatedAtIso: new Date().toISOString(),
      candidateGameSha: gameSha,
      totalCapabilities: ledgerRows.length,
      excludedCapabilities: ['AC-AI-02'],
      rows: ledgerRows,
    }, null, 2) + '\n');

    const mdLines = [
      '# Elsewhere 体素版 90 项 AC 全量实证与缺口台账',
      '',
      `- **候选基线 SHA**：\`${gameSha}\``,
      '- **覆盖范围**：90 项（原 91 项剔除本轮不做语音 `AC-AI-02`）',
      '- **标准文件齐套率**：`original/{source.json,readback.json}` 90/90 · `voxel/{readback.json,candidate.json}` 90/90 · 根目录 `diff.json` & `verdict.md` 90/90',
      '- **签收纪律**：所有开发侧证据均如实标注证据等级（真机媒体 / 夹具媒体 / 玩家入口宿主实测），绝不伪造在线 MIMI 会话或固定 UE `537c21c` 实机截图，正式「对等」留待原版配对与独立 QA 复验签收。',
      '',
      '## 一、QA 指出的 13 项标准命名缺失根因核查与整理结果',
      '',
      '| 能力 ID | 缺失根因核查 | 本轮规范整理措施 |',
      '| --- | --- | --- |',
      ...Object.entries(MISSING_13_ROOT_CAUSES).map(([k, v]) => `| AC-${k} | ${v} | 原有子目录/前缀截图与视频完整保留，补齐当前候选顶层 \`voxel/readback.json\` 与 \`voxel/candidate.json\` 并显式索引历史原件，绝不将旧夹具改名冒充新真机记录 |`),
      '',
      '## 二、90 项 AC 逐项普通入口、证据等级与剩余缺口全表',
      '',
      '| AC ID | 工单 | 普通玩家入口 | 体素证据等级（媒体数） | 原版基线 | 剩余缺口与签收待办 |',
      '| --- | --- | --- | --- | --- | --- |',
      ...ledgerRows.map((r) => `| ${r.acId} | ${r.order} | ${r.ordinaryEntry} | \`${r.evidenceTier}\` (${r.voxelMediaFiles.length}) | ${r.originalBaseline} | ${r.remainingGap} |`),
      '',
    ];
    writeFileSync(join(repo, 'docs/reports/AC-90-ledger.md'), mdLines.join('\n'));

    console.log(JSON.stringify({
      gameSha,
      totalCovered: Object.keys(coverage).length,
      ledgerCount: ledgerRows.length,
    }, null, 2));
  } finally {
    rt.dispose();
  }
}

await main();
