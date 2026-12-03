import type { HelpCase, HelpService, HelpTopic } from '../../../contracts/services/help.ts';
import { structureExamples } from './examples.ts';

interface AvailableHelp {
  readonly structure: boolean;
  readonly entityQuery: boolean;
  readonly ruleKinds: readonly string[];
}

type SearchableTopic = { readonly topic: HelpTopic; readonly aliases: readonly string[] };
type HelpReader = Omit<HelpService, 'mount'>;
const geometrySource = { label: '体素盒编译器', path: 'src/contracts/services/content.ts', revision: 'lgg-compiler@1' };

const structureTopics: readonly SearchableTopic[] = [
  { topic: {
    id: 'grid-structure', title: '部件结构与几何规则', summary: '用网格盒描述不同部件，给门洞和通道留空间。',
    body: [
      '先给整体和每个部件写下 XYZ 整数格范围。每格 0.25 米，Y 向上。范围包含最小值，最大边界留给相邻部件。',
      '一个部件可由体素盒表达。门洞或窗口可在本部件盒内声明切口，切口至少要留下一部分实心结构，原有世界体素会保留。',
      '两个实心部件不要占同一格。部件范围和切口用于表达设计，通行还要通过游戏入口核实。',
    ], source: geometrySource,
  }, aliases: ['部件结构', '相似设计', '几何规则', '盒子', '网格盒', '格点', '门洞', '窗洞', '切口', '开口',
    'grid-box-v1', 'lgg_plan', 'lgg_module', 'geometry', 'dsl', 'lgg'] },
  { topic: {
    id: 'part-dependencies', title: '部件依赖与施工顺序', summary: '先确定部件身份、整体范围和依赖，再提交细节。',
    body: [
      '每个部件有独立 ID。顶板可以声明两个柱部件作为前置依赖，依赖应指向当前方案已有的 ID。',
      '各部件必须完全位于整体范围内，不能形成循环依赖。已有世界事务仍需由当前游戏接纳。',
    ], source: geometrySource,
  }, aliases: ['部件依赖', '依赖顺序', '施工顺序', '粗盒', '部件标识', '顶板', 'dependsOn', 'dependency'] },
];

const entityTopic: SearchableTopic = { topic: {
  id: 'entity-query', title: '查对象、所属区域和距离', summary: '通过对象面板读取当前场景明确发布的身份和部件信息。',
  body: ['支持按名称、别名、角色和区域筛选，也可按距离排序。等距离对象按稳定 ID 排列。',
    '实体版本变化后需要重新同步结果。对象查询和选择仅提供读回信息。'],
  source: { label: '实体查询服务', path: 'src/contracts/services/entity-query.ts', revision: 'entity-query@1' },
}, aliases: ['查对象', '对象面板', '查找对象', '所属区域', '区域筛选', '最近对象', '距离排序', '语义查询', 'entity query', 'selection'] };

function ruleTopic(kind: string): SearchableTopic {
  const periodic = kind === 'periodic-trigger';
  const body = periodic
    ? ['规则由固定步推进。首次触发安排在当前步之后，随后按周期和冷却时间产生触发请求。',
      '触发请求进入队列，由游戏根据当前授权配置决定后续动作。']
    : ['这个规则类型由当前已启用的模块注册。参数以该模块提供的规则定义为准。'];
  return { topic: {
    id: `rule-${kind}`, title: periodic ? '周期触发规则' : `规则 ${kind}`, body,
    summary: periodic ? '在固定步上按周期和冷却时间读取触发行为。' : '查看当前注册的规则类型。',
    source: { label: '当前已启用规则', path: 'src/contracts/services/rules.ts', revision: 'rule-kinds@1' },
  }, aliases: periodic ? [kind, '周期规则', '规则', '规则列表', '已启用规则', '触发', '冷却时间', 'tick', 'periodic'] : [kind] };
}

const legacyToken = /(?:^|[^a-z0-9])lgg[\s_.-]+(?:card|draft|run)(?=$|[^a-z0-9])/u;
const caseIndexTerms = new Set(['案例', '案例库', '相似案例', '案例索引', 'help examples', 'examples']);
const noTopics: readonly HelpTopic[] = Object.freeze([]);
const noCases: readonly HelpCase[] = Object.freeze([]);
const maxQueryLength = 180;

function normalize(text: string): string {
  return text.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
}

function matchingScore(query: string, terms: readonly string[]): number {
  let best = 0;
  const words = ` ${query.replace(/[^\p{L}\p{N}\p{M}-]+/gu, ' ')} `;
  for (const term of terms) {
    const value = normalize(term);
    if (query === value) return 100;
    if (value === '规则') continue;
    const latin = /^[a-z0-9 -]+$/u.test(value);
    const matched = latin ? words.includes(` ${value} `) : query.includes(value);
    if (matched) best = Math.max(best, Math.min(value.length, 25) + 5);
  }
  return best;
}

function findMatches<T extends { id: string }>(items: readonly T[], scoreFor: (item: T) => number): T[] {
  return items.map(item => ({ item, score: scoreFor(item) })).filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0)).map(({ item }) => item);
}

export function createHelpCatalog(available: AvailableHelp): HelpReader {
  const entries = [
    ...(available.structure ? structureTopics : []),
    ...(available.entityQuery ? [entityTopic] : []),
    ...available.ruleKinds.filter(kind => /^[a-z0-9][a-z0-9-]{0,79}$/u.test(kind)).map(ruleTopic),
  ];
  const byId = new Map(entries.map(entry => [entry.topic.id, entry]));
  const topics = entries.map(({ topic }) => Object.freeze({ ...topic, body: Object.freeze([...topic.body]), source: Object.freeze({ ...topic.source }) }));
  const examples = available.structure ? structureExamples : [];
  const cases = examples.map(({ design, ...entry }) => Object.freeze(entry));
  const caseById = new Map(examples.map(entry => [entry.id, entry]));
  const indexRevision = ['help-v1', ...topics.map(topic => topic.id).sort()].join(':');

  return {
    search(input) {
      const base = { query: '', indexRevision, topics: noTopics, cases: noCases };
      if (typeof input !== 'string' || input.length > maxQueryLength || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(input)) {
        return { ...base, status: 'invalid', message: '请输入不超过 180 个字符的帮助主题。' };
      }
      const query = normalize(input);
      if (legacyToken.test(query)) {
        return { ...base, query, status: 'disabled-tool', message: '此版本未启用该旧规划工具。可查看已启用的部件结构与案例帮助。' };
      }
      if (!query) return { ...base, status: 'ok', topics: Object.freeze(topics), cases: Object.freeze(cases) };
      const caseIndex = caseIndexTerms.has(query);
      const matched = findMatches(topics, topic => matchingScore(query, [topic.id, topic.title, ...byId.get(topic.id)!.aliases]));
      const showRelatedCases = caseIndex || matched.some(topic => topic.id === 'grid-structure' || topic.id === 'part-dependencies');
      const similar = findMatches(cases, entry => matchingScore(query, [entry.id, entry.title, ...entry.tags]) || (showRelatedCases ? 1 : 0));
      if (!matched.length && !similar.length) {
        return { ...base, query, status: 'unknown-topic', message: '当前已启用的帮助与案例里没有找到这个主题。' };
      }
      return { ...base, query, status: 'ok', topics: Object.freeze(matched), cases: Object.freeze(similar.slice(0, 3)) };
    },
    openCase(caseId) {
      const entry = caseById.get(caseId);
      return entry ? { status: 'ok', indexRevision, entry } :
        { status: 'unknown-case', indexRevision, message: '此案例不存在或未随当前创作能力启用。' };
    },
  };
}
