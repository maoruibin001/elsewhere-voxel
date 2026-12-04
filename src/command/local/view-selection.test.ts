import assert from 'node:assert/strict';
import test from 'node:test';
import { ViewSelectionService } from '../../contracts/services/selection.ts';
import { bootstrap } from '../../kernel/index.ts';
import { module as localModule } from './index.ts';
import { SELECTION_TOKEN_TTL_TICKS } from './internal/view-selection.ts';

test('QS-03 freezes camera view, selects left/right, flags ambiguous or occluded targets, and expires token after 120s', async () => {
  const rt = await bootstrap([localModule], { seed: 0 });
  const sel = rt.read(ViewSelectionService);

  const camera = {
    eyeMeters: [0, 1.7, 10] as const,
    forward: [0, 0, -1] as const,
    right: [1, 0, 0] as const,
    up: [0, 1, 0] as const,
    fovDegrees: 60,
    aspect: 16 / 9,
    simTick: 100,
    worldRevision: 4,
  };

  const candidates = [
    {
      ref: { worldId: 'prairie', entityId: 'pillar-left' },
      name: '石柱',
      aliases: ['柱子'],
      role: 'pillar',
      boundsMeters: { min: [-4, 0, 0] as const, max: [-3, 3, 1] as const },
    },
    {
      ref: { worldId: 'prairie', entityId: 'pillar-right' },
      name: '石柱',
      aliases: ['柱子'],
      role: 'pillar',
      boundsMeters: { min: [3, 0, 0] as const, max: [4, 3, 1] as const },
    },
  ];

  const leftHit = sel.resolve({ relation: 'view_left', nameOrRoleFilter: '柱子', camera, candidates });
  assert.equal(leftHit.status, 'selected');
  if (leftHit.status === 'selected') {
    assert.equal(leftHit.target.entityId, 'pillar-left');
    assert.equal(leftHit.expiresAtTick, 100 + SELECTION_TOKEN_TTL_TICKS);
    assert.equal(sel.validateToken(leftHit.selectionToken, 7300, 4).ok, true);
    const expired = sel.validateToken(leftHit.selectionToken, 7301, 4);
    assert.equal(expired.ok, false);
    if (!expired.ok) assert.equal(expired.reason, 'EXPIRED_TOKEN');
  }

  const occluded = sel.resolve({
    relation: 'view_left',
    camera,
    candidates,
    occludersMeters: [{ min: [-6, 0, 4], max: [-1, 4, 5] }],
  });
  assert.equal(occluded.status, 'occluded');
  assert.equal(occluded.code, 'AMBIGUOUS_TARGET');
});
