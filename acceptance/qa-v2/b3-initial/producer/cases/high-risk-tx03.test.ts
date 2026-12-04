/**
 * TX-03 高风险规格差异可执行用例
 *
 * 原版固定源码 U:
 *   LC/LCTypes.cpp:63–68 (`LCValidId`), LC/LCSnapshot.cpp:60–98,125–145, LC/LCStore.cpp:344–379
 *   - 检查点名称必须满足 `LCValidId`：首字符 a–z，总长 1–128，仅小写字母/数字/单连字符，
 *     不允许空格、不允许尾连字符、不允许连续连字符 `--`
 *   - 保存检查点不增加世界修订；重名拒绝
 *   - 恢复检查点递增修订并记录自动前像；恢复几何包入玩家胶囊时拒绝
 *   - 可撤销最近一次检查点恢复
 *
 * 当前 V16 实现差异（B4 续轮已核）:
 *   - src/store/internal/world-store.ts:24–29 `checkpointName` 仅检查 trim 后 1..40 字符
 *   - 会错误接受「测试 档」「bad--name」「trailing-」「UpperStart」
 *   - 会错误拒绝 41..128 字符的合法小写 `LCValidId`（如 `'a'.repeat(41)`）
 *   因此双向命名差异用例在 V16 上必须真实 FAIL！
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { BrowserWorldState } from '../../../src/contracts/services/world.ts';
import { openWorld } from '../../../src/store/internal/world-store.ts';
import { installInMemoryWorldStorage } from '../harness/fake-idb.ts';

function initialPrairieState(): BrowserWorldState {
  return {
    schemaVersion: 1,
    revision: 0,
    nextHouseNumber: 1,
    lastHouseId: null,
    houses: [],
    undo: [],
  };
}

function validateState(state: BrowserWorldState) {
  return { ok: true as const, value: state };
}

test('TX-03-LIFECYCLE: 合法名称保存检查点不增修订、重名拒绝、改造→恢复→撤销恢复完整闭环、玩家占位时拒绝恢复', async () => {
  const restoreGlobals = installInMemoryWorldStorage();
  try {
    const store = await openWorld({
      slot: 'b3-tx03-lifecycle',
      initialState: initialPrairieState(),
      validateState,
      seed: 1,
    });
    try {
      // 1. 建房到 revision 1
      const builtState: BrowserWorldState = {
        schemaVersion: 1,
        revision: 1,
        nextHouseNumber: 2,
        lastHouseId: 'house-1',
        houses: [{ id: 'house-1', number: 1, x: 0, z: 0, floors: 1, doorColor: '#aa3a2b' }],
        undo: [],
      };
      const c1 = await store.commit({
        requestId: 'req-build-1',
        fingerprint: 'fp-1',
        expectedRevision: 0,
        nextState: builtState,
        receipt: { type: 'build', houseId: 'house-1', revision: 1 },
      });
      assert.equal(c1.ok, true);

      // 2. 保存命名检查点（不增修订）
      const saved = await store.saveCheckpoint('before-remodel');
      assert.equal(saved.ok, true);
      assert.equal(store.state.revision, 1, '保存检查点不得增加世界修订');

      // 3. 重名拒绝
      const dup = await store.saveCheckpoint('before-remodel');
      assert.equal(dup.ok, false);
      if (!dup.ok) assert.equal(dup.reason, 'CHECKPOINT_EXISTS');

      // 4. 修改世界到 revision 2（加层）
      const editedState: BrowserWorldState = {
        ...builtState,
        revision: 2,
        houses: [{ id: 'house-1', number: 1, x: 0, z: 0, floors: 2, doorColor: '#aa3a2b' }],
      };
      const c2 = await store.commit({
        requestId: 'req-edit-2',
        fingerprint: 'fp-2',
        expectedRevision: 1,
        nextState: editedState,
        receipt: { type: 'add-floor', houseId: 'house-1', revision: 2 },
      });
      assert.equal(c2.ok, true);

      // 5. 玩家位于受影响房屋内时，恢复检查点必须拒绝
      const unsafePlan = await store.planCheckpointRestore('before-remodel', { x: 0, z: 0 });
      assert.equal(unsafePlan.ok, false);
      if (!unsafePlan.ok) assert.equal(unsafePlan.reason, 'UNSAFE_PLAYER_POSITION');

      // 6. 玩家退至安全空地后恢复检查点（revision -> 3，floors -> 1）
      const restorePlan = await store.planCheckpointRestore('before-remodel', { x: 20, z: 20 });
      assert.equal(restorePlan.ok, true);
      if (restorePlan.ok) {
        const restored = await store.commit({
          requestId: 'req-restore-3',
          fingerprint: 'fp-3',
          expectedRevision: 2,
          nextState: restorePlan.nextState,
          receipt: restorePlan.receipt,
        });
        assert.equal(restored.ok, true);
        assert.equal(store.state.revision, 3);
        assert.equal(store.state.houses[0]?.floors, 1);
      }

      // 7. 撤销检查点恢复（revision -> 4，floors -> 2）
      const undoPlan = await store.planUndoCheckpointRestore({ x: 20, z: 20 });
      assert.ok(undoPlan && undoPlan.ok, '应存在可撤销的检查点恢复前像');
      if (undoPlan && undoPlan.ok) {
        const undone = await store.commit({
          requestId: 'req-undo-restore-4',
          fingerprint: 'fp-4',
          expectedRevision: 3,
          nextState: undoPlan.nextState,
          receipt: undoPlan.receipt,
        });
        assert.equal(undone.ok, true);
        assert.equal(store.state.revision, 4);
        assert.equal(store.state.houses[0]?.floors, 2);
      }
    } finally {
      await store.close();
    }
  } finally {
    restoreGlobals();
  }
});

test('TX-03-REJECT-NON-LCVALIDID [EXPECTED_FAIL_ON_V16]: 原版 U 拒绝含空格/非小写/双连字符/尾连字符的名称（「测试 档」等）', async () => {
  const restoreGlobals = installInMemoryWorldStorage();
  try {
    const store = await openWorld({
      slot: 'b3-tx03-bad-names',
      initialState: initialPrairieState(),
      validateState,
      seed: 2,
    });
    try {
      const forbiddenByU = ['测试 档', 'bad--name', 'trailing-', 'UpperStart'];
      const wronglyAccepted: string[] = [];
      for (const name of forbiddenByU) {
        const res = await store.saveCheckpoint(name);
        if (res.ok) wronglyAccepted.push(name);
      }
      assert.deepEqual(
        wronglyAccepted,
        [],
        `V16 差异：world-store.ts 错误接受了不符合原版 U LCValidId 的检查点名称 [${wronglyAccepted.join(', ')}]`,
      );
    } finally {
      await store.close();
    }
  } finally {
    restoreGlobals();
  }
});

test('TX-03-ACCEPT-41-TO-128-LCVALIDID [EXPECTED_FAIL_ON_V16]: 原版 U 允许 41 字符与 128 字符小写 LCValidId，V16 限 40 字符错误拒绝', async () => {
  const restoreGlobals = installInMemoryWorldStorage();
  try {
    const store = await openWorld({
      slot: 'b3-tx03-long-names',
      initialState: initialPrairieState(),
      validateState,
      seed: 3,
    });
    try {
      const name41 = 'a'.repeat(41);
      const res41 = await store.saveCheckpoint(name41);
      assert.equal(
        res41.ok,
        true,
        `V16 差异：world-store.ts 拒绝 41 字符合法 LCValidId（返回 ${JSON.stringify(res41)}），原版 U 上限为 128`,
      );

      const name128 = 'b'.repeat(128);
      const res128 = await store.saveCheckpoint(name128);
      assert.equal(
        res128.ok,
        true,
        `V16 差异：world-store.ts 拒绝 128 字符合法 LCValidId（返回 ${JSON.stringify(res128)}）`,
      );
    } finally {
      await store.close();
    }
  } finally {
    restoreGlobals();
  }
});
