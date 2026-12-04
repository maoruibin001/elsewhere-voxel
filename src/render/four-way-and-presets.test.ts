import assert from 'node:assert/strict';
import test from 'node:test';
import { environmentRender } from './internal/environment-render.ts';
import {
  buildFireWeatherSurfaceRoster, buildFourWayReviewCameras, createFireWeatherPrepareReceiptTracker,
} from './internal/four-way-review.ts';

test('FX-05 presets include daylight, golden-hour, night, dense-fog, and capture-neutral', () => {
  const ids = environmentRender.presets().map((p) => p.id);
  assert.deepEqual(ids, ['daylight', 'golden-hour', 'night', 'dense-fog', 'capture-neutral']);
});

test('QS-06 & I-04 four-way S3 cameras and fire-weather surface roster produce stable IDs and filter non-sampled frames', () => {
  const cams = buildFourWayReviewCameras({ centerMeters: [4, 1.5, -2], radiusMeters: 12, heightMeters: 6 });
  assert.equal(cams.length, 4);
  assert.deepEqual(cams.map((c) => c.direction), ['east', 'south', 'west', 'north']);

  const roster = buildFireWeatherSurfaceRoster(['f2', 'f1'], ['rain-main']);
  assert.equal(roster.length, 3);
  assert.equal(roster[0]!.sourceId, 'f1');
  assert.equal(roster[2]!.kind, 'rain-band');

  const tracker = createFireWeatherPrepareReceiptTracker();
  tracker.recordFrame(1, 10, 1, 3, false);
  tracker.recordFrame(2, 12, 1, 3, true);
  assert.equal(tracker.allReceipts().length, 2);
  assert.equal(tracker.sampledFrames().length, 1);
  assert.equal(tracker.sampledFrames()[0]!.frameId, 2);
});
