const roleAliases: Readonly<Record<string, string>> = Object.freeze({
  wall: 'wall', walls: 'wall', '墙': 'wall', '墙体': 'wall', '墙面': 'wall',
  door: 'door', doors: 'door', '门': 'door', '房门': 'door', '门扇': 'door',
  doorway: 'doorway', '门洞': 'doorway', '入口': 'doorway',
  column: 'column', pillar: 'column', '柱': 'column', '柱子': 'column', '立柱': 'column',
  floor: 'floor', '地板': 'floor', '楼板': 'floor',
  roof: 'roof', '屋顶': 'roof', '房顶': 'roof',
  house: 'house', '房屋': 'house', '房子': 'house', '小屋': 'house',
  structure: 'structure', '结构': 'structure',
});

const areaAliases: Readonly<Record<string, string>> = Object.freeze({
  court: 'courtyard', courtyard: 'courtyard', '庭院': 'courtyard', '院子': 'courtyard',
  '院内': 'courtyard', '院子里': 'courtyard', '庭院内': 'courtyard', '庭院里': 'courtyard',
  interior: 'interior', indoors: 'interior', '室内': 'interior', '屋内': 'interior',
  exterior: 'exterior', outdoors: 'exterior', '室外': 'exterior', '室外区域': 'exterior',
});

export function normalizedLabel(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

function normalizeAlias(value: string, aliases: Readonly<Record<string, string>>): string {
  const normalized = normalizedLabel(value);
  return Object.hasOwn(aliases, normalized) ? aliases[normalized] : normalized;
}

export function roleLabel(value: string): string { return normalizeAlias(value, roleAliases); }
export function areaLabel(value: string): string { return normalizeAlias(value, areaAliases); }
