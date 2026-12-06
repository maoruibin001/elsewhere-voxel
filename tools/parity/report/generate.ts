import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const spec = process.argv[2];
const report = join(repo, 'acceptance/report/index.html');
const groups = new Map([
  ['PL', ['玩家', 3]], ['AI', ['对话与模型', 5]], ['BL', ['建造', 11]], ['QS', ['查询', 7]],
  ['TX', ['事务存档', 5]], ['PH', ['物理', 5]], ['BE', ['行为', 5]], ['FX', ['环境', 6]],
  ['DY', ['动态', 5]], ['RL', ['规则', 4]], ['CA', ['竞技场', 6]], ['RC', ['Robocraft', 12]],
  ['WB', ['旧 Web', 16]],
] as const);
const order = [...groups.keys()];
type Group = typeof order[number];
const verdicts = ['对等', '部分对等', '不对等', '无法对比'] as const;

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
if (spec && spec !== '--from-existing-report' && existsSync(resolve(spec))) {
  for (const raw of readFileSync(resolve(spec), 'utf8').split('\n')) {
    const columns = raw.split('|').map(column => column.trim());
    const id = /^AC-([A-Z]{2}-\d{2})$/.exec(columns[1] ?? '')?.[1];
    const phase = /^M\d/.exec(columns[3] ?? '')?.[0];
    if (id && phase) phases.set(id, phase);
  }
  assert.ok(phases.size >= 90);
} else if (existsSync(report)) {
  const existingHtml = readFileSync(report, 'utf8');
  for (const match of existingHtml.matchAll(/data-phase="(M\d)"[^>]*><th scope="row">AC-([A-Z]{2}-\d{2})<\/th>/g)) {
    phases.set(match[2]!, match[1]!);
  }
  assert.equal(phases.size, 90, 'Fallback phase extraction from existing report requires all 90 AC rows');
} else {
  assert.fail('Provide PATH_TO_ORIGINAL_AC_SPEC or --from-existing-report when acceptance/report/index.html exists');
}

const sceneMapFile = join(repo, 'docs/parity/scene-map.md');
const history = new Map<string, { location: string; scene: string; level: string; gap: string }>();
for (const raw of readFileSync(sceneMapFile, 'utf8').split('\n')) {
  const [, label, location, scene, level, gap] = raw.split('|').map(column => column.trim());
  const id = /^AC-([A-Z]{2}-\d{2})$/.exec(label ?? '')?.[1];
  if (!id) continue;
  assert.ok(assigned.has(id) && !history.has(id) && location && scene && level && gap, 'Invalid scene map entry: ' + id);
  history.set(id, { location, scene, level, gap });
}
assert.equal(history.size, assigned.size);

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
const imageFile = /\.(png|jpe?g|webp)$/i;
const videoFile = /\.(webm|mp4)$/i;
function mediaFile(name: string) {
  return imageFile.test(name) || videoFile.test(name);
}

function evidenceCell(dir: string, names: Set<string>, pairedNames: string[]) {
  const media = pairedNames.map((name) => {
    if (!names.has(name)) return '<figure><figcaption>' + esc(name) + ' · 待取证</figcaption></figure>';
    const href = esc(relative(dirname(report), join(dir, name)));
    const preview = imageFile.test(name)
      ? '<img alt="' + esc(name) + '" loading="lazy" src="' + href + '">'
      : '<video controls preload="none" src="' + href + '"></video>';
    return '<figure>' + preview + '<figcaption>' + anchor(join(dir, name), name) + '</figcaption></figure>';
  });
  const files = [...names].filter(name => !mediaFile(name)).map(name => anchor(join(dir, name), name));
  return media.join('') + files.join(' · ');
}

