import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'file:///Users/maoruibin/.codex/worktrees/elsewhere-core-integration-qa/elsewhere-voxel/node_modules/playwright/index.mjs';

const [reference, candidate, output] = process.argv.slice(2).map(resolvePath => resolve(resolvePath));
const { parseModelOutput, readModelWireFormat } = await import(pathToFileURL(join(reference, 'src/command/planner/protocol.js')));
const model = 'gpt-6.2-sol';
const samples = [
  { name: 'pony', input: '生成一匹能自己走的小马', kind: 'ground-gait',
    proposal: { template: 'pony-v1', size: 'small', coat: 'chestnut', motion: 'walk' } },
  { name: 'bird', input: '生成一只会低空盘旋的鸟', kind: 'low-flight',
    proposal: { template: 'bird-v1', motion: 'orbit' } },
];
const results = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const [build, stage] of [['integration', candidate], ['trial-control', reference]]) {
    const manifest = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
    const { createStageServer } = await import(pathToFileURL(join(stage, 'serve.mjs')));
    const server = await createStageServer(stage);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const origin = 'http://127.0.0.1:' + server.address().port;
      for (const file of ['game.mjs', 'scene.mjs']) {
        const response = await fetch(origin + '/' + file);
        const hash = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
        assert.equal(hash, manifest.jsDigests['/' + file]);
      }
      for (const sample of samples) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
        page.setDefaultTimeout(10000);
        const result = { build, gameSha: manifest.gameSha, sdk: manifest.sdkDigest, trackedClean: manifest.trackedClean,
          chrome: browser.version(), case: sample.name, input: sample.input, realCalls: 0, errors: [] };
        results.push(result);
        page.on('pageerror', error => result.errors.push(error.message));
        await page.route('**/api/model-plan**', async route => {
          try {
            const url = new URL(route.request().url());
            if (url.pathname === '/api/model-plan/status') {
              await route.fulfill({ json: url.searchParams.has('models')
                ? { ok: true, defaultModel: model, defaultReasoningEffort: 'medium', defaultServiceTier: 'priority',
                  models: [{ model, label: 'GPT-6.2 Sol', supportsImages: true, supportsFast: true,
                    supportedReasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'medium' }] }
                : { configured: true, provider: 'openai', model } });
              return;
            }
            const request = route.request().postDataJSON();
            assert.equal(request.input, sample.input);
            result.wire = { model: request.model, tier: request.serviceTier, effort: request.reasoningEffort, accepts: request.accepts };
            const rawOutput = JSON.stringify({ action: 'structure', color: null, message: null, structure: sample.proposal,
              ...(request.accepts === 'structure-edit-v1' && { edit: null }), ...(request.query === 'allow' && { query: null }),
              ...(request.water && { water: null }), ...(request.teleport && { teleport: null }) });
            const parsed = parseModelOutput(rawOutput, readModelWireFormat(request.accepts, request.editContext),
              undefined, request.query, request.water, request.teleport);
            assert.equal(parsed?.kind, 'structure');
            result.fixtureRawOutput = JSON.parse(rawOutput);
            result.fixtureMotion = parsed.plan.motionIntent;
            await route.fulfill({ json: { ok: true, requestId: request.requestId, rawOutput, result: parsed,
              route: { kind: 'codex', provider: 'openai', model, threadId: 'qa-dynamic-contrast', turnId: sample.name,
                requestedReasoningEffort: request.reasoningEffort, serviceTier: request.serviceTier } } });
          } catch (error) {
            result.errors.push(String(error));
            await route.abort();
          }
        });
        const read = () => page.evaluate(() => {
          const state = window.elsewhereObservation;
          return { revision: state?.revision, tick: state?.inputTick ?? window.elsewhereInputLog?.().samples.at(-1)?.simTick,
            player: state?.player, actors: state?.physicsInteraction?.autonomousActors,
            frameId: state?.frame?.frameId, receipt: state?.receipt };
        });
        try {
          await page.goto(origin, { waitUntil: 'domcontentloaded' });
          await page.waitForFunction(() => window.elsewhereObservation?.frame?.frameId > 0 &&
            !document.querySelector('#send')?.disabled);
          if (build === 'integration') {
            const settings = page.locator('#model-settings');
            await settings.getByText('模型设置', { exact: true }).click();
            await settings.getByText('已选择 GPT-6.2 Sol。', { exact: true }).waitFor();
          }
          result.selected = await page.locator('#model-choice').inputValue();
          assert.equal(result.selected, model);
          const input = page.getByLabel('世界指令');
          await input.fill(sample.input);
          await page.locator('#send').click();
          result.cleared = (await input.inputValue()) === '';
          await page.waitForFunction(() => window.elsewhereObservation?.revision === 1 ||
            window.elsewhereObservation?.receipt?.status === 'rejected' ||
            /不符合|未完成规划|无法|解析|拒绝|无效/.test(document.getElementById('messages')?.innerText ?? ''),
          null, { timeout: 6500 }).catch(error => { result.wait = error.name; });
          result.before = await read();
          result.ui = await page.locator('#messages').innerText();
          await page.locator('#world').screenshot({ path: join(output, build + '-' + sample.name + '-first.png') });
          await page.waitForFunction(tick => (window.elsewhereObservation?.inputTick ??
            window.elsewhereInputLog?.().samples.at(-1)?.simTick) >= tick + 60,
            result.before.tick, { timeout: 7000 });
          result.after = await read();
          const a = result.before.actors?.find(actor => actor.kind === sample.kind);
          const b = result.after.actors?.find(actor => actor.kind === sample.kind);
          if (a && b) {
            result.motion = { distanceMeters: Math.hypot(...b.renderPos.map((n, i) => n - a.renderPos[i])),
              phaseDelta: b.phaseTick - a.phaseTick, nativeBody: b.hasNativeBody, parts: b.partCount };
          }
          await page.locator('#world').screenshot({ path: join(output, build + '-' + sample.name + '-later.png') });
        } catch (error) {
          result.errors.push(String(error));
          result.debug = await read().catch(() => null);
          result.ui = await page.locator('#messages').innerText().catch(() => null);
        } finally {
          await page.close();
          await writeFile(join(output, 'readback.json'), JSON.stringify(results, null, 2) + '\n');
        }
      }
    } finally {
      server.closeAllConnections();
      await new Promise(done => server.close(done));
    }
  }
} finally {
  await browser.close();
}
