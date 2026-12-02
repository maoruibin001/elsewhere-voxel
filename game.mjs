import { createPrairieScene } from './scene.mjs';
import { startVoiceCapture } from './voice.mjs';
import { initialWorldState, planWorldCommand } from './world-state.mjs';
import { openWorldStore } from './world-store.mjs';

const $ = id => document.getElementById(id);
const canvas = $('world');
const field = $('command');
const send = $('send');
const commandRoute = $('command-route');
const modelStatus = $('model-status');
const mic = $('microphone');
const voiceStatus = $('voice-status');
const geometry = { width: 5, depth: 5.5, floorHeight: 2.25, maxFloors: 2 };
const doorColors = { 红: '#aa3a2b', 蓝: '#315ebf', 绿: '#307e57', 黄: '#cb9129', 棕: '#995d39' };
const doorLabels = Object.fromEntries(Object.entries(doorColors).map(([label, color]) => [color, label + '色']));
const keys = new Set();
let scene;
let store;
let voice;
let changing = false;
let audioChanging = false;
let lastReceipt = null;
let latestFrame = null;
let modelStatusVersion = 0;
let moduleRuntime;
let running = true;

function interpret(text) {
  const phrase = text.normalize('NFKC').replace(/[\s，。！？、,.!?]/gu, '');
  if (/^(?:请)?(?:帮我)?(?:在我?前面)?(?:建造|造|建|搭)(?:一间|一座|一个)?(?:能走进去的)?(?:小屋|木屋|房子)$/.test(phrase))
    return { type: 'build' };
  if (/^(?:(?:给|把)?(?:刚才那间|刚才的小屋|那间小屋|小屋|房子))?(?:再)?加一层(?:保留原来的门|别动门)?$/.test(phrase))
    return { type: 'add-floor' };
  if (/^(?:撤销|撤回)(?:刚才(?:的操作|那次)?|上一步|上一笔)?$/.test(phrase))
    return { type: 'undo' };
  const paint = phrase.match(/^(?:把|将)(?:刚才那间的|小屋的|房子的)?门(?:改成|刷成|涂成|改为)([红蓝绿黄棕])(?:色)?$/);
  if (paint) return { type: 'paint-door', color: doorColors[paint[1]] };
  return null;
}

function message(kind, text) {
  const row = document.createElement('p');
  row.dataset.kind = kind;
  row.textContent = text;
  $('messages').append(row);
  $('messages').scrollTop = $('messages').scrollHeight;
}

function houseTitle(house) {
  return '小屋 ' + house.id.slice('house-'.length);
}

function refresh() {
  if (!scene || !store) return;
  const state = store.state;
  const house = state.houses.find(current => current.id === state.lastHouseId);
  const floor = house ? scene.inside(house) : 0;
  $('property').textContent = house
    ? houseTitle(house) + ' · ' + house.floors + ' 层 · ' + (doorLabels[house.doorColor] ?? house.doorColor) + '门框'
    : '草原里还没有小屋';
  $('location').textContent = floor ? (floor === 2 ? '在小屋二层' : '在小屋一层') : '在草原';
  $('save-status').textContent = state.revision ? '已保存 · 版本 ' + state.revision : '本地新档';
  window.elsewhereObservation = Object.freeze({
    engineSha: 'aca315b7e93a50ce3266c2432e82171bde1073e0',
    modelingGitlink: '77f74892193cbf5fc4f57b839b5450b6a0fb60bb',
    revision: state.revision, house, count: state.houses.length, floor, player: scene.position(),
    receipt: lastReceipt, frame: latestFrame, ...scene.observe(),
  });
}

function controls() {
  field.disabled = !store || changing;
  send.disabled = !store || changing;
  commandRoute.disabled = !store || changing;
  mic.disabled = !store || changing || audioChanging;
}

function outcome(command, state, receipt) {
  const house = state.houses.find(current => current.id === receipt.houseId);
  if (command.type === 'build') return houseTitle(house) + '已经建好，沿小路穿过门洞就能进去。';
  if (command.type === 'add-floor') return houseTitle(house) + '已加到二层。进门后右侧是楼梯。';
  if (command.type === 'paint-door') return houseTitle(house) + '的门框已改为' + doorLabels[house.doorColor] + '。';
  return house ? '已撤销上一次编辑。' + houseTitle(house) + '现在是' + house.floors + '层。' : '已撤销刚才的建造。';
}

async function planningService() {
  const [{ startGameModules }, { PlannerService }] = await Promise.all([
    import('./game.js'),
    import('./src/contracts/services/planner.js'),
  ]);
  moduleRuntime ??= startGameModules();
  return (await moduleRuntime).read(PlannerService);
}

function setChanging(value) {
  changing = value;
  if (value) keys.clear();
  scene?.setPending(value);
  controls();
}

