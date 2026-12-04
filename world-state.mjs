const SCHEMA_VERSION = 1;
const DEFAULT_DOOR_COLOR = '#995d39';
const COLOR = /^#[0-9a-f]{6}$/;
const HOUSE_ID = /^house-[1-9][0-9]*$/;
const MAX_FLOORS = 2;
const DEFAULT_GEOMETRY = {
  width: 5,
  depth: 5.5,
  floorHeight: 2.25,
  maxFloors: MAX_FLOORS,
};

export function initialWorldState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    revision: 0,
    houses: [],
    lastHouseId: null,
    undo: [],
  };
}

function rejection(reason, message) {
  return { ok: false, reason, message };
}

function isHouse(house) {
  return house !== null && typeof house === 'object' && !Array.isArray(house)
    && typeof house.id === 'string' && HOUSE_ID.test(house.id)
    && Number.isFinite(house.x) && Number.isFinite(house.z)
    && Number.isSafeInteger(house.floors) && house.floors >= 1 && house.floors <= MAX_FLOORS
    && typeof house.doorColor === 'string' && COLOR.test(house.doorColor);
}

function hasLastHouse(houses, id) {
  return id === null ? houses.size === 0 : houses.has(id);
}

function samePosition(a, b) {
  return a.x === b.x && a.z === b.z;
}

function validHistory(houses, undo) {
  for (let index = undo.length - 1; index >= 0; index -= 1) {
    const entry = undo[index];
    if (!entry || typeof entry !== 'object') return false;
    const current = houses.get(entry.houseId);
    if (!current) return false;

    if (entry.type === 'build' && entry.before === null) {
      houses.delete(entry.houseId);
    } else {
      const before = entry.before;
      if (!isHouse(before) || current.id !== before.id || !samePosition(current, before)) return false;
      if (entry.type === 'add-floor') {
        if (current.floors !== before.floors + 1 || current.doorColor !== before.doorColor) return false;
      } else if (entry.type === 'paint-door') {
        if (current.floors !== before.floors || current.doorColor === before.doorColor) return false;
      } else {
        return false;
      }
      houses.set(entry.houseId, before);
    }
    if (!hasLastHouse(houses, entry.lastHouseId)) return false;
  }
  return true;
}

export function validateWorldState(state) {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) {
    return rejection('CORRUPT_SAVE', '存档不是有效的世界数据。');
  }
  if (state.schemaVersion !== SCHEMA_VERSION) {
    return rejection('UNSUPPORTED_SAVE_SCHEMA', '此版本无法打开该格式的存档。');
  }
  if (!Number.isSafeInteger(state.revision) || state.revision < 0
    || !Array.isArray(state.houses) || !Array.isArray(state.undo)
    || state.undo.length > state.revision) {
    return rejection('CORRUPT_SAVE', '存档里的世界状态或历史记录损坏。');
  }

  const houses = new Map();
  for (const house of state.houses) {
    if (!isHouse(house) || Number(house.id.slice(6)) > state.revision || houses.has(house.id)) {
      return rejection('CORRUPT_SAVE', '存档里的房屋身份或属性损坏。');
    }
    houses.set(house.id, house);
  }
  if (!hasLastHouse(houses, state.lastHouseId) || !validHistory(houses, state.undo)) {
    return rejection('CORRUPT_SAVE', '存档里的房屋身份或撤销历史损坏。');
  }
  return { ok: true };
}

function complete(state, type, houseId, houses, undo, lastHouseId) {
  const revision = state.revision + 1;
  return {
    ok: true,
    nextState: { ...state, revision, houses, lastHouseId, undo },
    receipt: { type, houseId, revision },
  };
}

function isNearby(a, b, width, depth) {
  return Math.abs(a.x - b.x) < width && Math.abs(a.z - b.z) < depth;
}

function insideFootprint(player, house, geometry) {
  return !!player && isNearby(player, house, geometry.width / 2 + 0.35, geometry.depth / 2 + 0.35);
}

