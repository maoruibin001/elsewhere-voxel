import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const spec = process.argv[2];
assert.ok(spec, 'Use: node tools/parity/report/generate.ts PATH_TO_ORIGINAL_AC_SPEC');
const report = join(repo, 'acceptance/report/index.html');
const groups = new Map([
  ['PL', ['玩家', 3]], ['AI', ['对话与模型', 5]], ['BL', ['建造', 11]], ['QS', ['查询', 7]],
  ['TX', ['事务存档', 5]], ['PH', ['物理', 5]], ['BE', ['行为', 5]], ['FX', ['环境', 6]],
  ['DY', ['动态', 5]], ['RL', ['规则', 4]], ['CA', ['竞技场', 6]], ['RC', ['Robocraft', 12]],
  ['WB', ['旧 Web', 16]],
] as const);
const order = [...groups.keys()];
type Group = typeof order[number];

const assigned = new Map<string, string>();
const orders = readFileSync(join(repo, 'docs/dispatch/ORDERS.md'), 'utf8').split('\n');
for (const line of orders) {
  const columns = line.split('|').map(column => column.trim());
  const owner = columns[1] ?? '';
  if (!/^(C|D[1-3]|E[1-3]|J|F|G[12]|W)$/.test(owner)) continue;
  for (const match of (columns[3] ?? '').matchAll(/\b([A-Z]{2})-(\d{2})(?:\.\.(\d{2}))?\b/g)) {
    const [, group, first, last] = match;
    for (let sequence = Number(first); sequence <= Number(last ?? first); sequence++) {
      const id = group + '-' + String(sequence).padStart(2, '0');
      assert.ok(!assigned.has(id), 'Duplicate assignment: ' + id);
      assigned.set(id, owner);
    }
  }
}
assert.equal(assigned.size, 90);

const phases = new Map<string, string>();
for (const raw of readFileSync(resolve(spec), 'utf8').split('\n')) {
  const columns = raw.split('|').map(column => column.trim());
  const id = /^AC-([A-Z]{2}-\d{2})$/.exec(columns[1] ?? '')?.[1];
  const phase = /^M\d/.exec(columns[3] ?? '')?.[0];
  if (id && phase) phases.set(id, phase);
}
assert.equal(phases.size, 91);

interface LocalEvidence {
  summary: string;
  files: string[];
}
const currentEvidence: Record<string, LocalEvidence> = JSON.parse(readFileSync(join(repo, 'acceptance/report/coverage-evidence.json'), 'utf8'));
for (const id of Object.keys(currentEvidence)) assert.ok(assigned.has(id), 'Evidence has unknown ID: ' + id);

const esc = (value: string) => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]!));
function anchor(path: string, text: string) {
  assert.ok(existsSync(path), 'Missing evidence: ' + path);
  return '<a href="' + esc(relative(dirname(report), path)) + '">' + esc(text) + '</a>';
}
function artifacts(dir: string) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(file => file.isFile() && /\.(png|jpe?g|webp|webm|mp4|json|md)$/i.test(file.name))
    .sort((left, right) => left.name.localeCompare(right.name));
}
function evidenceLinks(dir: string) {
  return artifacts(dir).map(file => anchor(join(dir, file.name), file.name)).join(' · ');
}

