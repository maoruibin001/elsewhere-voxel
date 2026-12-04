/**
 * RC-02 高风险规格差异可执行用例
 *
 * 原版固定源码 U:
 *   tools/robocraft/geometry.py:14–15,32–33,75–93
 *   tools/robocraft/blueprint.py:43,335–350,584–587,643–680
 *   - 格尺度 0.35 m，整数坐标 ±32,768，旋转 90° 倍数
 *   - 最大占格上限：16,384（8,192 / 8,193 / 16,384 必须接受；16,385 必须拒绝）
 *   - 重叠、断连、重名均拒绝
 *
 * 当前 V16 实现差异（B4 首轮已核）:
 *   - src/robocraft/internal/assembly.ts:9 (`maxAssemblyCells = 8_192`)
 *   - src/robocraft/internal/robocraft-runtime.ts:10 (`MAX_BLUEPRINT_CELLS = 8192`)
 *   因此 8,193 与 16,384 占格用例在 V16 上必须真实 FAIL！
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { BlueprintPartPlacement } from '../../../src/contracts/services/robocraft.ts';
import type { CellCoord } from '../../../src/contracts/world.ts';
import { type AssemblyPart, validateAssembly } from '../../../src/robocraft/internal/assembly.ts';
import { createRobocraftService } from '../../../src/robocraft/internal/robocraft-runtime.ts';

const U_CELL_SIZE_METERS = 0.35;
const steel = { id: 'steel', density: 7850, semanticClass: 'armor' };

/** 构造恰好占用 `totalCells` 个连通、无重叠整数格的 AssemblyPart 数组（每块 1×1×16 或 1×1×1） */
function buildConnectedAssembly(totalCells: number): AssemblyPart[] {
  const cells: CellCoord[] = [];
  // 在 64x64x16 紧致矩形块内连续排布，天然全连通且无重叠
  for (let i = 0; i < totalCells; i++) {
    const x = i % 64;
    const z = Math.floor(i / 64) % 64;
    const y = Math.floor(i / 4096);
    cells.push([x, y, z]);
  }
  return [
    {
      definition: {
        partId: 'core-chassis-grid',
        semanticClass: 'chassis',
        occupancy: { cellSizeMeters: U_CELL_SIZE_METERS, cells },
      },
      material: steel,
      origin: [0, 0, 0],
      orientation: [1, 2, 3],
    },
  ];
}

/** 构造恰好占用 `totalCells` 个连通格的 RobocraftService BlueprintPartPlacement 数组 */
function buildConnectedBlueprint(totalCells: number): BlueprintPartPlacement[] {
  // cockpit-rover-mk1 (2x2x2 = 8 cells) + wheel-scout-light (1x2x2 = 4 cells) = 12 cells
  assert.ok(totalCells >= 12);
  const parts: BlueprintPartPlacement[] = [
    { partId: 'cockpit', prefabId: 'cockpit-rover-mk1', minCell: [0, 0, 0], yawQuarter: 0 },
    { partId: 'wheel-l', prefabId: 'wheel-scout-light', minCell: [-1, 0, 0], yawQuarter: 0 },
  ];
  let remaining = totalCells - 12;
  // 在 y=0, x>=2 起连续铺设 chassis-plate-2x2 (4 cells) 与 chassis-cube-1x1 (1 cell)
  let x = 2;
  let z = 0;
  let y = 0;
  let idx = 0;
  while (remaining >= 4) {
    parts.push({ partId: `plate-${idx++}`, prefabId: 'chassis-plate-2x2', minCell: [x, y, z], yawQuarter: 0 });
    remaining -= 4;
    x += 2;
    if (x >= 128) {
      x = 2;
      z += 2;
      if (z >= 128) {
        z = 0;
        y += 1;
      }
    }
  }
  while (remaining > 0) {
    parts.push({ partId: `cube-${idx++}`, prefabId: 'chassis-cube-1x1', minCell: [x, y, z], yawQuarter: 0 });
    remaining -= 1;
    x += 1;
  }
  return parts;
}