function planBuild(state, command, context, geometry) {
  const appearance = command.appearance;
  let floors = 1;
  let doorColor = DEFAULT_DOOR_COLOR;
  if (appearance !== undefined) {
    const color = typeof appearance?.doorColor === 'string' ? appearance.doorColor.toLowerCase() : '';
    if (!appearance || typeof appearance !== 'object' || Array.isArray(appearance)
      || (appearance.floors !== 1 && appearance.floors !== 2)
      || color.length !== 7 || !COLOR.test(color)) {
      return rejection('INVALID_APPEARANCE', '配方需要有效的小屋层数和门色。');
    }
    if (!(appearance.floors <= geometry.maxFloors)) {
      return rejection('FLOOR_LIMIT', `这间小屋最多可建 ${geometry.maxFloors} 层。`);
    }
    floors = appearance.floors;
    doorColor = color;
  }
  const { anchor, player } = context;
  if (!anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.z)) {
    return rejection('INVALID_ANCHOR', '请面向一处可建造的空地。');
  }
  if (state.houses.some(house => isNearby(anchor, house, geometry.width + 0.25, geometry.depth + 0.25))) {
    return rejection('OCCUPIED', '这里离已有房屋太近，请换一处空地。');
  }
  if (insideFootprint(player, anchor, geometry)) {
    return rejection('UNSAFE_PLAYER_POSITION', '请先离开建造范围。');
  }
  const house = {
    id: `house-${state.revision + 1}`,
    x: anchor.x,
    z: anchor.z,
    floors,
    doorColor,
  };
  return complete(state, command.type, house.id, [...state.houses, house], [
    ...state.undo,
    { type: command.type, houseId: house.id, before: null, lastHouseId: state.lastHouseId },
  ], house.id);
}

function defaultUndoSafety({ before, player, geometry }) {
  // Removing the second floor also changes the stairs and reinstates the old roof.
  return !insideFootprint(player, before, geometry);
}

function planUndo(state, context, geometry) {
  const entry = state.undo.at(-1);
  if (!entry) return rejection('NOTHING_TO_UNDO', '还没有可撤销的操作。');

  const before = state.houses.find(house => house.id === entry.houseId);
  const after = entry.before;
  const changesGeometry = !after || before.floors !== after.floors;
  const safetyCheck = context.canUndo ?? defaultUndoSafety;
  if (changesGeometry && safetyCheck({ before, after, player: context.player, geometry }) !== true) {
    return rejection('UNSAFE_PLAYER_POSITION', '请先回到房屋外的安全地面，再撤销这次建造。');
  }

  const houses = after === null
    ? state.houses.filter(house => house.id !== entry.houseId)
    : state.houses.map(house => house.id === entry.houseId ? after : house);
  return complete(state, 'undo', entry.houseId, houses, state.undo.slice(0, -1), entry.lastHouseId);
}

export function planWorldCommand(state, command, context = {}) {
  const validity = validateWorldState(state);
  if (!validity.ok) return validity;
  if (state.revision === Number.MAX_SAFE_INTEGER) {
    return rejection('REVISION_EXHAUSTED', '该世界无法再生成新的编辑版本。');
  }
  const geometry = { ...DEFAULT_GEOMETRY, ...context.houseGeometry };
  geometry.maxFloors = Math.min(geometry.maxFloors, MAX_FLOORS);
  if (command?.type === 'build') return planBuild(state, command, context, geometry);
  if (command?.type === 'undo') return planUndo(state, context, geometry);
  if (command?.type !== 'add-floor' && command?.type !== 'paint-door') {
    return rejection('UNKNOWN_COMMAND', '这条指令现在无法执行。');
  }
  const target = command.houseId ?? state.lastHouseId;
  const before = state.houses.find(house => house.id === target);
  if (!before) return rejection('HOUSE_NOT_FOUND', '请先建一间小屋，或明确要修改哪一间。');

  let after;
  if (command.type === 'add-floor') {
    if (before.floors >= geometry.maxFloors) {
      return rejection('FLOOR_LIMIT', `这间小屋最多可建 ${geometry.maxFloors} 层。`);
    }
    after = { ...before, floors: before.floors + 1 };
  } else {
    const color = String(command.color ?? '').toLowerCase();
    if (!COLOR.test(color)) return rejection('INVALID_COLOR', '请选择一种有效的门色。');
    if (before.doorColor === color) return rejection('NO_CHANGE', '这扇门已经是这个颜色。');
    after = { ...before, doorColor: color };
  }

  return complete(state, command.type, target,
    state.houses.map(house => house.id === target ? after : house),
    [...state.undo, { type: command.type, houseId: target, before, lastHouseId: state.lastHouseId }],
    target);
}
