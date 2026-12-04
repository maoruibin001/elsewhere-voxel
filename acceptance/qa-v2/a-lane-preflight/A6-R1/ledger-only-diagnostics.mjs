import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, appendFileSync, readFileSync, mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const checkout = process.argv[2];
const sandbox = mkdtempSync(join(checkout, '.qa-home', 'ledger-loss-'));
const ledgerUrl = pathToFileURL(join(checkout, 'server/mimi-sidecar/ledger.ts')).href;
const ledger = await import(ledgerUrl);
const request = requestId => ({
  requestId, requestFingerprint: `fingerprint-${requestId}`, model: 'fixture-only', requestedServiceTier: 'default',
});
const ledgerFor = tag => join(sandbox, `${tag}.jsonl`);
const observations = [];
function expectCode(action, code, status) {
  try { action(); } catch (error) {
    const outcome = { code: error.code, status: error.status };
    assert.deepEqual(outcome, { code, status });
    return outcome;
  }
  assert.fail('Expected policy rejection');
}
for (const dispatched of [false, true]) {
  const id = dispatched ? 'post-dispatch-loss' : 'pre-dispatch-loss';
  const path = ledgerFor(id);
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    const ledger = await import(${JSON.stringify(ledgerUrl)});
    const input = ${JSON.stringify(request(id))};
    const path = ${JSON.stringify(path)};
    const acquired = ledger.acquireLedgerSlot(path, 19, input);
    if (acquired.kind !== 'reserved') process.exit(2);
    if (${dispatched}) ledger.markLedgerTurnDispatched(path, acquired.reservation.entryId, input.requestId, 'fixture-thread');
    process.kill(process.pid, 'SIGKILL');
  `], { env: { HOME: sandbox, PATH: '/usr/bin:/bin' }, stdio: 'ignore' });
  const [exitCode, signal] = await once(child, 'exit');
  assert.equal(signal, 'SIGKILL');
  const summary = ledger.readLedgerSummary(path, 19);
  const retry = ledger.acquireLedgerSlot(path, 19, request(id));
  assert.equal(retry.kind, 'failed-terminal');
  assert.equal(summary.recordedRealCalls, 1);
  assert.equal(summary.remainingCalls, 0);
  const newId = expectCode(() => ledger.acquireLedgerSlot(path, 19, request('other')), 'MODEL_PLAN_BUDGET_EXHAUSTED', 429);
  const recordKinds = readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line).kind);
  assert.equal(recordKinds.includes('call-turn-dispatched'), dispatched);
  observations.push({ id, exitCode, signal, recordKinds, summary, retry, newId });
}
{
  const path = ledgerFor('controlled-release');
  const input = request('controlled-release');
  const acquired = ledger.acquireLedgerSlot(path, 19, input);
  ledger.releaseLedgerCall(path, acquired.reservation.entryId, input.requestId, {reason:'fixture offline before dispatch'});
  const summary = ledger.readLedgerSummary(path, 19);
  assert.equal(summary.recordedRealCalls, 0);
  assert.equal(summary.remainingCalls, 1);
  assert.equal(ledger.lookupLedgerRequest(path,19,input.requestId,input.requestFingerprint).kind, 'none');
  observations.push({ id: 'controlled-release', summary });
}
{
  const path = ledgerFor('historical-and-unknown');
  const historical = ledger.readLedgerSummary(path, 19);
  assert.equal(historical.historicalCount, 18);
  assert.equal(historical.historicalReconciliationStatus, 'pending_reconciliation');
  appendFileSync(path, JSON.stringify({ kind: 'fixture-future-unknown' }) + '\n');
  const unknownKind = expectCode(() => ledger.acquireLedgerSlot(path,19,request('would-reopen')), 'MODEL_PLAN_LEDGER_ERROR', 503);
  const hardCap = expectCode(() => ledger.readLedgerSummary(path, 1001), 'MODEL_PLAN_BAD_CONFIG', 503);
  const unwritable = join(sandbox, 'ledger-is-a-directory');
  mkdirSync(unwritable);
  const cannotUseLedger = expectCode(() => ledger.acquireLedgerSlot(unwritable,19,request('must-not-run')), 'MODEL_PLAN_LEDGER_ERROR', 503);
  observations.push({ id: 'historical-and-fail-closed', historical, unknownKind, hardCap, cannotUseLedger });
}
console.log(JSON.stringify({ evidenceClass: 'direct-ledger-module-fixture', observations }, null, 2));
