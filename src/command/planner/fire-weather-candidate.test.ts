import assert from 'node:assert/strict';
import test from 'node:test';
import { fireWeatherAuthorization, readModelFireWeather, readModelFireWeatherContext } from './fire-weather-candidate.ts';

const mixedWeather = '下雨，东风改成西风';
const rainMixed = { kind: 'weather', rain: 'start', windToward: 'east' } as const;
const ignition = { kind: 'ignite-here', targetRef: 'f1' } as const;

test('FX-03 recognizes only implicit or explicit ignition at the player’s actual location', () => {
  for (const words of ['点火', '在这里点火', '请帮我在我脚下点火吧。', '现在就地点火', '原地点火！', '点燃脚下的干草']) {
    assert.deepEqual(fireWeatherAuthorization(words), { kind: 'ignite-here' }, words);
  }
  for (const words of ['在喷泉旁点火', '离我三米处点火', '在(1,0,2)点火', '在火源fire-8点火', '请点燃东门的地面']) {
    assert.deepEqual(fireWeatherAuthorization(words), { kind: 'clarify' }, words);
  }
});

test('FX-04 start, stop and one combined rain-and-wind transaction retain only the named changes', () => {
  for (const words of ['下雨', '开始降雨', '让当前草原下雨', '请现在下雨']) {
    assert.deepEqual(fireWeatherAuthorization(words), { kind: 'weather', rain: 'start' }, words);
  }
  for (const words of ['停雨', '停止降雨', '让雨停下来', '把雨停掉']) {
    assert.deepEqual(fireWeatherAuthorization(words), { kind: 'weather', rain: 'stop' }, words);
  }
  for (const words of [mixedWeather, '请下雨，并把东风改成西风', '下雨并把东风改成西风', '东风改成西风；开始下雨']) {
    assert.deepEqual(fireWeatherAuthorization(words), rainMixed, words);
  }
  assert.deepEqual(fireWeatherAuthorization('停雨，风改成南风'), { kind: 'weather', rain: 'stop', windToward: 'north' });
});

test('FX-04 a wind name gives its origin while directed wording gives the destination', () => {
  const cases = new Map([
    ['东风改成西风', 'east'], ['西风改为东风', 'west'], ['刮北风', 'south'], ['风向设为南风', 'north'],
    ['把风改成从东向西', 'west'], ['让风从西吹向东', 'east'], ['把风从南吹向北', 'north'],
    ['把风向改成由北吹往南', 'south'], ['风向西吹', 'west'], ['把风改成向北吹', 'north'],
  ]);
  for (const [words, windToward] of cases) {
    assert.deepEqual(fireWeatherAuthorization(words), { kind: 'weather', windToward }, words);
  }
  assert.deepEqual(fireWeatherAuthorization('风从东吹向南'), { kind: 'clarify' });
});

test('FX-03/04 quoted, conditional, mixed or over-specified requests authorize only clarification', () => {
  for (const words of [
    '别在这里点火', '如果安全，在这里点火', '复述「这里点火」', '可以下雨吗？', '如果无人就停雨',
    '下雨，下雨', '下雨，停雨', '吹西风，吹东风', '在这里点火，下雨', '点火，给火盆点燃',
    '下雨，顺便去造一间小屋', '造一个台阶，顺便下雨', '下雨，把地面换成石灰石', '先在这里引水，再在这里点火',
    '下雨，雨强1.2', '风向设为180', '吹西风，风速设为50', '吹西风，删除 fire-1', '下雨，如果没人',
  ]) assert.deepEqual(fireWeatherAuthorization(words), { kind: 'clarify' }, words);
});

test('FX-03/04 unrelated water, material, object-flame, read and image text stay on their existing routes', () => {
  for (const words of [
    '在我这里引一处水源', '在会着火的地面上引水', '移除最近的水源', '把地面改成石灰石',
    '把柱身改成青铜，地面用石灰石', '把门框改成蓝色', '点燃蓝焰盆', '给火盆点火', '给火炬点火',
    '查看现在是否下雨', '读取原件在当前火格的状态', '描述参考图里的下雨画面', '制作一个下雨效果',
    '造一台扇风机', '现在把我送到西门', '查找庭院墙壁',
  ]) assert.equal(fireWeatherAuthorization(words), null, words);
});

test('FX-03/04 unbound, ambiguous, changed and competing proposals cannot add any authority', () => {
  assert.equal(readModelFireWeatherContext(undefined, '点火'), undefined);
  assert.deepEqual(readModelFireWeatherContext({ proposal: null }, '点火'), { proposal: null });
  assert.deepEqual(readModelFireWeatherContext({ proposal: ignition }, '点火'), { proposal: ignition });
  assert.deepEqual(readModelFireWeatherContext({ proposal: rainMixed }, mixedWeather), { proposal: rainMixed });
  assert.deepEqual(readModelFireWeatherContext({ proposal: null }, '如果合适就下雨'), { proposal: null });
  assert.equal(readModelFireWeatherContext({ proposal: rainMixed }, '如果合适就下雨'), undefined);
  assert.equal(readModelFireWeatherContext({ proposal: null }, '造一间小屋'), undefined);
  assert.equal(readModelFireWeatherContext({ proposal: { ...ignition, targetRef: 'f2' } }, '点火'), undefined);
  assert.equal(readModelFireWeatherContext({ proposal: { ...rainMixed, rain: 'stop' } }, mixedWeather), undefined);
  assert.equal(readModelFireWeatherContext({ proposal: { ...rainMixed, windToward: 'west' } }, mixedWeather), undefined);
  assert.equal(readModelFireWeatherContext({ proposal: rainMixed, worldVersion: 7 }, mixedWeather), undefined);
  assert.equal(readModelFireWeatherContext({ proposal: { ...ignition, coordinates: [0, 0, 0] } }, '点火'), undefined);
  assert.equal(readModelFireWeatherContext({ proposal: { ...rainMixed, rainRate: 1 } }, mixedWeather), undefined);
});

test('FX-03/04 model repeats the exact validated proposal and cannot supply world handles or simulator fields', () => {
  assert.deepEqual(readModelFireWeather(rainMixed, { proposal: rainMixed }), rainMixed);
  assert.deepEqual(readModelFireWeather(ignition, { proposal: ignition }), ignition);
  assert.equal(readModelFireWeather(rainMixed, { proposal: null }), undefined);
  for (const bad of [
    { kind: 'weather', rain: 'start' }, { ...rainMixed, yaw: 0 }, { ...rainMixed, windSpeed: 2 },
    { kind: 'weather', rain: 'start', windToward: 'west' }, { ...rainMixed, windToward: 'north' },
    { ...rainMixed, undo: true }, { ...rainMixed, world: 'prairie' }, ignition,
  ]) assert.equal(readModelFireWeather(bad, { proposal: rainMixed }), undefined);
  for (const bad of [
    { kind: 'ignite-here', targetRef: 'f2' }, { kind: 'ignite-here', targetRef: 'fire-local-2' },
    { ...ignition, sourceId: 'fire-local-2' }, { ...ignition, targetPosition: [3, 0, 3] }, rainMixed,
  ]) assert.equal(readModelFireWeather(bad, { proposal: ignition }), undefined);
});