const entries = [...assigned.entries()].map(([id, owner]) => {
  const group = id.slice(0, 2) as Group;
  assert.ok(groups.has(group) && phases.has(id));
  const phase = phases.get(id)!;
  const domain = join(repo, 'acceptance/parity', 'AC-' + id);
  const original = evidenceLinks(join(domain, 'original'));
  const voxel = evidenceLinks(join(domain, 'voxel'));
  const local = currentEvidence[id];
  const linked = local?.files.map(file => anchor(join(repo, file), file.split('/').pop()!)).join(' · ');
  const evidence = (local ? esc(local.summary) + ' ' + linked : '') +
    (local && voxel ? '<br>' : '') + voxel;
  const verdict = join(domain, 'verdict.md');
  const diff = join(domain, 'diff.json');
  const hasVerdict = existsSync(verdict);
  const state = hasVerdict ? '有判定记录' : evidence ? '有体素证据' : original ? '有原版证据' : '待取证';
  const signoff = hasVerdict ? anchor(verdict, '人工判定') + (existsSync(diff) ? ' · ' + anchor(diff, '差异记录') : '') : '待签收';
  return { id, owner, group, phase, original, evidence, signoff, state, hasVerdict };
}).sort((left, right) => order.indexOf(left.group) - order.indexOf(right.group) || left.id.localeCompare(right.id));

for (const [group, [, expected]] of groups) assert.equal(entries.filter(entry => entry.group === group).length, expected, group);

const option = (value: string, label = value) => '<option value="' + esc(value) + '">' + esc(label) + '</option>';
const picker = (id: string, label: string, choices: string[]) =>
  '<label for="' + id + '">' + label + '</label><select id="' + id + '">' + option('', '全部') + choices.join('') + '</select>';
const summary = entries.filter(entry => entry.hasVerdict).length + ' 项有人工判定记录 · ' +
  entries.filter(entry => entry.evidence).length + ' 项有体素侧记录 · 共 90 项';
const rows = entries.map(entry => '<tr data-group="' + entry.group + '" data-phase="' + entry.phase +
  '" data-state="' + esc(entry.state) + '"><th scope="row">AC-' + entry.id + '</th><td>' + entry.owner +
  '</td><td>' + entry.phase + '</td><td>' + (entry.original || '待取证') + '</td><td>' +
  (entry.evidence || '待取证') + '</td><td>' + entry.signoff + '</td></tr>').join('\n');
const html = '<!doctype html>\n<html lang="zh-CN"><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Elsewhere 能力证据</title>' +
  '<style>:root{color-scheme:dark;color:#edf2f0;background:#18221e;font-family:system-ui,sans-serif}' +
  'body{margin:auto;max-width:1200px;padding:24px}a{color:#bde9ca}p{color:#c5d3ca}form{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:18px 0}' +
  'select{font:inherit;padding:5px 8px}table{border-collapse:collapse;width:100%}th,td{border-block-end:1px solid #45554b;padding:9px 12px;text-align:left;vertical-align:top}' +
  'th{white-space:nowrap}thead{background:#24372f}.wrapper{overflow:auto}</style>' +
  '<body><h1>Elsewhere 能力证据</h1><p>' + esc(summary) + '</p>' +
  '<p>语音 AI-02 本次排除。局部实现和诊断只记录实际覆盖，正式对等由人工判定文件记载。</p><form>' +
  picker('group', '分组', order.map(key => option(key, groups.get(key)![0] + ' · ' + groups.get(key)![1]))) +
  picker('phase', '阶段', [...new Set(entries.map(item => item.phase))].sort().map(value => option(value))) +
  picker('state', '证据状态', ['有判定记录', '有体素证据', '有原版证据', '待取证'].map(value => option(value))) +
  '</form><div class="wrapper"><table><thead><tr><th>能力</th><th>工作单</th><th>阶段</th><th>原版证据</th>' +
  '<th>体素侧证据</th><th>对照判定</th></tr></thead><tbody>\n' + rows + '\n</tbody></table></div>' +
  '<script>const filters=["group","phase","state"].map(id=>document.getElementById(id));' +
  'const rows=document.querySelectorAll("tbody tr");for(const filter of filters) filter.addEventListener("change",()=>{' +
  'for(const row of rows) row.hidden=filters.some(({id,value})=>value&&row.dataset[id]!==value);});</script></body></html>\n';
mkdirSync(dirname(report), { recursive: true });
writeFileSync(report, html);
console.log(relative(repo, report) + ' · ' + summary);
