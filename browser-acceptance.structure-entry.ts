import { openSceneSettings, selectCommandLane } from './browser-acceptance.model-ui.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright';
import type { StoredWorldEpisodePayload, StoredWorldEpisodeSnapshot } from './src/contracts/index.ts';
import { decodeWorldEditEpisode } from './src/kernel/index.ts';
import { decodeConstructionPresentationTrace } from './tools/batch/construction-presentation-trace.ts';

interface Observation {
  readonly revision: number;
  readonly structures: readonly string[];
  readonly structureSurfaces: number;
  readonly player: { readonly x: number; readonly y: number; readonly z: number };
  readonly inputTick: number;
  readonly frame?: { readonly frameId: number };
  readonly receipt?: { readonly type: string; readonly requestId: string; readonly structureId?: string };
}

function fixtureWall(z: number) {
  const bounds = { min: [-8, 0, z], max: [8, 8, z + 1] };
  return {
    plan: { planId: 'stone-wall', bounds, modules: [{ moduleId: 'wall', bounds, dependsOn: [] }] },
    modules: [{ moduleId: 'wall', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } }],
  };
}

function fixtureOpening() {
  const bottom = { min: [-6, 0, 0], max: [6, 8, 2] };
  const top = { min: [-6, 8, 0], max: [6, 10, 2] };
  return {
    plan: { planId: 'stone-opening', bounds: { min: [-6, 0, 0], max: [6, 10, 2] }, modules: [
      { moduleId: 'columns', bounds: bottom, dependsOn: [] },
      { moduleId: 'lintel', bounds: top, dependsOn: ['columns'] },
    ] },
    modules: [
      { moduleId: 'columns', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone',
        cutout: { min: [-4, 0, 0], max: [4, 8, 2] } } },
      { moduleId: 'lintel', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } },
    ],
  };
}

function fixtureSpawnBlock(relativeZ: number) {
  const bounds = { min: [-4, 0, relativeZ - 4], max: [4, 8, relativeZ + 4] };
  return {
    plan: { planId: 'spawn-block', bounds, modules: [{ moduleId: 'block', bounds, dependsOn: [] }] },
    modules: [{ moduleId: 'block', revision: 1, description: { kind: 'grid-box-v1', materialId: 'stone' } }],
  };
}

function observe(page: Page) {
  return page.evaluate(() => (window as unknown as { elsewhereObservation: Observation }).elsewhereObservation);
}

async function waitRevision(page: Page, revision: number) {
  await page.waitForFunction(expected => (window as unknown as { elsewhereObservation?: Observation })
    .elsewhereObservation?.revision === expected, revision, { timeout: 20_000 });
  return observe(page);
}

async function walkForward(page: Page, ticks: number) {
  await page.locator('#world').focus();
  const start = (await observe(page)).inputTick;
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(target => (window as unknown as { elsewhereObservation: Observation })
      .elsewhereObservation.inputTick >= target, start + ticks, { timeout: 10_000 });
  } finally {
    await page.keyboard.up('KeyW');
  }
  return observe(page);
}

const [stageArg, outputArg, mode] = process.argv.slice(2);
assert.ok(stageArg && outputArg && (!mode || ['--record-episode', '--record-construction-episode',
  '--with-construction', '--with-safe-spawn', '--cancel-planning'].includes(mode)),
  'Use: node browser-acceptance.structure-entry.ts STAGE OUTPUT [--record-episode | --record-construction-episode | --with-construction | --with-safe-spawn | --cancel-planning]');
const stage = resolve(stageArg), out = resolve(outputArg);
const headed = process.env.EW_ACCEPTANCE_HEADED === '1';
const identity = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(identity.trackedClean, true);
await mkdir(out, { recursive: true });

