import type { EntityQueryPage, EntityQueryRequest, EntityQueryService } from '../../contracts/services/entity-query.ts';
import type { Ref } from '../../contracts/world.ts';
import { sameStamp } from './search.ts';

type Mount = EntityQueryService['mount'];
type Search = Omit<EntityQueryService, 'mount'>;

function displayRef({ entityId, partId }: Ref): string {
  return partId ? `${entityId} / ${partId}` : entityId;
}

export function connectQueryPanel(search: Search, host: Parameters<Mount>[0]): ReturnType<Mount> {
  const doc = host.root.ownerDocument;
  const section = doc.createElement('section');
  section.className = 'entity-query';
  section.setAttribute('aria-label', '对象查询');

  const form = doc.createElement('form');
  function field<T extends HTMLInputElement | HTMLSelectElement>(title: string, control: T): T {
    const label = doc.createElement('label');
    label.append(`${title} `, control);
    form.append(label);
    return control;
  }
  function input(title: string): HTMLInputElement {
    const control = field(title, doc.createElement('input'));
    control.maxLength = 128;
    return control;
  }
  const role = input('角色');
  const area = input('区域');
  const name = input('名称');
  const order = field('排序', doc.createElement('select'));
  for (const [value, title] of [['id', '对象 ID'], ['distance', '距离']]) {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = title;
    order.append(option);
  }
  const limit = field('每页', doc.createElement('input'));
  limit.type = 'number';
  limit.min = '1';
  limit.max = '256';
  limit.value = '32';
  limit.required = true;

  function button(title: string, handler?: () => void): HTMLButtonElement {
    const button = doc.createElement('button');
    button.type = handler ? 'button' : 'submit';
    button.textContent = title;
    if (handler) button.addEventListener('click', handler);
    return button;
  }
  form.append(button('搜索对象'));
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const results = doc.createElement('ol');
  const selection = doc.createElement('p');
  selection.setAttribute('aria-live', 'polite');
  const navigation = doc.createElement('div');
  const previous = button('上一页', () => step(active?.previousCursor));
  const next = button('下一页', () => step(active?.nextCursor));
  const sync = button('重新同步', () => {
    if (!request) return;
    const originMeters = request.order === 'distance' || request.radiusMeters !== undefined ? host.readOrigin() : request.originMeters;
    show({ ...request, originMeters: originMeters ?? undefined });
  });
  navigation.append(previous, next, sync);
  section.append(form, status, navigation, results, selection);
  host.root.append(section);

  let request: EntityQueryRequest | undefined;
  let active: EntityQueryPage | undefined;
  let stale = false;
  let disposed = false;
  previous.disabled = true;
  next.disabled = true;
  sync.hidden = true;

  function stalePage(message: string): void {
    stale = true;
    status.textContent = message;
    previous.disabled = true;
    next.disabled = true;
    sync.hidden = !request;
    for (const row of results.querySelectorAll('button')) row.disabled = true;
  }

  function display(page: ReturnType<Search['begin']>): void {
    selection.textContent = '';
    if (page.status === 'resync-required') {
      stalePage(page.message);
      return;
    }
    results.replaceChildren();
    stale = false;
    active = page.status === 'ok' ? page : undefined;
    previous.disabled = !active?.previousCursor;
    next.disabled = !active?.nextCursor;
    sync.hidden = true;
    if (page.status !== 'ok') {
      status.textContent = page.message;
      sync.hidden = page.status !== 'no-view' || !request;
      return;
    }
    results.start = page.offset + 1;
    status.textContent = page.total
      ? `共 ${page.total} 个对象，显示 ${page.offset + 1}–${page.offset + page.entries.length}。`
      : '当前筛选没有匹配的对象。';
    for (const { entity, distanceMeters } of page.entries) {
      const item = doc.createElement('li');
      const label = `${entity.name} (${displayRef(entity.ref)})`;
      item.append(button(label, () => {
        const picked = search.select(entity.ref, page.stamp);
        if (picked.status === 'resync-required') {
          selection.textContent = '';
          stalePage(picked.message);
        } else if (picked.status === 'ok') {
          selection.textContent = `已选择 ${label}`;
          host.onSelect?.(picked.entity, picked.stamp);
        } else {
          selection.textContent = picked.message;
        }
      }));
      if (entity.role) item.append(` · 角色 ${entity.role}`);
      if (entity.areas.length) item.append(` · 区域 ${entity.areas.join('、')}`);
      if (distanceMeters !== null) item.append(` · ${distanceMeters.toFixed(2)} 米`);
      results.append(item);
    }
  }

  function show(value: EntityQueryRequest): ReturnType<Search['begin']> {
    const result = search.begin(value);
    if (disposed) return result;
    request = result.status === 'invalid' ? undefined : structuredClone(value);
    role.value = value.filters?.role ?? '';
    area.value = value.filters?.area ?? '';
    name.value = value.filters?.name ?? '';
    order.value = value.order ?? 'id';
    limit.value = String(value.limit ?? 32);
    display(result);
    return result;
  }

  function step(cursor: string | null | undefined): void {
    if (cursor && !stale) display(search.page(cursor));
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const sort = order.value === 'distance' ? 'distance' : 'id';
    const originMeters = sort === 'distance' ? host.readOrigin() ?? undefined : undefined;
    show({ filters: { role: role.value.trim() || undefined, area: area.value.trim() || undefined,
      name: name.value.trim() || undefined }, order: sort, originMeters, limit: limit.valueAsNumber });
  });

  return {
    show,
    refresh() {
      if (!disposed && active && !stale && !sameStamp(active.stamp, search.readStamp())) {
        selection.textContent = '';
        stalePage('场景对象已更新，请重新同步结果。');
      }
    },
    dispose() {
      disposed = true;
      section.remove();
    },
  };
}
