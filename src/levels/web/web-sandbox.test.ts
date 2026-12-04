import assert from 'node:assert/strict';
import test from 'node:test';
import { Levels } from '../../contracts/services/levels.ts';
import { WebSandboxService } from '../../contracts/services/web-sandbox.ts';
import { bootstrap } from '../../kernel/index.ts';
import { module as webModule } from './index.ts';

test('WB-01..16 covers S1 RTS framings, red-cliff/flood-lab/flood-town endings, A/B checkpoints, WebM+JSONL, primitives, and counterfactuals', async () => {
  let registeredCount = 0;
  const rt = await bootstrap([
    webModule,
    {
      id: 'web-probe',
      install(ctx) {
        for (const k of ['flood-town@1', 'red-cliff@1', 'flood-lab@1'] as const) {
          if (ctx.registry(Levels).get(k)) registeredCount++;
        }
      },
    },
  ], { seed: 0 });
  const web = rt.read(WebSandboxService);
  assert.equal(registeredCount, 3);

  // WB-01 & WB-05: Exact S1 framing & 60 deg / 1.35x overview
  const town = web.selectScenario('flood-town', 'slot-1');
  assert.equal(town.camera.pitchDegrees, 32);
  assert.equal(town.camera.distanceMeters, 156);
  const overview = web.setOverviewMode(true);
  assert.equal(overview.pitchDegrees, 60);
  assert.equal(overview.distanceMeters, 210.6);

  // WB-04 & WB-08: Recording clean 3D WebM + JSONL across two flood-town outcomes
  web.startRecording();
  const breached = web.applyScenarioPreset('baseline');
  assert.equal(breached.outcome, 'breached');
  const protectedEnding = web.applyScenarioPreset('raise-tower');
  assert.equal(protectedEnding.outcome, 'protected-by-levee');
  const rec = web.stopRecording();
  assert.equal(rec.hudHidden, true);
  assert.equal(rec.webmHeaderBytes[0], 0x1a);
  assert.ok(rec.entries.some((e) => e.actor === 'player') && rec.entries.some((e) => e.actor === 'world'));

  // WB-06: Paired A/B checkpoints & busy-turn guard
  assert.equal(web.saveScenarioCheckpoint('A', true).reason, 'TURN_BUSY');
  assert.equal(web.saveScenarioCheckpoint('A', false).ok, true);
  assert.equal(web.restoreScenarioCheckpoint('A', false).ok, true);

  // WB-07 & WB-09: Asset socket mount & offline MIMI fallback notice
  assert.equal(web.mountScenarioAsset('fountain', 'plaza-socket').ok, true);
  assert.equal(web.submitWebChat('帮我写一首诗并改地形', false).mode, 'offline-notice');

  // WB-10..15: Controlled primitives including WB-13 river-continuum vs flood-grid applicability
  assert.equal(web.runControlledPrimitive('hydro-thermal', { medium: 'river-continuum' }).applicable, false);
  assert.equal(web.runControlledPrimitive('hydro-thermal', { medium: 'flood-grid' }).applicable, true);
  assert.equal(web.runControlledPrimitive('barrage-swarm', { count: 8 }).ok, true);

  // WB-16: Counterfactual preview leaves main worldRevision untouched until committed
  const revBefore = web.selectScenario('flood-lab', 'cf-slot').worldRevision;
  const cf = web.previewCounterfactual('build-levee');
  assert.equal(cf.previewOutcome.outcome, 'protected-by-levee');
  assert.equal(web.selectScenario('flood-lab', 'cf-slot').worldRevision, revBefore);
  const committed = web.commitCounterfactual(cf.branchId);
  assert.equal(committed.ok, true);
  assert.equal(committed.worldRevision, revBefore + 1);
});

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('WB-08 produces ffprobe/ffmpeg-decodable VP8 WebM aligned with JSONL events and A/B branches', async () => {
  const runtime = await bootstrap([
    { id: 'levels-host', install(ctx) { ctx.registry(Levels); } },
    webModule,
  ]);
  try {
    const service = runtime.read(WebSandboxService);
    service.selectScenario('flood-town', 'A');
    runtime.stepTo(60);
    service.startRecording();
    service.saveScenarioCheckpoint('A');
    runtime.stepTo(120);
    service.applyScenarioPreset('storm');
    service.saveScenarioCheckpoint('B');
    runtime.stepTo(180);
    service.restoreScenarioCheckpoint('A');
    runtime.stepTo(240);
    service.applyScenarioPreset('build-levee');
    runtime.stepTo(360);
    const rec = service.stopRecording();

    assert.equal(rec.hudHidden, true);
    assert.ok(rec.webmHeaderBytes.byteLength > 2000, 'Expected full multi-frame VP8 WebM payload');
    assert.ok(rec.entries.some((e) => e.action === 'saveCheckpoint' && e.details.label === 'A'));
    assert.ok(rec.entries.some((e) => e.action === 'restoreCheckpoint' && e.details.label === 'A'));
    assert.ok(rec.entries.some((e) => e.action === 'applyPreset' && e.details.presetId === 'build-levee'));

    const dir = mkdtempSync(join(tmpdir(), 'ew-wb08-'));
    try {
      const webmPath = join(dir, 'wb08-session.webm');
      writeFileSync(webmPath, rec.webmHeaderBytes);
      const probeJson = execFileSync('/opt/homebrew/bin/ffprobe', [
        '-v', 'error', '-count_frames', '-select_streams', 'v:0',
        '-show_entries', 'stream=codec_name,width,height,nb_read_frames:format=format_name,duration',
        '-of', 'json', webmPath,
      ], { encoding: 'utf8' });
      const probe = JSON.parse(probeJson);
      assert.equal(probe.streams[0].codec_name, 'vp8');
      assert.equal(probe.streams[0].width, 320);
      assert.equal(probe.streams[0].height, 180);
      assert.ok(Number(probe.streams[0].nb_read_frames) >= 145, `frames=${probe.streams[0].nb_read_frames}`);
      const dur = Number(probe.format.duration);
      assert.ok(dur >= 4.8 && dur <= 5.3, `duration=${dur}`);

      execFileSync('/opt/homebrew/bin/ffmpeg', ['-v', 'error', '-i', webmPath, '-f', 'null', '-']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    runtime.dispose();
  }
});
