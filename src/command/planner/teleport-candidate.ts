import type { ModelTeleportAuthorization, ModelTeleportContext, ModelTeleportResult } from '../../contracts/services/planner.ts';
import { isRecord } from './json.ts';

const control = /[\p{Cc}\p{Cf}\p{Cs}]/u;
const queryOrQuote = /[?？"'`“”‘’「」『』《》]/u;
const chineseCommand = /^(?:(?:请(?:你)?|麻烦(?:你)?|拜托(?:你)?|现在|马上|立刻|立即|直接)\s*){0,5}(?:(?:把|将)\s*我(?:自己|本人)?\s*(?:传送|瞬移|移动|送|带|传)(?:到|去|至)|(?:传送|瞬移|移动|送|传)\s*我(?:自己|本人)?\s*(?:到|去|至)|(?:帮我|让我)\s*(?:传送|瞬移|传)(?:到|去|至)|我(?:要|想要)\s*(?:传送|瞬移)(?:到|去|至))\s*(.+)$/u;
const englishCommand = /^(?:(?:please|now|right now|immediately)\s+){0,4}(?:teleport|transport|send|move|put)\s+me\s+(?:next to|beside|near|onto|to|at|on)\s+(.+)$/iu;
const punctuation = /[.。!！]+$/u;
const destination = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} _·-]*$/u;
const tentativeChinese = /(?:如果|要是|假如|倘若|假设|一旦|否则|的话|只要|除非|前提是|等会儿|待会儿?|过一会儿?|之前|之后|然后|再把|同时|并(?:且|引水|再|把|删|建|盖|造|改|给|执行|传送)|不要|别(?:真|把|动|传|送)|禁止|不能|不用传|或|还是|二选一|随便|比如|例如|复述|引用|能不能|可不可以|好不好|怎么|为何|是不是|[吗么呢]$)/u;
const tentativeEnglish = /\b(?:if|unless|when|after|before|then|or|and|anywhere|somewhere|maybe|never|not|no|example|quote|hypothetically)\b/iu;
const noLocation = /^(?:那边|那里|那儿|那头|这边|这里|这儿|对面|外边|旁边|某个地方|某处|那个地方|那个(?:物体|东西)?|目的地|there|over there|here|somewhere|that (?:place|thing|one))(?:去)?$/iu;
const dropWords = /^(?:允许无支撑落点|允许在空中落下|允许空中落点|允许我从空中落下|让我从空中落下|让我从那里落下|让我从那里掉下去|让我落下|让我掉下去|let me (?:fall|drop)(?: from there)?|allow an unsupported landing)$/iu;
const dropSeparator = /\s*[,，;；]\s*|\s+(?:and)\s+|\s*并(?:且)?(?=允许|让我)/iu;
const refPattern = /^t(?:[1-9]|[12]\d|3[0-2])$/u;
const internalId = /\b(?:house|structure|world|slot|water)[-:][a-z0-9_.:-]+|\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/iu;
const coordinateOffset = /\d\s*(?:米|公尺|厘米|cm\b|m\b|met(?:er|re)s?\b)/iu;

export const teleportAuthorizationFailure = {
  code: 'MODEL_PLAN_TELEPORT_NOT_AUTHORIZED', message: '请在本轮明确要求把自己传送到一个具体地点。',
} as const;

/** Positive single-command grammar. Caller still resolves the landmark against its current world. */
export function teleportAuthorization(input: string): ModelTeleportAuthorization | null {
  if (typeof input !== 'string' || input.length > 140 || control.test(input) || queryOrQuote.test(input)) return null;
  const text = input.normalize('NFKC').trim().replace(/\s+/gu, ' ').replace(punctuation, '');
  const [command, drop, ...extra] = text.split(dropSeparator);
  if (extra.length || (drop !== undefined && !dropWords.test(drop))) return null;
  const match = chineseCommand.exec(command) ?? englishCommand.exec(command);
  if (!match) return null;
  const targetText = match[1]!.trim().replace(/吧$/u, '').trimEnd();
  if (!targetText || targetText.length > 96 || !destination.test(targetText) || !/\p{L}/u.test(targetText) ||
      noLocation.test(targetText) || tentativeChinese.test(targetText) || tentativeEnglish.test(targetText) ||
      internalId.test(targetText) || refPattern.test(targetText.toLowerCase()) || coordinateOffset.test(targetText)) return null;
  return drop === undefined ? { targetText } : { targetText, allowAirborne: true };
}

export function readModelTeleportContext(value: unknown, input: string): ModelTeleportContext | undefined {
  const authorization = teleportAuthorization(input);
  if (!authorization || !isRecord(value) || Object.keys(value).some(key => key !== 'targets' && key !== 'allowAirborne') ||
      !Array.isArray(value.targets) || value.targets.length > 32 ||
      (value.allowAirborne !== undefined && (value.allowAirborne !== true || authorization.allowAirborne !== true))) return undefined;
  const seen = new Set<string>();
  const targets: ModelTeleportContext['targets'][number][] = [];
  for (const item of value.targets) {
    if (!isRecord(item) || Object.keys(item).length !== 2 || typeof item.ref !== 'string' || !refPattern.test(item.ref) ||
        seen.has(item.ref) || typeof item.label !== 'string' || !item.label.trim() || item.label.length > 80 ||
        control.test(item.label) || internalId.test(item.label.normalize('NFKC'))) return undefined;
    seen.add(item.ref);
    targets.push({ ref: item.ref, label: item.label.trim() });
  }
  return { targets, ...(value.allowAirborne === true && { allowAirborne: true }) };
}

export function readModelTeleport(value: unknown, context: ModelTeleportContext): ModelTeleportResult['teleport'] | undefined {
  if (!isRecord(value) || Object.keys(value).length !== 1 || context.targets.length !== 1 ||
      typeof value.targetRef !== 'string' || context.targets[0]?.ref !== value.targetRef) return undefined;
  return { targetRef: value.targetRef };
}