const entries = [...assigned.entries()].map(([id, owner]) => {
  const group = id.slice(0, 2) as Group;
  assert.ok(groups.has(group) && phases.has(id));
  const phase = phases.get(id)!;
  const domain = join(repo, 'acceptance/parity', 'AC-' + id);
  const originalDir = join(domain, 'original');
  const voxelDir = join(domain, 'voxel');
  const originalFiles = new Set(artifacts(originalDir).map(file => file.name));
  const voxelFiles = new Set(artifacts(voxelDir).map(file => file.name));
  const pairedNames = [...new Set([...originalFiles, ...voxelFiles])].filter(mediaFile).sort();
  const source = history.get(id)!;
  const original = evidenceCell(originalDir, originalFiles, pairedNames) +
    '<p class="original-context">原版复采依据 ' + esc(source.location + ' · ' + source.level) + '</p><p>' +
    esc(source.scene) + '</p><p class="original-context">' + esc(source.gap) + '</p>';
  const voxel = evidenceCell(voxelDir, voxelFiles, pairedNames);
  const local = currentEvidence[id];
  const linked = local?.files.map(file => anchor(join(repo, file), file.split('/').pop()!)).join(' · ');
  const evidence = voxel + (local ? '<p>' + esc(local.summary) + ' ' + linked + '</p>' : '');
  const verdictFile = join(domain, 'verdict.md');
  const diff = join(domain, 'diff.json');
  const verdictText = existsSync(verdictFile) ? readFileSync(verdictFile, 'utf8') : '';
  const verdict = verdicts.find(result => new RegExp('^(?:#{1,6} +)?(?:判定[：:] *)?' + result + '\\s*$', 'm').test(verdictText));
  const diffJson = existsSync(diff) ? JSON.parse(readFileSync(diff, 'utf8')) as {
    signoffA?: string;
    signoffB?: string;
    realModelCalls?: number;
    qaSignoff?: { signoffA?: string; signoffB?: string; signoffAMode?: string; liveModelSignoff?: string; realModelCalls?: number };
  } : null;
  const signoffA = diffJson?.signoffA ?? diffJson?.qaSignoff?.signoffA ?? 'pending';
  const signoffB = diffJson?.signoffB ?? diffJson?.qaSignoff?.signoffB ?? 'pending-UE-live-bench';
  const liveModelSignoff = diffJson?.qaSignoff?.liveModelSignoff ?? 'not-applicable';
  const hasVoxelEvidence = voxelFiles.size > 0 || Boolean(local);
  const state = verdict
    ? '有判定记录'
    : signoffA === 'passed'
      ? '签收单A通过'
      : hasVoxelEvidence
        ? '有体素证据'
        : originalFiles.size
          ? '有原版证据'
          : '待取证';
  const signoffALine = signoffA === 'passed'
    ? '<div><strong>签收单 A（源码规格）</strong>：' + anchor(verdictFile, 'passed') +
      (existsSync(diff) ? ' · ' + anchor(diff, '差异记录') : '') +
      (liveModelSignoff === 'pending-A6-live-model' ? ' <small>(受控协议回放 · realModelCalls=0 · pending-A6-live-model)</small>' : '') + '</div>'
    : '<div><strong>签收单 A（源码规格）</strong>：待签收</div>';
  const signoffBLine = '<div><strong>签收单 B（UE实机对照）</strong>：' +
    (verdict ? anchor(verdictFile, verdict) : esc(signoffB)) + '</div>';
  const signoff = signoffALine + signoffBLine;
  return { id, owner, group, phase, original, evidence, signoff, state, verdict, signoffA, signoffB, liveModelSignoff, hasVoxelEvidence };
}).sort((left, right) => order.indexOf(left.group) - order.indexOf(right.group) || left.id.localeCompare(right.id));

for (const [group, [, expected]] of groups) assert.equal(entries.filter(entry => entry.group === group).length, expected, group);

const option = (value: string, label = value) => '<option value="' + esc(value) + '">' + esc(label) + '</option>';
const picker = (id: string, label: string, choices: string[]) =>
  '<label for="' + id + '">' + label + '</label><select id="' + id + '">' + option('', '全部') + choices.join('') + '</select>';
