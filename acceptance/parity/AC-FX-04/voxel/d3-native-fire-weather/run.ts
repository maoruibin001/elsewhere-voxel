import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import type { FireWeatherChange, FireWeatherPreparedChange, FireWeatherSession } from '../../../../../src/contracts/services/fire-weather.ts';
import type { WaterColumnSample, WaterPreparedChange } from '../../../../../src/contracts/services/water-world.ts';
import type { ModuleDef } from '../../../../../src/contracts/kernel.ts';

const [stageArg, outputArg] = process.argv.slice(2);
assert.ok(stageArg && outputArg);
const stage = resolve(stageArg), output = resolve(outputArg);
const manifest = JSON.parse(await readFile(join(stage, 'candidate-manifest.json'), 'utf8'));
assert.equal(manifest.trackedClean, true);
await mkdir(output, { recursive: true });
const server = spawn(process.execPath, ['serve.mjs'], { cwd: stage, env: { ...process.env, EW_PROBE_PORT: '0' },
  stdio: ['ignore', 'pipe', 'inherit'] });
const lines = createInterface({ input: server.stdout! });
const errors: string[] = [];
let browser;
try {
  const [port] = await once(lines, 'line', { signal: AbortSignal.timeout(10_000) });
  browser = await chromium.launch({ channel: 'chrome', headless: false });
  const context = await browser.newContext({ viewport: { width: 680, height: 400 },
    recordVideo: { dir: output, size: { width: 680, height: 400 } } });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204 }));
  await page.goto('http://127.0.0.1:' + Number(port) + '/perf/runner/browser.html');
  await page.evaluate(async () => {
    const [{ bootstrap }, { module: simulation }, { FireWeatherService }, { WaterWorldService }, { openFireWeatherRenderProbe }] =
      await Promise.all([
        import('/src/kernel/index.js' as string), import('/src/sim/index.js' as string),
        import('/src/contracts/services/fire-weather.js' as string), import('/src/contracts/services/water-world.js' as string),
        import('/src/render/internal/fire-weather-render-probe.js' as string),
      ]);
    const jobs: { current?: (tick: number) => void } = {};
    const admit: ModuleDef = { id: 'd3-fire-weather-probe-admit',
      install(ctx) { ctx.schedule({ id: 'd3-fire-weather-probe-admit.apply', phase: 'admit',
        run({ simTick }) { jobs.current?.(simTick); } }); } };
    const seed = 1931;
    const host = await bootstrap([simulation, admit], { seed });
    const extent = 16;
    const barriers = new Uint8Array(extent * extent).fill(1);
    const wetCoordinate = { x: -3, z: 0 };
    barriers[wetCoordinate.x + 8 + (wetCoordinate.z + 8) * extent] = 0;
    const water = host.read(WaterWorldService).open({ regionId: 'wet-pocket', worldRevision: 0, seed,
      width: extent, height: extent, originCellX: -8, originCellZ: -8, metersPerCell: .5, metersPerHeightUnit: .01,
      floor: new Int32Array(extent * extent), barriers });
    const sample = {} as WaterColumnSample;
    const terrain = { groundMeters: new Float64Array(625), present: new Uint8Array(625).fill(1) };
    const field: FireWeatherSession = host.read(FireWeatherService).open({ worldRevision: 0,
      readWaterSurface(x: number, z: number) {
        return water.sampleColumn(Math.floor(x / .5), Math.floor(z / .5), sample) && sample.wet ? sample.surfaceMeters : -Infinity;
      },
    });
    const viewport = await openFireWeatherRenderProbe(field, seed);
    let revision = 0;
    const read = () => viewport.read();
    function climate(next: Partial<FireWeatherChange>, waterInlet = false) {
      const fireReady = field.prepare({ expectedRevision: revision, worldRevision: revision + 1, ...next });
      if (!fireReady.ok) throw new Error('Cannot prepare field revision: ' + fireReady.reason);
      let waterReady: WaterPreparedChange | undefined;
      if (waterInlet) {
        const result = water.prepare({ expectedRevision: 0, worldRevision: revision + 1,
          sources: [{ kind: 'set', source: { id: 'wet-pocket-inlet', cellX: wetCoordinate.x, cellZ: wetCoordinate.z,
            targetDepthUnits: 25, maxUnitsPerTick: 25 } }] });
        if (!result.ok) throw new Error('Cannot prepare wet pocket: ' + result.reason);
        waterReady = result.prepared;
      }
      jobs.current = (tick: number) => {
        if (waterReady && !water.publish(waterReady, tick).ok) throw new Error('Cannot publish the actual water field');
        if (!field.publish(fireReady.prepared as FireWeatherPreparedChange, tick).ok) throw new Error('Cannot publish finished fire field');
        jobs.current = undefined;
      };
      host.stepTo(host.simTick + 2);
      revision++;
    }
    async function phase(index: number) {
      if (index === 1) {
        climate({ sources: [
          { kind: 'set', source: { id: 'grass-west', originMeters: [-1.4, 0, .15], radiusMeters: 1.6,
            speedMetersPerSecond: .78, depthMeters: 1 }, terrain },
          { kind: 'set', source: { id: 'grass-east', originMeters: [1.4, 0, .15], radiusMeters: 1.6,
            speedMetersPerSecond: .78, depthMeters: 1 }, terrain },
        ] });
        host.stepTo(host.simTick + 42);
      } else if (index === 2) climate({}, true);
      else if (index === 3) climate({ weather: { rainRate: .4, windSpeedMetersPerSecond: 16, windYawDegrees: 0 } });
      else if (index === 4) climate({ weather: { windYawDegrees: 180 } });
      else if (index === 5) climate({ weather: { rainRate: .85 } });
      else if (index === 6) climate({ weather: { rainRate: 0 } });
      const frame = await read();
      const authority = field.read();
      if (!authority) throw new Error('No actual fire field');
      const outside = { waterDepthMeters: 0 };
      const wet = field.sampleAt(-1.4, 0, .15, outside as never);
      return { frame, authority, wet: wet ? outside : null, water: water.account() };
    }
    Object.assign(window, { ownedWeather: { phase, async move() {
      for (let frame = 0; frame < 10; frame++) {
        host.stepTo(host.simTick + 2);
        await viewport.drawMotion();
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      }
    }, close() { viewport.dispose(); host.dispose(); } } });
  });
  const names = ['01-dry', '02-fire-both', '03-real-water', '04-eastward-rain', '05-westward-rain', '06-heavy-rain', '07-stopped'];
  const steps = [];
  for (const [index, name] of names.entries()) {
    const read = await page.evaluate(index => Reflect.get(window, 'ownedWeather').phase(index), index);
    await page.locator('canvas').screenshot({ path: join(output, name + '.png') });
    steps.push({ name, ...read });
    await page.evaluate(() => Reflect.get(window, 'ownedWeather').move());
    await page.waitForTimeout(500);
  }
  await page.evaluate(() => Reflect.get(window, 'ownedWeather').close());
  const video = page.video();
  await context.close();
  if (video) await rename(await video.path(), join(output, 'session.webm'));
  await writeFile(join(output, 'readback.json'), JSON.stringify({ candidate: manifest.gameSha, sdk: manifest.sdkDigest,
    chrome: browser.version(), scope: 'isolated real F and WaterWorld with native WebGPU weather', realModelCalls: 0,
    steps, errors,
  }, null, 2) + '\n');
  assert.deepEqual(errors, []);
  const frame = (i: number) => steps[i]!.frame;
  const rain = (i: number) => frame(i).instances.find((binding: { semanticClass: string }) => binding.semanticClass === 'environment/rain');
  assert.equal(frame(0).frame.burningCells, 0);
  assert.ok(frame(1).frame.burningCells > 1);
  assert.equal(frame(1).instances.length, 2);
  assert.ok(steps[2]!.wet.waterDepthMeters > 0 && !steps[2]!.wet.burning);
  assert.ok(steps[2]!.authority.sources[1].waterCoveredCells > 0);
  assert.equal(frame(3).frame.rainDrops, 64);
  assert.equal(frame(4).frame.rainDrops, 64);
  assert.ok(rain(3).firstDirectionX > 0 && rain(4).firstDirectionX < 0);
  assert.equal(rain(3).entity, rain(4).entity);
  assert.notEqual(frame(3).colorHash, frame(4).colorHash);
  assert.ok(rain(3).coveredPixels > 0 && rain(4).coveredPixels > 0);
  assert.equal(frame(5).frame.burningCells, 0);
  assert.equal(frame(5).instances.length, 1);
  assert.equal(frame(5).frame.rainDrops, 136);
  assert.equal(frame(6).frame.rainDrops, 0);
  assert.ok(frame(6).frame.burningCells > 0);
  assert.equal(rain(6), undefined);
  for (const step of steps) {
    assert.equal(step.frame.frame.simTick, step.authority.simTick);
    assert.equal(step.frame.instances.filter((binding: { semanticClass: string }) => binding.semanticClass === 'environment/fire')
      .reduce((sum: number, binding: { activeRows: number }) => sum + binding.activeRows, 0),
      step.authority.sources.reduce((sum: number, source: { burningCells: number }) => sum + source.burningCells, 0));
    for (const binding of step.frame.instances) {
      assert.ok(binding.coveredPixels > 0, 'Every active source in the fixed camera must occupy visible pixels');
    }
  }
} catch (error) {
  await writeFile(join(output, 'error.json'), JSON.stringify({ errors, error: error instanceof Error ? error.stack : String(error) }, null, 2) + '\n');
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  lines.close();
}
