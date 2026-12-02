import type { DoorColor, ModelCommand } from '../../../contracts/services/planner.ts';

const doorColors = {
  红: '#aa3a2b',
  蓝: '#315ebf',
  绿: '#307e57',
  黄: '#cb9129',
  棕: '#995d39',
} satisfies Record<string, DoorColor>;

const build = /^(?:请)?(?:帮我)?(?:在我?前面)?(?:建造|造|建|搭)(?:一间|一座|一个)?(?:能走进去的)?(?:小屋|木屋|房子)$/;
const addFloor = /^(?:(?:给|把)?(?:刚才那间|刚才的小屋|那间小屋|小屋|房子))?(?:再)?加一层(?:保留原来的门|别动门)?$/;
const undo = /^(?:撤销|撤回)(?:刚才(?:的操作|那次)?|上一步|上一笔)?$/;
const paintDoor = /^(?:把|将)(?:刚才那间的|小屋的|房子的)?门(?:改成|刷成|涂成|改为)([红蓝绿黄棕])(?:色)?$/;

export function normalizeLocalText(text: string): string {
  return text.normalize('NFKC').replace(/[\s，。！？、,.!?]/gu, '');
}

export function parsePrairiePhrase(phrase: string): ModelCommand | null {
  if (build.test(phrase)) return { type: 'build' };
  if (addFloor.test(phrase)) return { type: 'add-floor' };
  if (undo.test(phrase)) return { type: 'undo' };

  const paint = paintDoor.exec(phrase);
  if (!paint) return null;
  const color = doorColors[paint[1] as keyof typeof doorColors];
  return { type: 'paint-door', color };
}

export function parseLocalCommand(text: string): ModelCommand | null {
  return parsePrairiePhrase(normalizeLocalText(text));
}
