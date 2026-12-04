import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const stage = '/Users/maoruibin/.codex/worktrees/expert-v2-v16/H/.runtime-cache/sdk-stage-PmyYDA';
const json = file => JSON.parse(readFileSync(file,'utf8'));
const req = name => json(join('run',name+'.json'));
const sha = data => createHash('sha256').update(data).digest('hex');
const manifestRaw = readFileSync(join(stage,'candidate-manifest.json'));
const manifest = JSON.parse(manifestRaw);
const expectedEntry = manifest.jsDigests['/game.mjs'];
const expectedManifest = sha(manifestRaw);
const expectedSidecar = manifest.serverDigests['.server/model-plan.mjs'];
assert.equal(sha(readFileSync(join(stage,'game.mjs'))),expectedEntry);
assert.equal(sha(readFileSync(join(stage,'.server/model-plan.mjs'))),expectedSidecar);
const results = { stage, candidate: manifest.gameSha, expectedEntry, expectedManifest, expectedSidecar };
const validate = (item, mode) => {
  const identity = item.artifactIdentity;
  assert.equal(identity.baseCandidateSha,manifest.gameSha);
  assert.equal(identity.baseSdkDigest,manifest.sdkDigest);
  assert.equal(identity.baseStageManifestSha256,expectedManifest);
  assert.equal(identity.baseGameMjsSha256,expectedEntry);
  assert.equal(identity.artifactMode,mode);
  assert.equal(identity.isModifiedDelivery,mode!=='pure');
  assert.equal(item.genuineModelCalls,0);
  return identity;
};
const one = ['pure','corrected-control','injected-reseed'].map(mode => {
  const item = req('gate-1-dual-tab-lock.'+mode);
  const id = validate(item,mode);
  assert.equal(id.deliveredGameMjsSha256,expectedEntry);
  return { mode, outcome:item.outcome, waitedMs:item.waitedAfterReleaseMs,
    autoEnteredMs:item.autoEnterMs, ticks:item.tabBPostEnterSimTickDelta,
    wrapperHits:item.tabBAfterRelease.wrapperHits, whileHeld:item.tabBWhileHeld, after:item.tabBAfterRelease };
});
const reproduceTransform = (transformation, patch) => {
  const original = readFileSync(join(stage,transformation.targetPath), 'utf8');
  assert.equal(transformation.matchCount,1);
  assert.equal(sha(original),manifest.jsDigests[transformation.targetPath]);
  assert.equal(sha(original),transformation.beforeSha256);
  const patched = patch(original);
  assert.notEqual(patched,original);
  assert.equal(sha(patched),transformation.afterSha256);
  return transformation;
};
const two = ['pure','injected-reseed'].flatMap(mode => {
  const item = req('gate-2-cancel-ghost.'+mode);
  const id = validate(item,mode);
  assert.equal(id.deliveredGameMjsSha256,expectedEntry);
  return item.cases.map(row => ({
    mode, outcome:row.outcome, label:row.caseLabel, initialMask:row.previewMask.maskPixels,
    residualMask:row.afterCancelMask.residualCyanPixels, revision:row.obs.revision, structures:row.obs.structuresCount,
    ticks:row.fixedStepDelta, posts:row.mockPlanPosts,
    ...(row.transformation ? {transform:reproduceTransform(row.transformation, bytes => {
      const target = 'frame.release(owner);';
      assert.equal(bytes.split(target).length,2);
      return bytes.replace(target,'/* A8-R1 reseed: retain real editorAssistance overlay owner */ void owner;');
    })} : {}),
  }));
});
const threeSource = readFileSync('frozen/a8-gate-3-late-second-commit.ts','utf8');
const injectedGameSnippet = /const injected = `([^`]+)`;/.exec(threeSource)[1];
const three = ['pure','injected-reseed'].flatMap(mode => {
  const item = req('gate-3-late-second-commit.'+mode);
  const id = validate(item,mode);
  return item.cases.map(row => ({
    mode, outcome:row.outcome, label:row.scenario, revisions:row.revisionTimeline.map(next => next.revision),
    final:row.finalSample, reload:row.reloadObs, ticks:row.observedFixedStepDelta, posts:row.mockPlanPosts,
    ...(row.transformation ? { transform:reproduceTransform(row.transformation, bytes => {
      const target = 'if (committed) {\n      const createdAircraft =';
      assert.equal(bytes.split(target).length,2);
      assert.equal(id.deliveredGameMjsSha256,row.transformation.afterSha256);
      return bytes.replace(target,injectedGameSnippet);
    }) } : {}),
  }));
});
const a7 = req('a7-calibration-summary');
validate(a7,'pure');
const a7Rows = readFileSync('run/a7-calibration-samples.jsonl','utf8').trim().split('\n').map(JSON.parse);
const all = req('k0-q-summary');
console.log(JSON.stringify({...results, one, two, three, a7, a7Rows, all},null,2));