const summary = [
  '签收单 A（源码规格）通过 ' + entries.filter(entry => entry.signoffA === 'passed').length,
  '签收单 B（UE 实机对照）待验 ' + entries.filter(entry => entry.signoffB === 'pending-UE-live-bench').length,
  '受控回放（realModelCalls=0 · 待 A6 授权） ' + entries.filter(entry => entry.liveModelSignoff === 'pending-A6-live-model').length,
  ...verdicts.map(verdict => '正式' + verdict + ' ' + entries.filter(entry => entry.verdict === verdict).length),
  '有体素侧记录 ' + entries.filter(entry => entry.hasVoxelEvidence).length,
  '共 ' + entries.length + ' 项',
].join(' · ');
const rows = entries.map(entry => '<tr data-group="' + entry.group + '" data-phase="' + entry.phase +
  '" data-state="' + esc(entry.state) + '" data-verdict="' + (entry.verdict ?? '待签收') +
  '" data-signoff-a="' + esc(entry.signoffA) + '" data-signoff-b="' + esc(entry.signoffB) + '"><th scope="row">AC-' + entry.id + '</th><td>' +
  anchor(join(repo, 'docs/reports', entry.owner + '.md'), entry.owner) +
  '</td><td>' + entry.phase + '</td><td>' + (entry.original || '待取证') + '</td><td>' +
  (entry.evidence || '待取证') + '</td><td>' + entry.signoff + '</td></tr>').join('\n');
const html = '<!doctype html>\n<html lang="zh-CN"><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Elsewhere 能力证据</title>' +
  '<style>:root{color-scheme:dark;color:#edf2f0;background:#18221e;font-family:system-ui,sans-serif}' +
  'body{margin:auto;max-width:1200px;padding:24px}a{color:#bde9ca}p{color:#c5d3ca}form{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:18px 0}' +
  'select{font:inherit;padding:5px 8px}table{border-collapse:collapse;width:100%}th,td{border-block-end:1px solid #45554b;padding:9px 12px;text-align:left;vertical-align:top}' +
  'th{white-space:nowrap}thead{background:#24372f}.wrapper{overflow:auto}td p{margin:0 0 5px}.original-context{font-size:.92em}' +
  'figure{margin:0 0 10px;min-height:210px}figure img,figure video{display:block;width:min(28vw,320px);min-width:160px;height:180px;object-fit:contain}</style>' +
  '<body><h1>Elsewhere 能力证据</h1><p>' + esc(summary) + '</p>' +
  '<p>语音 AI-02 本次排除。严格分列签收单 A（依据只读原版源码 537c21c 与体素候选 M_RC1/5f786281 普通入口 B3 实测）与签收单 B（UE 5.8 实机对照，保持 pending-UE-live-bench，绝不混签）。全程 realModelCalls: 0。</p><p>' +
  anchor(sceneMapFile, '原版机位和证据等级') + ' · ' +
  anchor(join(repo, 'docs/reports/H-performance.md'), '时延与帧率原始样本') + '</p><form>' +
  picker('group', '分组', order.map(key => option(key, groups.get(key)![0] + ' · ' + groups.get(key)![1]))) +
  picker('phase', '阶段', [...new Set(entries.map(item => item.phase))].sort().map(value => option(value))) +
  picker('state', '证据状态', ['签收单A通过', '有判定记录', '有体素证据', '有原版证据', '待取证'].map(value => option(value))) +
  picker('verdict', '签收单B判定', [...verdicts, '待签收'].map(value => option(value))) +
  '</form><div class="wrapper"><table><thead><tr><th>能力</th><th>工作单</th><th>阶段</th><th>原版证据</th>' +
  '<th>体素侧证据</th><th>对照判定（签收单 A / B 分列）</th></tr></thead><tbody>\n' + rows + '\n</tbody></table></div>' +
  '<script>const filters=["group","phase","state","verdict"].map(id=>document.getElementById(id));' +
  'const rows=document.querySelectorAll("tbody tr");for(const filter of filters) filter.addEventListener("change",()=>{' +
  'for(const row of rows) row.hidden=filters.some(({id,value})=>value&&row.dataset[id]!==value);});</script></body></html>\n';
mkdirSync(dirname(report), { recursive: true });
writeFileSync(report, html);
console.log(relative(repo, report) + ' · ' + summary);
