import assert from 'node:assert/strict';
import { buildSuiteSteps, classifyOrchestratorStep } from './frozen/run-k0-q-suite.ts';
const steps = buildSuiteSteps('--a7-samples=7', []);
const injected = steps.find(step => step.id === 'a8-gate1-reseed');
const control = steps.find(step => step.id === 'a8-gate1-corrected-control');
const a7 = steps.find(step => step.id === 'a7-calibration');
const run = (step, exitCode, signal, parsedJson) =>
  classifyOrchestratorStep({ step, exitCode, signal, parsedJson, evidenceFile: 'synthetic-control' });
const results = {
  signal: run(injected, null, 'SIGTERM', null),
  missingJsonForRed: run(injected, 2, null, null),
  missingFixture: run(injected, 3, null, null),
  unverifiedInjection: run(injected, 2, null, {outcome:'FAIL', injectionVerified:false}),
  strictEvidenceAbsent: run(injected, 2, null, {outcome:'FAIL', injectionVerified:true}),
  unexpectedGreenInjection: run(injected, 0, null, {outcome:'PASS', injectionVerified:true}),
  unexpectedRedControl: run(control, 2, null, {outcome:'FAIL', injectionVerified:true}),
  unexpectedRedA7: run(a7, 2, null, {outcome:'FAIL'}),
  a7TransmittedArgs: a7.args,
};
assert.equal(results.signal.outcome,'ERROR');
assert.equal(results.missingJsonForRed.outcome,'ERROR');
assert.equal(results.missingFixture.outcome,'NOT_RUN');
assert.equal(results.unverifiedInjection.outcome,'ERROR');
console.log(JSON.stringify(results,null,2));
