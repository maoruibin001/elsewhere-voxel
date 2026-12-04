import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readback = JSON.parse(await readFile(process.argv[2], 'utf8')).A4;
const round = value => Math.round(value * 100) / 100;
const sourceStdio = readback.sourceTimes;
const sourceTurnStart = sourceStdio.find(row => row.direction === 'client->codex' && row.method === 'turn/start');
const sourceResponse = sourceStdio.findIndex(row => row.direction === 'codex->client' && row.id === sourceTurnStart.id);
const sourceEvents = sourceStdio.slice(sourceResponse).filter(row => row.direction === 'codex->client');
const labels = ['turn/start-response', 'item/started', 'item/agentMessage/delta', 'item/completed', 'turn/completed'];
assert.deepEqual(sourceEvents.map(row => row.method ?? labels[0]), labels);
const sourceTimes = sourceEvents.map(event => round(event.tMs - sourceTurnStart.tMs));
const {stdio1, stdio2, stdioFast, stdioSlow, stdioLate} = readback.stdio;
function extract(run) {
  const turnStart = run.sent.find(row => row.method === 'turn/start');
  const response = run.events.findIndex(row => row.packet.id === turnStart.id && row.packet.result?.turn?.id);
  assert.notEqual(response, -1);
  const events = run.events.slice(response);
  assert.deepEqual(events.slice(0, 5).map(row => row.packet.method ?? labels[0]), labels);
  return events.map(row => round(row.timeMs - turnStart.timeMs));
}
const first = extract(stdio1);
const second = extract(stdio2);
const fast = extract(stdioFast);
const slow = extract(stdioSlow);
const late = extract(stdioLate);
const max = (a, b) => round(Math.max(...a.map((value,index) => Math.abs(value - b[index]))));
const rows = labels.map((method,i) => ({
  method, originalMs:sourceTimes[i], recorded1Ms:first[i], recorded2Ms:second[i],
  twiceSpeedMs:fast[i], halfSpeedMs:slow[i],
}));
console.log(JSON.stringify({
  anchor:'send of turn/start, response identified by exact RPC ID and turn.id',
  rows,
  maxTwoStdioDriftMs:max(first,second),
  maxOriginal1Ms:max(first,sourceTimes),
  maxOriginal2Ms:max(second,sourceTimes),
  maxDoubleSpeedOriginalMs:max(fast,sourceTimes.map(x=>x/2)),
  maxHalfSpeedOriginalMs:max(slow,sourceTimes.map(x=>x*2)),
  lateAfterTerminalActualMs:round(late[5]-late[4]),
},null,2));
