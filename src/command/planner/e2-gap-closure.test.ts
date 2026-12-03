import assert from 'node:assert/strict';
import test from 'node:test';
import { fireWeatherAuthorization, readModelFireWeatherContext } from './fire-weather-candidate.ts';
import { isModelOutputFor, parseModelOutput } from './protocol.ts';

test('E2-11 authorizes ignition, rain, and compass wind directions while isolating coordinates', () => {
  assert.deepEqual(fireWeatherAuthorization('在这里点火'), { kind: 'ignite-here' });
  assert.deepEqual(fireWeatherAuthorization('下雨，东风改成西风'), {
    kind: 'weather',
    rain: 'start',
    windToward: 'east',
  });
  assert.deepEqual(fireWeatherAuthorization('把风改成从东向西'), {
    kind: 'weather',
    windToward: 'west',
  });
  assert.deepEqual(fireWeatherAuthorization('如果下雨就点火'), { kind: 'clarify' });

  const scope = readModelFireWeatherContext(
    { proposal: { kind: 'weather', rain: 'start', windToward: 'east' } },
    '下雨，东风改成西风',
  );
  assert.ok(scope);
  const raw = JSON.stringify({
    action: 'fire-weather',
    color: null,
    message: null,
    fireWeather: { kind: 'weather', rain: 'start', windToward: 'east' },
  });
  const parsed = parseModelOutput(raw, false, undefined, undefined, undefined, undefined, undefined, scope);
  assert.deepEqual(parsed, {
    kind: 'fire-weather',
    fireWeather: { kind: 'weather', rain: 'start', windToward: 'east' },
  });
  assert.equal(isModelOutputFor(raw, parsed!, false, undefined, undefined, undefined, undefined, undefined, scope), true);
});
