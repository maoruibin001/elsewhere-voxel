import assert from 'node:assert/strict';
import test from 'node:test';
import { ArenaService } from '../../contracts/services/arena.ts';
import { Levels } from '../../contracts/services/levels.ts';
import { bootstrap } from '../../kernel/index.ts';
import { module as arenaModule } from './index.ts';

test('CA-01..06 combat arena reset, triggers, crate vs actor capture, locomotion routes, targets, and patrol loop', async () => {
  let hasArenaLevel = false;
  const rt = await bootstrap([
    arenaModule,
    { id: 'arena-probe', install(ctx) { hasArenaLevel = !!ctx.registry(Levels).get('combat-arena@1'); } },
  ], { seed: 5 });
  assert.equal(hasArenaLevel, true);
  const arena = rt.read(ArenaService);

  const initial = arena.resetMatch(11);
  assert.equal(initial.score.red, 0);

  // CA-02: West track & gantry sensor enter/exit
  arena.moveActor('player-1', 'foot', [-32, 0, 14]);
  arena.moveActor('player-1', 'foot', [-32, 0, -14]);
  const trig = arena.readMatch().triggers;
  assert.ok(trig.some((t) => t.zoneId === 'gantry-sensor' && t.event === 'enter'));
  assert.ok(trig.some((t) => t.zoneId === 'gantry-sensor' && t.event === 'exit'));
  assert.ok(trig.some((t) => t.zoneId === 'assembly-bench' && t.event === 'enter'));

  // CA-03: Pushing crate onto capture pad sets crateOnPlatform without advancing actor captureProgress
  const pushed = arena.pushMidfieldCrate([12, 0, 0]);
  assert.equal(pushed.onCapturePad, true);
  rt.stepTo(30);
  assert.equal(arena.readMatch().captureProgress, 0);

  // CA-04: South trench wheel blocked vs track crosses
  const wheelTrench = arena.moveActor('buggy', 'wheel', [0, 0, 40]);
  const trackTrench = arena.moveActor('tank', 'track', [0, 0, 40]);
  assert.equal(wheelTrench.positionMeters[2], 33.5);
  assert.equal(trackTrench.positionMeters[2], 40);

  // CA-05: East range material resistance & fortress boundary clamp
  const woodHit = arena.hitRangeTarget('target-wood', 100)!;
  const armorHit = arena.hitRangeTarget('target-armor', 100)!;
  assert.equal(woodHit.destroyed, true);
  assert.equal(armorHit.destroyed, false);
  const clamped = arena.moveActor('player-1', 'foot', [999, 0, 0]);
  assert.equal(clamped.insideFortressBounds, false);

  // CA-06: Patrol sector alert lock
  arena.moveActor('player-1', 'foot', [30, 0, -25]);
  rt.stepTo(60);
  assert.equal(arena.readMatch().patrolUnits[1]?.alertTargetId, 'player-1');
});
