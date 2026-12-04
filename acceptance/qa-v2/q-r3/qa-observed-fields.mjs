import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {buildSuiteSteps,classifyOrchestratorStep,evaluateSuiteVerdict} from '../from-r2/run-k0-q-suite.ts';
const [dir,summaryFile]=process.argv.slice(2);
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const stageRef=read(summaryFile).stageRef;
const load=step=>read(join(dir,step.evidenceJson));
const invoke=(step, parsedJson, exitCode)=>classifyOrchestratorStep({
  step,exitCode,signal:null,parsedJson,requestedA7Samples:3,evidenceFile:step.evidenceJson,stageRef,
});
const exits={PASS:0,FAIL:2,NOT_RUN:3,ERROR:4};
const outcomes={};
for(const mode of ['diagnostic','product']){
  const steps=buildSuiteSteps(3,[],mode);
  const rows=steps.map(step=>{
    const raw=load(step);
    return invoke(step,raw,exits[raw.outcome]);
  });
  assert.ok(rows.every(row=>row.identityVerified));
  outcomes[mode]={rows,verdict:evaluateSuiteVerdict(mode,rows)};
}
assert.equal(outcomes.diagnostic.verdict.exitCode,0);
assert.equal(outcomes.product.verdict.exitCode,2);
const [g2,g3]=['a8-gate2-pure','a8-gate3-pure'].map(id=>buildSuiteSteps(3,[],'product').find(step=>step.id===id));
const corruptG2=structuredClone(load(g2));
const g2Case=corruptG2.cases.find(row=>row.caseLabel==='pure-early-planning-cancel');
corruptG2.outcome='PASS';
g2Case.outcome='PASS';
g2Case.afterCancelMask.residualCyanPixels=0;
g2Case.afterCancelMask.roi=[0.79,0.32,0.90,0.49];
const corruptG3=structuredClone(load(g3));
const g3Case=corruptG3.cases.find(row=>row.scenario==='terminal-reject-then-late-final');
corruptG3.outcome='PASS';
g3Case.outcome='PASS';
g3Case.observedMaxRevision=0;
g3Case.finalSample.revision=0;
g3Case.finalSample.structuresCount=0;
g3Case.reloadObs.revision=0;
g3Case.reloadObs.structuresCount=0;
const additional={
  g2:{
    simulated:invoke(g2,corruptG2,0),
    previewRoi:g2Case.previewMask.roi, afterRoi:g2Case.afterCancelMask.roi,
    residual:g2Case.afterCancelMask.residualCyanPixels, residualRatio:g2Case.afterCancelMask.residualRatio,
    claimedGhostCleared:g2Case.ghostCleared,
  },
  g3:{
    simulated:invoke(g3,corruptG3,0), claimedMaximum:g3Case.observedMaxRevision,
    claimedReload:g3Case.reloadObs,
    actualTimeline:g3Case.revisionTimeline, actualUi:g3Case.uiAfterObserve,
    capturedHttpTerminalFields:Object.keys(g3Case).filter(key=>/http|terminal|response/i.test(key)),
  },
};
console.log(JSON.stringify({archivedRawOutcomes:outcomes,negativeReadbackConflicts:additional},null,2));
process.exitCode=Object.values(additional).some(x=>x.simulated.outcome==='PASS')?1:0;
