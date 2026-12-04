import { readFileSync } from 'node:fs';
import { buildSuiteSteps, classifyOrchestratorStep } from '../candidate/run-k0-q-suite.ts';
const [dir, summaryFile] = process.argv.slice(2);
const stageRef=JSON.parse(readFileSync(summaryFile,'utf8')).stageRef;
const outcomes=[];
for (const step of buildSuiteSteps(3,[],'product').filter(s=>s.id.includes('gate2')||s.id.includes('gate3'))) {
  const raw=JSON.parse(readFileSync(dir+'/'+step.evidenceJson,'utf8'));
  const pristine=classifyOrchestratorStep({step,exitCode:2,signal:null,parsedJson:raw,evidenceFile:step.evidenceJson,requestedA7Samples:3,stageRef});
  const fabricated={...raw,outcome:'PASS',cases:[{}]};
  const received=classifyOrchestratorStep({step,exitCode:0,signal:null,parsedJson:fabricated,evidenceFile:step.evidenceJson,requestedA7Samples:3,stageRef});
  outcomes.push({step:step.id,pristineOutcome:pristine.outcome,fabricatedCases:fabricated.cases,actualOutcome:received.outcome,identityVerified:received.identityVerified,diagnosticReason:received.diagnosticReason});
}
console.log(JSON.stringify(outcomes,null,2));
process.exitCode = outcomes.some(x=>x.actualOutcome==='PASS') ? 1 : 0;
