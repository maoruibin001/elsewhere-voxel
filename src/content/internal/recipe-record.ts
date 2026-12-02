import type { HouseAppearance, HouseRecipe, HouseRecipeRef } from '../../contracts/services/content.ts';

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function normalizeRecipeName(value: unknown) {
  if (typeof value !== 'string') return null;
  const name = value.normalize('NFC').trim();
  return name.length > 0 && name.length <= 40 && !/\p{Cc}/u.test(name) ? name : null;
}

export function isRecipeRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function parseRecipeRef(value: unknown): HouseRecipeRef | null {
  const fields = record(value);
  const name = normalizeRecipeName(fields?.name);
  const revision = fields?.revision;
  return name && isRecipeRevision(revision) ? Object.freeze({ name, revision }) : null;
}

export function parseHouseAppearance(value: unknown): HouseAppearance | null {
  const fields = record(value);
  const floors = fields?.floors;
  const doorColor = fields?.doorColor;
  if (floors !== 1 && floors !== 2) return null;
  if (typeof doorColor !== 'string' || doorColor.length !== 7 || !/^#[0-9a-f]{6}$/i.test(doorColor)) return null;
  return Object.freeze({ floors, doorColor: doorColor.toLowerCase() });
}

export function makeRecipe(name: string, revision: number, appearance: HouseAppearance, parent?: HouseRecipeRef): HouseRecipe {
  return Object.freeze({ schemaVersion: 1, name, revision, appearance, ...(parent && { parent }) });
}

export function parseStoredRecipe(value: unknown): HouseRecipe | null {
  if (value === undefined) return null;
  const fields = record(value);
  const ref = parseRecipeRef(fields);
  const appearance = parseHouseAppearance(fields?.appearance);
  const parent = fields?.parent === undefined ? undefined : parseRecipeRef(fields.parent);
  if (fields?.schemaVersion !== 1 || !ref || !appearance || parent === null || ref.name !== fields.name) {
    throw new Error('无法读取配方记录。原有数据已保留。');
  }
  return makeRecipe(ref.name, ref.revision, appearance, parent);
}
