import type { SurfacePatch } from '../../contracts/services/material.ts';
import type { ModelSurfaceAuthorization, ModelSurfaceContext, ModelSurfaceResult } from '../../contracts/services/planner.ts';
import type { Vec3 } from '../../contracts/world.ts';
import { isRecord } from './json.ts';

type SurfaceValues = Omit<NonNullable<SurfacePatch['values']>, 'preset' | 'category'>;
type AuthorizedEdit = { targetText: string; presetText: string; values?: SurfaceValues };
const editLimit = 8;
export const maxSurfaceRequestCharacters = 480;
export const surfaceAuthorizationFailure = {
  code: 'MODEL_PLAN_SURFACE_NOT_AUTHORIZED', message: '请明确需要修改的实际表面和材质预设。',
} as const;
const letter = /\p{L}/u;
const label = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} _·-]*$/u;
const internalId = /\b(?:house|structure|world|slot|water|asset)[-:][a-z0-9_.:-]+|\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/iu;
const temporaryRef = /^(?:s|p)[1-8]$/iu;
const targetRef = /^s[1-8]$/u;
const presetRef = /^p[1-8]$/u;
const unsupported = /[?？"'`“”‘’「」『』《》]|[\p{Cc}\p{Cf}\p{Cs}]/u;
const nonAction = /如果|要是|假如|倘若|除非|否则|的话|前提是|只要|等会儿|待会儿?|稍后|之前|之后|然后|不要|不用改|不想改|别(?:把|将|改|换|用|真)|禁止|不能|仅示例|例如|比如|引用|复述|能不能|能否|可不可以|可否|怎么看|怎么改|为什么|是什么|是不是|是否|[吗么呢]\s*(?:$|[，,、;；])/u;
const extraAction = /或者|或是|或许|二选一|随便|随意|顺便|并(?:且)?(?:删除|拆|建|造|传送|引水|执行|提交|保存|撤销)/u;
const underspecified = /^(?:这里|这边|那边|那里|那儿|这个|那个|这些|那些|它|它们|某个物体|某处|某个东西|任意|随便|原样|同样|哪里|哪一个|哪种|改|换|铺|设)$/u;
const politeness = /^(?:(?:请(?:你)?|帮我|给我|麻烦(?:你)?|拜托(?:你)?|现在|我要|我想|也|另外)\s*){0,5}(?:把|将)?\s*/u;
const surfaceChange = /^(.+?)(?:的材质)?\s*(?:改成|改为|改用|换成|换为|换用|用上|使用|采用|铺成|铺上|设成|设为|用)\s*(.+)$/u;
const simpleColor = /^(?:[深浅]?[红蓝绿黄棕白黑橙紫粉灰青](?:色|颜色)?|棕褐色)$/u;
const otherAction = /^(?:问|描述|解释|查询|查找|假设|演示|说明|展示|比较|看看|看一下|检查|建议|想象|考虑|推荐|造[一个件间座]|建[一个座间]|建造|盖[一个座间]|做[一个件间座]|搭建|创建|生成|放置|删除|移除|撤销|保存|提交|确认|应用|采用|使用|改用|换用|改成|换成|传送|引水)/u;
const surfaceTerms = /材质|表面预设|粗糙度|金属度|自发光|法线强度|湿润度/u;
const materialNames = /石|岩|砖|砂|玻璃|木|棉|布|革|毡|钢|铁|铜|镍|钛|合金|金属|铝|陶|釉|树脂|塑料|橡胶|荧光/u;
const changeHint = /修改|改成|改用|改为|换成|换用|换为|铺上|铺成|用上|设成|设为|调整/u;
const numericalValue = /^(?:\d+\.?\d*|\.\d+)$/u;
const parameter = /^(?:并且?\s*)?(?:把\s*)?(粗糙度|金属度|发光强度|自发光|发光|法线强度|湿润度|湿度|颜色|色调|染色)\s*(?:设置为|设为|调成|调到|改成|改为|[=:])?\s*(.+)$/u;
const numericParameters = {
  粗糙度: ['roughness', 1], 金属度: ['metallic', 1], 发光强度: ['emissive', 50], 自发光: ['emissive', 50],
  发光: ['emissive', 50], 法线强度: ['normalStrength', 2], 湿润度: ['wetness', 1], 湿度: ['wetness', 1],
} as const;

function safeName(value: string): boolean {
  const normalized = value.normalize('NFKC');
  return normalized.length <= 72 && normalized === normalized.trim() && label.test(normalized) && letter.test(normalized) &&
    !internalId.test(normalized) && !temporaryRef.test(normalized);
}

function splitClauses(text: string): string[] | undefined {
  const clauses: string[] = [];
  let start = 0;
  let closing = '';
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    if (character === '[' || character === '(') {
      if (closing) return;
      closing = character === '[' ? ']' : ')';
    } else if (character === ']' || character === ')') {
      if (character !== closing) return;
      closing = '';
    } else if (!closing && ',、;'.includes(character)) {
      clauses.push(text.slice(start, index).trim());
      start = index + 1;
    }
  }
  if (!closing) return [...clauses, text.slice(start).trim()];
}

