import type { HelpSearchResult, HelpService, HelpSource } from '../../../contracts/services/help.ts';

type HelpReader = Omit<HelpService, 'mount'>;
type HelpMount = HelpService['mount'];

export function connectHelpPanel(reader: HelpReader, { root }: Parameters<HelpMount>[0]): ReturnType<HelpMount> {
  const document = root.ownerDocument;
  const panel = document.createElement('section');
  panel.className = 'creation-help';
  panel.setAttribute('aria-label', '创作帮助');

  const form = document.createElement('form');
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'search';
  input.maxLength = 180;
  input.autocomplete = 'off';
  label.append('检索主题 ', input);
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = '搜索帮助';
  form.append(label, submit);

  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const version = document.createElement('small');
  const topics = document.createElement('div');
  const cases = document.createElement('ul');
  cases.setAttribute('aria-label', '相关案例');
  const detail = document.createElement('article');
  detail.setAttribute('aria-label', '案例详情');
  detail.hidden = true;
  panel.append(form, status, topics, cases, detail, version);
  root.append(panel);

  function paragraph(text: string): HTMLParagraphElement {
    const row = document.createElement('p');
    row.textContent = text;
    return row;
  }

  function provenance(source: HelpSource): HTMLParagraphElement {
    return paragraph(`来源 ${source.label} · ${source.path} · ${source.revision}`);
  }

  function reviewText(state: 'candidate' | 'reviewed'): string {
    return state === 'reviewed' ? '已审核' : '候选 · 待审核';
  }

  function open(caseId: string, trigger: HTMLElement): void {
    const result = reader.openCase(caseId);
    version.textContent = `帮助索引 ${result.indexRevision}`;
    if (result.status !== 'ok') {
      status.textContent = result.message;
      detail.hidden = true;
      return;
    }
    const { entry } = result;
    const heading = document.createElement('h3');
    heading.textContent = entry.title;
    heading.tabIndex = -1;
    const back = document.createElement('button');
    back.type = 'button';
    back.textContent = '返回案例列表';
    back.addEventListener('click', () => {
      detail.hidden = true;
      trigger.focus();
    });
    detail.replaceChildren(heading, paragraph(reviewText(entry.reviewStatus)), paragraph(entry.summary),
      ...entry.design.map(paragraph), provenance(entry.source), back);
    detail.hidden = false;
    heading.focus();
  }

  function show(query: string): HelpSearchResult {
    const result = reader.search(query);
    input.value = typeof query === 'string' ? query : '';
    version.textContent = `帮助索引 ${result.indexRevision}`;
    topics.replaceChildren();
    cases.replaceChildren();
    cases.hidden = result.cases.length === 0;
    detail.replaceChildren();
    detail.hidden = true;
    status.textContent = result.message ?? (result.topics.length || result.cases.length
      ? `${result.topics.length} 个帮助主题 · ${result.cases.length} 个相关案例`
      : '当前会话没有启用可查询的创作帮助。');

    for (const [index, topic] of result.topics.entries()) {
      const item = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = topic.title;
      item.open = index === 0;
      item.append(summary, paragraph(topic.summary), ...topic.body.map(paragraph), provenance(topic.source));
      topics.append(item);
    }
    for (const entry of result.cases) {
      const item = document.createElement('li');
      const link = document.createElement('button');
      link.type = 'button';
      link.textContent = entry.title;
      link.addEventListener('click', () => open(entry.id, link));
      item.append(link, ` ${reviewText(entry.reviewStatus)}`, paragraph(entry.summary));
      cases.append(item);
    }
    return result;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    show(input.value);
  });
  show('');

  return { show, dispose() { panel.remove(); } };
}