async function submit(text, origin) {
  if (changing || !store || !text.trim()) return;
  const input = text.trim();
  message('player', input);
  let command, requestId, modelRoute;
  if (origin === 'text' && commandRoute.value === 'codex') {
    requestId = crypto.randomUUID();
    modelStatusVersion++;
    modelStatus.hidden = false;
    modelStatus.textContent = '正在等待真实模型';
    setChanging(true);
    try {
      const planner = await planningService();
      if (!running) return;
      const plan = await planner.plan(requestId, input);
      if (!running) return;
      if (!plan.ok) {
        modelStatus.textContent = '真实模型未完成规划';
        message('error', plan.message);
        return;
      }
      modelRoute = plan.route;
      modelStatus.textContent = 'Codex · ' + modelRoute.model;
      if (plan.result.kind === 'clarification') {
        message('mimi', plan.result.message);
        return;
      }
      command = plan.result.command;
    } catch {
      if (!running) return;
      modelStatus.textContent = '真实模型连接失败';
      message('error', '未能连接真实模型，请检查 MIMI Codex 配置后重试。');
      return;
    } finally {
      if (running) setChanging(false);
    }
  } else {
    command = interpret(input);
  }
  if (!command) {
    message('error', '我还没有听懂。可以说“造一间小屋”“给刚才那间加一层”“把门刷成蓝色”或“撤销刚才的操作”。');
    return;
  }
  const before = store.state;
  const plan = planWorldCommand(before, command, {
    anchor: scene.buildAnchor(), player: scene.position(), houseGeometry: geometry,
  });
  if (!plan.ok) {
    message('error', plan.message);
    return;
  }
  setChanging(true);
  try {
    requestId ??= crypto.randomUUID();
    const fingerprint = JSON.stringify({ command, revision: before.revision });
    await scene.apply(before, plan.nextState);
    const committed = await store.commit({
      requestId, fingerprint, expectedRevision: before.revision, nextState: plan.nextState, receipt: plan.receipt,
    });
    if (!committed.ok) throw new Error(committed.message);
    lastReceipt = { ...committed.receipt, requestId, origin, status: 'committed' };
    if (modelRoute) lastReceipt.modelRoute = modelRoute;
    latestFrame = await scene.renderCommitted();
    message('mimi', outcome(command, committed.state, committed.receipt));
    field.value = '';
    refresh();
    canvas.focus();
  } catch (error) {
    const authoritative = store.state;
    try {
      scene.close();
      scene = await createPrairieScene(canvas);
      await scene.apply(initialWorldState(), authoritative);
      latestFrame = await scene.renderCommitted();
      message('error', authoritative.revision === before.revision
        ? '操作未保存，已恢复上次提交。' + error.message
        : '操作已保存，画面已重新同步。');
      refresh();
    } catch {
      await store.close();
      store = null;
      message('error', '世界暂时无法恢复。请刷新以打开最近的存档。');
    }
  } finally {
    if (running) setChanging(false);
  }
}

commandRoute.addEventListener('change', async () => {
  const version = ++modelStatusVersion;
  modelStatus.hidden = commandRoute.value !== 'codex';
  if (modelStatus.hidden) return;
  modelStatus.textContent = '正在检查 MIMI Codex 配置';
  try {
    const status = await (await planningService()).status();
    if (!running || version !== modelStatusVersion) return;
    modelStatus.textContent = status.configured ? '已配置 Codex · ' + status.model : '尚未配置 MIMI Codex';
  } catch {
    if (running && version === modelStatusVersion) modelStatus.textContent = '真实模型接入不可用';
  }
});

$('command-form').addEventListener('submit', event => {
  event.preventDefault();
  void submit(field.value, 'text');
});
mic.addEventListener('click', async () => {
  if (audioChanging || changing) return;
  audioChanging = true;
  controls();
  try {
    if (!voice) {
      voiceStatus.textContent = '正在准备本地听写…';
      voice = await startVoiceCapture(partial => {
        voiceStatus.textContent = partial ? '正在听 · ' + partial : '正在听，请说一条指令';
      });
      mic.textContent = '结束说话';
      mic.setAttribute('aria-pressed', 'true');
      voiceStatus.textContent = '正在听，请说一条指令';
      return;
    }
    const current = voice;
    voice = null;
    mic.textContent = '开始说话';
    mic.removeAttribute('aria-pressed');
    voiceStatus.textContent = '正在识别…';
    const transcript = await current.stop();
    voiceStatus.textContent = transcript ? '已听到 · ' + transcript : '没有听到清楚的指令';
    if (transcript) {
      field.value = transcript;
      await submit(transcript, 'voice');
    }
  } catch (error) {
    voice = null;
    mic.textContent = '开始说话';
    mic.removeAttribute('aria-pressed');
    voiceStatus.textContent = error.name === 'NotAllowedError' ? '麦克风尚未授权，可使用文字。' : error.message;
  } finally {
    audioChanging = false;
    controls();
  }
});

const movement = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space']);
window.addEventListener('keydown', event => {
  if (event.target !== canvas && event.target !== document.body) return;
  if (movement.has(event.code)) {
    event.preventDefault();
    keys.add(event.code);
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());
let drag;
canvas.addEventListener('pointerdown', event => {
  canvas.focus();
  drag = [event.clientX, event.clientY];
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (!drag || !scene || changing) return;
  scene.turn(event.clientX - drag[0], event.clientY - drag[1]);
  drag = [event.clientX, event.clientY];
  scene.presentMotion();
});
for (const event of ['pointerup', 'lostpointercapture']) canvas.addEventListener(event, () => { drag = undefined; });

function animate() {
  if (!running) return;
  if (scene && !changing && scene.move(keys)) {
    scene.presentMotion();
    refresh();
  }
  requestAnimationFrame(animate);
}

window.addEventListener('pagehide', () => {
  running = false;
  keys.clear();
  void moduleRuntime?.then(runtime => runtime.dispose()).catch(() => {});
  scene?.close();
  void store?.close();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload();
});

try {
  store = await openWorldStore({ slot: 'prairie', initialState: initialWorldState() });
  scene = await createPrairieScene(canvas);
  await scene.apply(initialWorldState(), store.state);
  latestFrame = await scene.renderCommitted();
  refresh();
  controls();
  message('mimi', store.state.houses.length ? '已打开上次的草原。你可以继续修改原来的小屋。'
    : '你可以说“造一间小屋”，再沿小路走进去。');
  canvas.focus();
  requestAnimationFrame(animate);
} catch (error) {
  await store?.close();
  store = null;
  $('save-status').textContent = '未打开存档';
  message('error', error.message);
}