function readNumber(text: string, max: number): number | undefined {
  if (!numericalValue.test(text)) return;
  const value = Number(text);
  return Number.isFinite(value) && value <= max ? value : undefined;
}

function readTint(text: string): Vec3 | undefined {
  if (/^#[a-f\d]{6}$/iu.test(text)) {
    const channel = (offset: number) => {
      const srgb = Number.parseInt(text.slice(offset, offset + 2), 16) / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4;
    };
    return [channel(1), channel(3), channel(5)];
  }
  if (!/^(?:\([^()]+\)|\[[^\[\]]+\])$/u.test(text)) return;
  const channels = text.slice(1, -1).split(',').map(channel => readNumber(channel.trim(), 1));
  const [red, green, blue] = channels;
  if (channels.length === 3 && red !== undefined && green !== undefined && blue !== undefined) return [red, green, blue];
}

function addParameter(edit: AuthorizedEdit, name: string, text: string): boolean {
  if (name === '颜色' || name === '色调' || name === '染色') {
    const tint = readTint(text);
    if (!tint || edit.values?.tint !== undefined) return false;
    edit.values = { ...edit.values, tint };
    return true;
  }
  if (!Object.hasOwn(numericParameters, name)) return false;
  const [key, max] = numericParameters[name as keyof typeof numericParameters];
  const value = readNumber(text, max);
  if (value === undefined || edit.values?.[key] !== undefined) return false;
  edit.values = { ...edit.values, [key]: value };
  return true;
}

function readAuthorizedEdits(text: string): ModelSurfaceAuthorization | null {
  if (nonAction.test(text) || extraAction.test(text)) return null;
  const clauses = splitClauses(text);
  if (!clauses) return null;
  const edits: AuthorizedEdit[] = [];
  const targets = new Set<string>();
  for (const clause of clauses) {
    const match = parameter.exec(clause);
    if (match) {
      const edit = edits.at(-1);
      if (!edit || !addParameter(edit, match[1]!, match[2]!.trim())) return null;
      continue;
    }
    const command = clause.replace(politeness, '');
    if (otherAction.test(command)) return null;
    const change = surfaceChange.exec(command);
    if (!change || edits.length === editLimit) return null;
    const targetText = change[1]!.trim();
    const presetText = change[2]!.trim();
    if (!safeName(targetText) || !safeName(presetText) || underspecified.test(targetText) || underspecified.test(presetText) ||
        simpleColor.test(presetText) || targets.has(targetText) ||
        (!materialNames.test(presetText) && !surfaceTerms.test(command))) return null;
    targets.add(targetText);
    edits.push({ targetText, presetText });
  }
  return edits.length ? { edits } : null;
}