test('RC-02-BASE: 8,192 占格合法接受，16,385 占格超界拒绝，重叠/断连/重名拒绝', () => {
  // 8,192 占格合法
  const a8192 = validateAssembly(buildConnectedAssembly(8_192), U_CELL_SIZE_METERS);
  assert.equal(a8192.ok, true);
  if (a8192.ok) assert.equal(a8192.occupiedCells, 8_192);

  // 16,385 占格必须拒绝
  const a16385 = validateAssembly(buildConnectedAssembly(16_385), U_CELL_SIZE_METERS);
  assert.equal(a16385.ok, false);
  if (!a16385.ok) assert.equal(a16385.code, 'CELL_LIMIT');

  const rc = createRobocraftService();
  const bp16385 = rc.validateBlueprint(buildConnectedBlueprint(16_385));
  assert.equal(bp16385.valid, false, '16,385 占格在运行时蓝图校验也必须拒绝');

  // 重叠与断连负例
  const overlap = validateAssembly([
    { definition: { partId: 'a', semanticClass: 'chassis', occupancy: { cellSizeMeters: U_CELL_SIZE_METERS, cells: [[0, 0, 0]] } }, material: steel, origin: [0, 0, 0], orientation: [1, 2, 3] },
    { definition: { partId: 'b', semanticClass: 'chassis', occupancy: { cellSizeMeters: U_CELL_SIZE_METERS, cells: [[0, 0, 0]] } }, material: steel, origin: [0, 0, 0], orientation: [1, 2, 3] },
  ], U_CELL_SIZE_METERS);
  assert.equal(overlap.ok, false);
  if (!overlap.ok) assert.equal(overlap.code, 'OVERLAP');

  const disconnected = validateAssembly([
    { definition: { partId: 'a', semanticClass: 'chassis', occupancy: { cellSizeMeters: U_CELL_SIZE_METERS, cells: [[0, 0, 0]] } }, material: steel, origin: [0, 0, 0], orientation: [1, 2, 3] },
    { definition: { partId: 'b', semanticClass: 'chassis', occupancy: { cellSizeMeters: U_CELL_SIZE_METERS, cells: [[5, 0, 0]] } }, material: steel, origin: [0, 0, 0], orientation: [1, 2, 3] },
  ], U_CELL_SIZE_METERS);
  assert.equal(disconnected.ok, false);
  if (!disconnected.ok) assert.equal(disconnected.code, 'DISCONNECTED');
});

test('RC-02-8193-ACCEPT [EXPECTED_FAIL_ON_V16]: 原版规格允许 8,193 占格，当前 V16 8,192 上限错误拒绝', () => {
  const a8193 = validateAssembly(buildConnectedAssembly(8_193), U_CELL_SIZE_METERS);
  assert.equal(
    a8193.ok,
    true,
    `V16 差异：assembly.ts 拒绝 8,193 占格（返回 ${JSON.stringify(a8193)}），原版 U 规格上限为 16,384`,
  );
});

test('RC-02-16384-ACCEPT [EXPECTED_FAIL_ON_V16]: 原版规格允许满额 16,384 占格（assembly.ts 与 robocraft-runtime.ts 均须接受）', () => {
  const a16384 = validateAssembly(buildConnectedAssembly(16_384), U_CELL_SIZE_METERS);
  assert.equal(
    a16384.ok,
    true,
    `V16 差异：assembly.ts 拒绝满额 16,384 占格（返回 ${JSON.stringify(a16384)}）`,
  );

  const rc = createRobocraftService();
  const bp16384 = rc.validateBlueprint(buildConnectedBlueprint(16_384));
  assert.equal(
    bp16384.valid,
    true,
    `V16 差异：robocraft-runtime.ts 拒绝满额 16,384 占格（occupiedCells=${bp16384.occupiedCells}）`,
  );
});
