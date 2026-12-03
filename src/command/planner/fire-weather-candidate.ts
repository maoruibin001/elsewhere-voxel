import type {
  ModelFireWeatherAuthorization, ModelFireWeatherContext, ModelFireWeatherIntent, ModelWindToward,
} from '../../contracts/services/planner.ts';
import { isRecord } from './json.ts';

export const fireWeatherAuthorizationFailure = {
  code: 'MODEL_PLAN_UNAUTHORIZED_FIRE_WEATHER',
  message: '当前指令不包含明确授权的火源或天气修改。',
} as const;

const compass = { 东: 'east', 南: 'south', 西: 'west', 北: 'north' } as const;
const opposite = { east: 'west', south: 'north', west: 'east', north: 'south' } as const;
const clarify = { kind: 'clarify' } as const;
const startsRain = /^(?:(?:让|给)(?:草原|当前草原|这里|当前场景)\s*)?(?:开始)?(?:下雨|降雨)$/u;
const stopsRain = /^(?:停雨|停止下雨|停止降雨|结束降雨|让雨停(?:下|下来)?|把雨停(?:了|掉)?)$/u;
const ignitionHere = /^(?:(?:就地|原地|这里|这儿|我这里|我脚下|在这里|在这儿|在我这里|在我脚下|在当前位置|在原地|就在这里|就在我脚下)\s*)?(?:点火|点燃地面|点燃脚下的干草)$/u;
const windSubject = /^(?:把|将)?(?:风向|[东南西北]风|风)\s*(?:改成|改为|换成|换为|转成|转为|调成|调为|设为|设成|变成)\s*/u;
const directedWind = /^(?:让风|使风|把风|将风|风)?\s*(?:从|由)\s*([东南西北])\s*(?:吹向|吹往|向|往|朝|到)\s*([东南西北])(?:\s*吹)?$/u;
const windTowards = /^(?:向|朝|往)\s*([东南西北])(?:\s*吹)?$/u;
const requestedDirection = /^(?:让风|使风|风)\s*(?:向|朝|往)\s*([东南西北])(?:\s*吹)?$/u;
const namedWind = /^(?:吹|刮|吹起|刮起)\s*([东南西北])风$/u;
const windName = /^([东南西北])风$/u;
const politeness = /^(?:(?:请(?:你)?|帮我|麻烦(?:你)?|现在|马上|立刻|我要|我想)\s*){0,5}/u;
const weatherSubject = /下雨|降雨|停雨|让雨停|把雨停|[东南西北]风|风向|改风|风从[东南西北]|从[东南西北](?:吹向|吹往|向|往|朝|到)[东南西北]/u;
const fireSubject = /点火|点燃|引燃/u;
const namedFlame = /火盆|焰盆|蓝焰|壁炉|火把|火炬|蜡烛|篝火/u;
const readOrOtherAction = /^(?:查询|查找|查看|读取|解释|描述|分析|展示|为什么|有什么|告诉我|创建|搭建|建造|做[个一]|造[个一]|制作|播放|模拟)/u;
const joinedOperation = /[,、;]\s*(?:(?:顺便|并且?|同时|再|然后)\s*)?(?:开始下雨|下雨|开始降雨|降雨|停雨|停止降雨|在这里点火|点火)(?:$|[,、;])/u;
const uncertain = /[?？"'`“”‘’「」『』《》]|[\p{Cc}\p{Cf}\p{Cs}]|如果|要是|假如|倘若|等到|等会|待会|稍后|之前|之后|然后|除非|否则|的话|前提|只要|不要|禁止|别(?:点|在|下|停|把|将|改|换)|无需|不用|不下雨|不停雨|不点火|例子|举例|比如|复述|引用|可否|能否|能不能|可不可以|[吗么呢](?:$|[，,、;；])/u;

function parseWind(text: string): ModelWindToward | undefined {
  const subject = windSubject.exec(text);
  const descriptor = subject ? text.slice(subject[0].length) : text;
  const along = directedWind.exec(descriptor);
  if (along) {
    const from = compass[along[1] as keyof typeof compass];
    const to = compass[along[2] as keyof typeof compass];
    if (opposite[from] === to) return to;
    return;
  }
  const suffix = (subject ? windTowards : requestedDirection).exec(descriptor);
  if (suffix) return compass[suffix[1] as keyof typeof compass];
  const name = (subject ? windName : namedWind).exec(descriptor);
  if (name) return opposite[compass[name[1] as keyof typeof compass]];
}

/** Reads the user's game-world wish without selecting a scene or choosing physical values (`E2-11`). */
export function fireWeatherAuthorization(input: string): ModelFireWeatherAuthorization | null {
  if (typeof input !== 'string' || input.length > 140) return null;
  const text = input.normalize('NFKC').trim().replace(/\s+/gu, ' ').replace(/[.。!！]+$/u, '').replace(/吧$/u, '').replace(politeness, '');
  const weather = weatherSubject.test(text) || parseWind(text) !== undefined;
  const fire = fireSubject.test(text);
  if ((!weather && !fire) || (!weather && namedFlame.test(text) && !/点火[,、;]/u.test(text))) return null;
  if (readOrOtherAction.test(text)) return joinedOperation.test(text) ? clarify : null;
  if (uncertain.test(input) || uncertain.test(text)) return clarify;
  if (ignitionHere.test(text)) return { kind: 'ignite-here' };
  const clauses = text.replace(/[,、;]?\s*(?:并且?|同时)\s*(?=(?:把|将|让)?(?:风向|风|[东南西北]风))/gu, ',').split(/[,、;]/u);
  if (clauses.length > 2) return clarify;
  let rain: 'start' | 'stop' | undefined;
  let windToward: ModelWindToward | undefined;
  for (const rawClause of clauses) {
    const clause = rawClause.trim().replace(politeness, '');
    if (startsRain.test(clause) || stopsRain.test(clause)) {
      if (rain !== undefined) return clarify;
      rain = startsRain.test(clause) ? 'start' : 'stop';
    } else {
      const direction = parseWind(clause);
      if (!direction || windToward) return clarify;
      windToward = direction;
    }
  }
  return rain || windToward ? { kind: 'weather', ...(rain && { rain }), ...(windToward && { windToward }) } : clarify;
}

/** The scope contains no world coordinates or engine identities. Unbound wishes permit clarification only. */
export function readModelFireWeatherContext(value: unknown, input: string): ModelFireWeatherContext | undefined {
  if (value === undefined) return undefined;
  const authority = fireWeatherAuthorization(input);
  if (!authority) return undefined;
  if (!isRecord(value) || Object.keys(value).length !== 1) return undefined;
  if (value.proposal === null) return { proposal: null };
  if (authority.kind === 'clarify') return undefined;
  const expected: ModelFireWeatherIntent = authority.kind === 'ignite-here' ? { kind: 'ignite-here', targetRef: 'f1' } : authority;
  const proposal = readModelFireWeather(value.proposal, { proposal: expected });
  return proposal ? { proposal } : undefined;
}

export function readModelFireWeather(value: unknown, scope: ModelFireWeatherContext): ModelFireWeatherIntent | undefined {
  const expected = scope.proposal;
  if (!expected || !isRecord(value) || value.kind !== expected.kind || Object.keys(value).length !== Object.keys(expected).length) return;
  if (expected.kind === 'ignite-here') return value.targetRef === expected.targetRef ? expected : undefined;
  if (value.rain !== expected.rain || value.windToward !== expected.windToward ||
      Object.keys(value).some(key => !Object.hasOwn(expected, key))) return;
  return expected;
}