/** Empty edits marks a recognized material request that can only be clarified. */
export function surfaceAuthorization(input: string): ModelSurfaceAuthorization | null {
  if (typeof input !== 'string' || input.length > maxSurfaceRequestCharacters) return null;
  const text = input.normalize('NFKC').trim().replace(/\s+/gu, ' ').replace(/[.。!！]+$/u, '').replace(/吧$/u, '');
  const explicit = unsupported.test(input) ? null : readAuthorizedEdits(text);
  if (explicit) return explicit;
  const mentionsSurface = surfaceTerms.test(text);
  const command = text.replace(politeness, '');
  const preset = surfaceChange.exec(command)?.[2]?.trim();
  if (!mentionsSurface && preset && simpleColor.test(preset)) return null;
  if ((mentionsSurface && /改|换|调|铺|用|涂|刷/u.test(text)) ||
      (changeHint.test(text) && materialNames.test(text) && !otherAction.test(command))) return { edits: [] };
  return null;
}

/** Accepts the entire host-resolved shortlist, or zero entries for a clarification-only turn. */
export function readModelSurfaceContext(value: unknown, input: string): ModelSurfaceContext | undefined {
  const authorization = surfaceAuthorization(input);
  if (!authorization) return;
  if (value === undefined) return { pairs: [] };
  if (!isRecord(value) || Object.keys(value).length !== 1 || !Array.isArray(value.pairs) ||
      (value.pairs.length !== 0 && value.pairs.length !== authorization.edits.length)) return;
  const pairs: ModelSurfaceContext['pairs'][number][] = [];
  const targets = new Set<string>();
  const presets = new Map<string, string>();
  for (const pair of value.pairs) {
    if (!isRecord(pair) || Object.keys(pair).length !== 4 || typeof pair.targetRef !== 'string' || !targetRef.test(pair.targetRef) ||
        targets.has(pair.targetRef) || typeof pair.presetRef !== 'string' || !presetRef.test(pair.presetRef) ||
        typeof pair.targetLabel !== 'string' || !safeName(pair.targetLabel) || typeof pair.presetLabel !== 'string' ||
        !safeName(pair.presetLabel)) return;
    const previousLabel = presets.get(pair.presetRef);
    if (previousLabel !== undefined && previousLabel !== pair.presetLabel) return;
    targets.add(pair.targetRef);
    presets.set(pair.presetRef, pair.presetLabel);
    pairs.push({ targetRef: pair.targetRef, targetLabel: pair.targetLabel, presetRef: pair.presetRef, presetLabel: pair.presetLabel });
  }
  return { pairs };
}

/** Material values stay in local authority. The Codex prompt only needs the named clauses or a clarification request. */
export function surfacePlayerRequest(input: string): string {
  const edits = surfaceAuthorization(input)?.edits;
  return edits?.length ? edits.map(({ targetText, presetText }) => `把${targetText}改成${presetText}`).join('，')
    : '这次材质请求需要澄清，请问清楚要改哪个表面和哪种可用预设。';
}

/** Matches the exact host-approved assignment for each original clause, with no extra fields. */
export function readModelSurface(value: unknown, scope: ModelSurfaceContext): ModelSurfaceResult['surface'] | undefined {
  if (scope.pairs.length === 0 || !isRecord(value) || Object.keys(value).length !== 1 || !Array.isArray(value.edits) ||
      value.edits.length !== scope.pairs.length) return;
  const edits = [];
  for (const [index, edit] of value.edits.entries()) {
    const authorized = scope.pairs[index]!;
    if (!isRecord(edit) || Object.keys(edit).length !== 2 ||
        edit.targetRef !== authorized.targetRef || edit.presetRef !== authorized.presetRef) return;
    edits.push({ targetRef: authorized.targetRef, presetRef: authorized.presetRef });
  }
  return { edits };
}