const server = spawn(process.execPath, ['serve.mjs'], {
  cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input: server.stdout! });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  const origin = 'http://127.0.0.1:' + Number(port);
  browser = await chromium.launch({ channel: 'chrome', headless: !headed });
  const chrome = browser.version();
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 }, acceptDownloads: true });
  const pageErrors: string[] = [];
  const requests: { requestId: string; input: string; accepts: string }[] = [];
  let releasePlan!: () => void;
  const heldPlan = new Promise<void>(resolve => { releasePlan = resolve; });
  let relativeSpawn = 0;
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route(origin + '/api/model-plan', async route => {
    const request = route.request().postDataJSON();
    requests.push(request);
    const routeIdentity = { kind: 'codex', provider: 'openai', model: 'local-acceptance-fixture',
      threadId: 'fixture-thread', turnId: 'fixture-turn-' + requests.length };
    let structure;
    if (request.input.includes('出生点')) structure = fixtureSpawnBlock(relativeSpawn);
    else if (request.input.includes('石门廊')) structure = fixtureOpening();
    else structure = fixtureWall(request.input.includes('不可放置') ? 26 : 0);
    const result = { kind: 'structure', ...structure };
    const rawOutput = JSON.stringify({ action: 'structure', color: null, message: null, structure,
      ...(request.accepts === 'structure-edit-v1' && { edit: null }), ...(request.query === 'allow' && { query: null }), ...(request.water && { water: null }) });
    const response = { json: { ok: true, requestId: request.requestId, route: routeIdentity, result, rawOutput } };
    if (mode === '--cancel-planning') {
      await heldPlan;
      await route.fulfill(response).catch(() => {});
    } else {
      await route.fulfill(response);
    }
  });

  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const field = page.getByRole('textbox', { name: '世界指令' });
  const send = page.getByRole('button', { name: '发送', exact: true });
  const lane = page.locator('#command-route');
  const log = page.getByRole('log');
  async function submit(input: string) {
    await field.fill(input);
    await send.click();
  }
  const blank = await waitRevision(page, 0);
  await page.getByText('世界检查点', { exact: true }).click();
  await page.getByLabel('检查点名称').fill('空地');
  await openSceneSettings(page);
  await page.getByRole('button', { name: '保存检查点', exact: true }).click();
  await page.getByText('已保存检查点「空地」。', { exact: true }).waitFor();

  async function recordEpisode() {
    const withPresentation = mode === '--record-construction-episode';
    await openSceneSettings(page);
    await page.getByText('RGB 与相机试采集', { exact: true }).click();
    await page.getByRole('button', { name: '记录 10 分钟世界与输入', exact: true }).click();
    await page.getByText('正在记录 60 Hz 键鼠输入、世界编辑和玩家运动轨迹。', { exact: true }).waitFor();
    const started = performance.now();
    await selectCommandLane(page, 'codex');
    if (withPresentation) {
      await submit('在前方建一堵可以取消的石墙');
      await page.getByText('正在逐段施工。', { exact: true }).waitFor();
      await page.getByRole('button', { name: '取消建造', exact: true }).click();
      await log.getByText('已取消建造。', { exact: true }).waitFor();
      await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#send')?.disabled);
      assert.equal((await observe(page)).revision, 0);
    }
    await submit(withPresentation ? '在前方建一个石门廊' : '在前方建一堵石墙');
    assert.deepEqual((await waitRevision(page, 1)).structures, ['structure-1']);
    await walkForward(page, 12);
    await selectCommandLane(page, 'local');
    await page.getByLabel('恢复目标').selectOption('空地');
    await openSceneSettings(page);
    await page.getByRole('button', { name: '恢复检查点', exact: true }).click();
    assert.deepEqual((await waitRevision(page, 2)).structures, []);
    await submit('撤销刚才的操作');
    assert.deepEqual((await waitRevision(page, 3)).structures, ['structure-1']);
    await submit('撤销刚才的操作');
    assert.deepEqual((await waitRevision(page, 4)).structures, []);
    await walkForward(page, 16);
    assert.deepEqual(requests.map(request => request.accepts), withPresentation ? ['structure-v1', 'structure-v1'] : ['structure-v1']);
    await page.screenshot({ path: join(out, 'recording.png') });
    console.log('Recording 36,000 normal player ticks with public structure edits from ' + identity.gameSha);
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#world-episode-start')?.disabled,
      undefined, { polling: 500, timeout: 650_000 });
    const status = await page.locator('#input-episode-status').textContent();
    if (status !== '已保存 36,000 个固定步输入与世界编辑。') {
      const fixedStepFailure = await page.evaluate(() =>
        (window as unknown as { elsewhereInputEpisodeFailure?: unknown }).elsewhereInputEpisodeFailure);
      await writeFile(join(out, 'recording-failure.json'), JSON.stringify({
        candidate: identity.gameSha, chrome, headed, status, fixedStepFailure, elapsedMs: performance.now() - started, pageErrors,
      }, null, 2) + '\n');
    }
    assert.equal(status, '已保存 36,000 个固定步输入与世界编辑。');
    const elapsedMs = performance.now() - started;
    assert.ok(elapsedMs >= 590_000 && elapsedMs < 645_000);
    const [worldDownload] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('link', { name: '下载世界和输入日志', exact: true }).click(),
    ]);
    const [playerDownload] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('link', { name: '下载玩家运动轨迹', exact: true }).click(),
    ]);
    await worldDownload.saveAs(join(out, 'world-episode.json'));
    await playerDownload.saveAs(join(out, 'player-state.ewps'));
    const source = await readFile(join(out, 'world-episode.json'));
    const episode = await decodeWorldEditEpisode<StoredWorldEpisodeSnapshot, StoredWorldEpisodePayload>(new Blob([new Uint8Array(source)]));
    const actions = episode.transactions.map(({ kind, admittedTick, requestId, worldRevision, payload }) => {
      assert.equal(kind, 'commit');
      assert.ok('receipt' in payload);
      return { admittedTick, requestId, worldRevision, type: payload.receipt.type };
    });
    assert.deepEqual(actions.map(action => action.type),
      ['build-structure', 'restore-checkpoint', 'undo-checkpoint-restore', 'undo-structure']);
    assert.equal(actions[0]?.requestId, requests.at(-1)?.requestId);
    assert.equal(episode.metadata.candidateId, identity.gameSha);
    assert.equal(episode.playerInput.samples.length, 36_000);
    assert.equal(episode.hashes.length, 36_001);
    assert.deepEqual(pageErrors, []);
    let presentation;
    if (withPresentation) {
      const [download] = await Promise.all([
        page.waitForEvent('download'), page.getByRole('link', { name: '下载施工视觉轨迹', exact: true }).click(),
      ]);
      const companionPath = join(out, 'construction-presentation.json');
      await download.saveAs(companionPath);
      const trace = decodeConstructionPresentationTrace(await readFile(companionPath), {
        world: episode, worldSha256: createHash('sha256').update(source).digest('hex'),
      });
      presentation = trace.presentations.map(({ requestId, startTick, endTick, rows, outcome }) => ({
        requestId, startTick, endTick, outcomes: outcome, ticks: rows.length, phases: [...new Set(rows.map(row => row.phase))],
      }));
      assert.deepEqual(presentation.map(run => run.outcomes.kind), ['cancelled', 'committed']);
      assert.ok(presentation.every(run => run.phases.includes('building')));
      assert.equal(presentation[1]?.requestId, actions[0]?.requestId);
    }
    await page.screenshot({ path: join(out, 'saved.png') });
    await writeFile(join(out, 'readback.json'), JSON.stringify({
      scope: 'normal world episode with real inputs, WebGPU, Rapier and IndexedDB; design returned by local HTTP fixture',
      candidate: identity.gameSha, sdkSha256: identity.sdkDigest, chrome, headed,
      elapsedMs, firstTick: episode.metadata.firstTick, endTick: episode.metadata.endTick, actions, presentation, pageErrors,
    }, null, 2) + '\n');
  }

  if (mode === '--record-episode' || mode === '--record-construction-episode') {
    await recordEpisode();
  } else if (mode === '--with-construction') {
    await verifyConstruction();
  } else if (mode === '--with-safe-spawn') {
    await verifySpawn();
  } else if (mode === '--cancel-planning') {
    await verifyPlanningCancellation();
  } else {
    await verifyStructureEntry();
  }

  async function verifySpawn() {
    const moved = await walkForward(page, 46);
    const buildAnchorZ = Math.round((moved.player.z - 6.5) / 0.25) * 0.25;
    relativeSpawn = Math.round((blank.player.z - buildAnchorZ) / 0.25);
    await selectCommandLane(page, 'codex');
    await submit('在出生点做一个平顶石台');
    await page.getByText('施工范围已显示。', { exact: true }).waitFor({ timeout: 5_000 });
    await page.keyboard.press('Escape');
    const built = await waitRevision(page, 1);
    assert.deepEqual(built.structures, ['structure-1']);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('save-status')?.textContent !== '正在打开存档');
    const status = await page.locator('#save-status').textContent();
    if (status !== '已保存 · 版本 1') {
      const failure = { candidate: identity.gameSha, status, log: await log.innerText(), moved, built, relativeSpawn, pageErrors };
      await writeFile(join(out, 'spawn-failure.json'), JSON.stringify(failure, null, 2) + '\n');
      throw new Error('Could not reopen from the occupied fixed spawn: ' + JSON.stringify(failure));
    }
    const first = await waitRevision(page, 1);
    assert.equal(first.player.x, blank.player.x);
    assert.equal(first.player.z, blank.player.z);
    assert.ok(first.player.y > 2.53 && first.player.y < 2.56, JSON.stringify(first.player));
    await page.screenshot({ path: join(out, '01-safe-reopen.png') });
    await page.reload({ waitUntil: 'domcontentloaded' });
    const second = await waitRevision(page, 1);
    assert.deepEqual(second.player, first.player);
    const rooftop = await walkForward(page, 5);
    assert.ok(rooftop.player.y > 2.48 && rooftop.player.y <= first.player.y, JSON.stringify(rooftop));
    assert.deepEqual(pageErrors, []);
    await writeFile(join(out, 'readback.json'), JSON.stringify({
      scope: 'ordinary Chrome reopen with persisted native solid at the default origin; local design fixture',
      candidate: identity.gameSha, sdkSha256: identity.sdkDigest, chrome, blank, moved, built, first, second, rooftop, pageErrors,
    }, null, 2) + '\n');
  }

  async function verifyPlanningCancellation() {
    assert.equal(await lane.inputValue(), 'codex');
    const matching = (request: { url(): string; method(): string }) =>
      request.url() === origin + '/api/model-plan' && request.method() === 'POST';
    const activeRequest = page.waitForRequest(matching);
    await submit('建一堵等待结果的石墙');
    await activeRequest;
    const networkCancel = page.waitForEvent('requestfailed', { predicate: matching, timeout: 5_000 });
    try {
      await page.getByRole('button', { name: '取消规划', exact: true }).click();
      const cancelled = await networkCancel;
      await log.getByText('已取消规划。', { exact: true }).waitFor();
      assert.equal(cancelled.failure()?.errorText, 'net::ERR_ABORTED');
      assert.equal(requests.length, 1);
      assert.equal((await observe(page)).revision, 0);
      assert.deepEqual(pageErrors, []);
      await writeFile(join(out, 'readback.json'), JSON.stringify({
        scope: 'ordinary real-model default UI cancelling an in-flight local HTTP fixture response',
        candidate: identity.gameSha, sdkSha256: identity.sdkDigest, chrome, requests,
        failure: cancelled.failure(), world: await observe(page), pageErrors,
      }, null, 2) + '\n');
    } finally {
      releasePlan();
    }
  }

  async function verifyConstruction() {
    const site = page.locator('#world');
    const controls = page.locator('#construction-controls');
    const range = page.getByText('施工范围已显示。', { exact: true });
    const building = page.getByText('正在逐段施工。', { exact: true });
    const cancelled = log.getByText('已取消建造。', { exact: true });
    async function picture(name: string) {
      return createHash('sha256').update(await site.screenshot({ path: join(out, name + '.png') })).digest('hex');
    }
    async function draft(input: string) {
      await selectCommandLane(page, 'codex');
      const started = performance.now();
      await submit(input);
      try {
        await range.waitFor({ timeout: 5_000 });
      } catch (error) {
        const details = { model: await page.locator('#model-status').textContent(),
          construction: await page.locator('#construction-status').textContent(), log: await log.innerText(),
          observation: await observe(page), input, pageErrors };
        await writeFile(join(out, 'preview-failure.json'), JSON.stringify(details, null, 2) + '\n');
        throw new Error('The ordinary game did not show its coarse preview: ' + JSON.stringify(details), { cause: error });
      }
      return performance.now() - started;
    }
    const empty = await picture('00-empty');
    const coarseMs = await draft('建一个石门廊，准备取消');
    const coarse = await picture('01-coarse');
    assert.notEqual(coarse, empty);
    await building.waitFor({ timeout: 5_000 });
    await site.waitFor({ state: 'visible' });
    await page.waitForTimeout(300);
    const growth = await picture('02-growth');
    assert.notEqual(growth, coarse);
    assert.deepEqual((await observe(page)).structures, []);
    await page.getByRole('button', { name: '取消建造', exact: true }).click();
    await cancelled.first().waitFor();
    await controls.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#send')?.disabled);
    assert.equal((await observe(page)).revision, 0);
    const afterCancel = await picture('03-cancelled');
    assert.equal(afterCancel, empty);

    await page.reload({ waitUntil: 'domcontentloaded' });
    assert.deepEqual((await waitRevision(page, 0)).structures, []);
    await draft('建一个石门廊，准备测试断网');
    await building.waitFor({ timeout: 5_000 });
    await page.context().setOffline(true);
    await cancelled.first().waitFor({ timeout: 5_000 });
    await controls.waitFor({ state: 'hidden' });
    await page.context().setOffline(false);
    const afterDisconnect = await observe(page);
    assert.equal(afterDisconnect.revision, 0);
    assert.equal(afterDisconnect.structureSurfaces, 0);

    await draft('建一个石门廊，准备跳过演出');
    const skippedAt = performance.now();
    await page.keyboard.press('Escape');
    const built = await waitRevision(page, 1);
    const skipMs = performance.now() - skippedAt;
    assert.deepEqual(built.structures, ['structure-1']);
    assert.equal(built.receipt?.requestId, requests[2]?.requestId);
    const complete = await picture('04-skipped-and-saved');
    assert.notEqual(complete, empty);
    await selectCommandLane(page, 'local');
    await submit('撤销刚才的操作');
    const undone = await waitRevision(page, 2);
    assert.deepEqual(undone.structures, []);
    assert.equal(requests.length, 3);
    assert.deepEqual(pageErrors, []);
    await writeFile(join(out, 'readback.json'), JSON.stringify({
      scope: 'ordinary player construction UI; real Chrome WebGPU, Rapier and IndexedDB; local HTTP design fixture',
      candidate: identity.gameSha, sdkSha256: identity.sdkDigest, chrome, requests,
      noModelCalls: true, measurementsMs: { coarseMs, skipMs },
      screenshots: { empty, coarse, growth, afterCancel, complete }, afterDisconnect, built, undone, pageErrors,
    }, null, 2) + '\n');
  }

  async function verifyStructureEntry() {
    await selectCommandLane(page, 'codex');
    await submit('测试不可放置的位置');
    await log.locator('[data-kind="error"]').last().waitFor({ timeout: 10_000 });
    const refused = await observe(page);
    const refusalMessage = await log.locator('[data-kind="error"]').last().innerText();
    assert.equal(refused.revision, 0);
    assert.equal(refused.structureSurfaces, 0);
    assert.equal(refusalMessage, '请先离开将被占用的空间，再建造结构。');
    await submit('在前方建一堵石墙');
    const built = await waitRevision(page, 1);
    assert.deepEqual(built.structures, ['structure-1']);
    assert.equal(built.structureSurfaces, 2);
    assert.equal(built.receipt?.requestId, requests[1]?.requestId);
    assert.equal(built.receipt?.structureId, 'structure-1');
    await page.screenshot({ path: join(out, '01-built.png') });

    await page.reload({ waitUntil: 'domcontentloaded' });
    const reopened = await waitRevision(page, 1);
    assert.deepEqual(reopened.structures, built.structures);
    assert.equal(reopened.structureSurfaces, 2);
    const blocked = await walkForward(page, 150);
    assert.ok(blocked.player.z > 0.35 && blocked.player.z < 0.85, JSON.stringify(blocked.player));
    await page.screenshot({ path: join(out, '02-blocked-after-reopen.png') });

    await selectCommandLane(page, 'local');

    await page.getByText('世界检查点', { exact: true }).click();
    await page.getByLabel('恢复目标').selectOption('空地');
    await openSceneSettings(page);
    await page.getByRole('button', { name: '恢复检查点', exact: true }).click();
    const cleared = await waitRevision(page, 2);
    assert.equal(cleared.structureSurfaces, 0);
    assert.deepEqual(cleared.structures, []);
    const unobstructed = await walkForward(page, 32);
    assert.ok(unobstructed.player.z < -0.9, JSON.stringify(unobstructed.player));
    await submit('撤销刚才的操作');
    const restoreUndone = await waitRevision(page, 3);
    assert.deepEqual(restoreUndone.structures, ['structure-1']);
    assert.equal(restoreUndone.structureSurfaces, 2);
    await submit('撤销刚才的操作');
    const buildUndone = await waitRevision(page, 4);
    assert.deepEqual(buildUndone.structures, []);
    assert.equal(buildUndone.structureSurfaces, 0);
    assert.equal(buildUndone.receipt?.type, 'undo-structure');
    await page.screenshot({ path: join(out, '03-undone.png') });
    assert.equal(requests.length, 2);
    assert.ok(requests.every(request => request.requestId && request.accepts === 'structure-v1'));
    assert.deepEqual(pageErrors, []);
    await writeFile(join(out, 'readback.json'), JSON.stringify({
      scope: 'fixture HTTP proposals through ordinary player UI; real WebGPU, Rapier and IndexedDB; zero actual model calls',
      candidate: identity.gameSha, sdkSha256: identity.sdkDigest, chrome, requests, refusalMessage,
      blank, refused, built, reopened, blocked, cleared, unobstructed, restoreUndone, buildUndone, pageErrors,
    }, null, 2) + '\n');
    console.log(JSON.stringify({ out, candidate: identity.gameSha, built: built.structures, blocked: blocked.player.z,
      unobstructed: unobstructed.player.z, finalRevision: buildUndone.revision }));
  }
} finally {
  await browser?.close();
  lines.close();
  server.kill('SIGTERM');
}
