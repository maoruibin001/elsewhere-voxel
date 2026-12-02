import assert from 'node:assert/strict';
import test from 'node:test';
import {
  StructureMenuService, type StructureMenuAction, type StructureMenuTarget,
} from '../../contracts/services/structure-menu.ts';
import { bootstrap } from '../../kernel/index.ts';
import { module } from './index.ts';
import { createStructureMenuState } from './internal/structure-menu-state.ts';

const target: StructureMenuTarget = {
  worldId: 'level:edit-lab@1:a', sessionEpoch: 3, worldRevision: 9, structureId: 'structure-3', name: '入口框',
};

function tick(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(finish => { resolve = finish; });
  return { promise, resolve };
}

test('a cancelled rename or deletion never calls the host apply callback', async () => {
  const asked: StructureMenuAction[] = [];
  const statuses: string[] = [];
  const state = createStructureMenuState({
    confirm(action) { asked.push(action); return false; },
    apply() { assert.fail('cancelled action must not write'); },
  }, change => statuses.push(change.message));
  const supplied = { ...target };
  state.setTarget(supplied);
  supplied.worldRevision = 10;
  await state.rename('  新名称  ');
  await state.remove();
  assert.deepEqual(asked, [{ kind: 'rename', target, name: '新名称' }, { kind: 'delete', target }]);
  assert.ok(Object.isFrozen(asked[0]!.target));
  assert.equal(statuses.at(-1), '已取消操作。');
});

test('a changed revision, switched slot or disposed menu cancels a pending confirmation', async () => {
  for (const updated of [{ ...target, worldRevision: 10 }, { ...target, worldId: 'level:edit-lab@1:b' }, null]) {
    const confirmation = deferred<boolean>();
    let signal: AbortSignal | undefined;
    const state = createStructureMenuState({
      confirm(_, abort) { signal = abort; return confirmation.promise; },
      apply() { assert.fail('a confirmation from a stale target must not write'); },
    }, () => {});
    state.setTarget(target);
    const operation = state.remove();
    assert.ok(signal && !signal.aborted);
    if (updated) state.setTarget(updated);
    else state.dispose();
    assert.equal(signal.aborted, true);
    confirmation.resolve(true);
    await operation;
  }
});

test('one confirmed click has one apply, and a late result preserves a different selection', async () => {
  const receipt = deferred<{ ok: true }>();
  const results: StructureMenuAction[] = [];
  const replies: Array<{ readonly target: StructureMenuTarget | null; readonly message: string }> = [];
  const state = createStructureMenuState({
    confirm() { return true; },
    apply(action) { results.push(action); return receipt.promise; },
  }, reply => replies.push(reply));
  state.setTarget(target);
  const initial = state.remove();
  await state.remove();
  assert.deepEqual(results, [{ kind: 'delete', target }]);
  const next = { ...target, worldRevision: 10, structureId: 'structure-4' as const, name: '长椅' };
  state.setTarget(next);
  receipt.resolve({ ok: true });
  await initial;
  assert.deepEqual(replies.at(-1)?.target, next);
  assert.equal(replies.at(-1)?.message, '');
});

class FixtureElement extends EventTarget {
  readonly attributes = new Map<string, string>();
  readonly children: Array<FixtureElement | string> = [];
  readonly ownerDocument = { createElement: () => new FixtureElement() };
  parent?: FixtureElement;
  hidden = false;
  value = '';
  disabled = false;
  textContent = '';

  append(...children: Array<FixtureElement | string>) {
    this.children.push(...children);
    for (const child of children) if (typeof child !== 'string') child.parent = this;
  }

  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }

  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
}

function child(parent: FixtureElement, index: number): FixtureElement {
  const candidate = parent.children[index];
  assert.ok(candidate instanceof FixtureElement);
  return candidate;
}

test('public mount binds form, deletion and Escape, and removes only its own panel on dispose', async () => {
  const runtime = await bootstrap([module]);
  try {
    const menuService = runtime.read(StructureMenuService);
    const root = new FixtureElement();
    const unrelated = new FixtureElement();
    root.append(unrelated);
    const confirmation = deferred<boolean>();
    const applied: StructureMenuAction[] = [];
    let deleteSignal: AbortSignal | undefined;
    const menu = menuService.mount(root as unknown as HTMLElement, {
      confirm(action, signal) {
        if (action.kind === 'rename') return true;
        deleteSignal = signal;
        return confirmation.promise;
      },
      apply(action) { applied.push(action); return { ok: true }; },
    });
    const panel = child(root, 1);
    const form = child(panel, 0);
    const input = child(child(form, 0), 1);
    const erase = child(form, 2);
    const status = child(panel, 1);
    assert.equal(panel.children.length, 2);
    assert.equal(panel.hidden, true);
    menu.setTarget(target);
    assert.equal(panel.hidden, false);
    assert.equal(input.value, '入口框');
    input.value = '庭院入口';
    menu.setTarget({ ...target });
    assert.equal(input.value, '庭院入口');
    assert.equal(form.dispatchEvent(new Event('submit', { cancelable: true })), false);
    await tick();
    assert.deepEqual(applied, [{ kind: 'rename', target, name: '庭院入口' }]);
    assert.equal(status.textContent, '名称已更新。');

    menu.setTarget({ ...target, worldRevision: 10, name: input.value });
    erase.dispatchEvent(new Event('click'));
    assert.equal(panel.attributes.get('aria-busy'), 'true');
    const escape = new Event('keydown', { cancelable: true });
    Object.defineProperty(escape, 'key', { value: 'Escape' });
    assert.equal(panel.dispatchEvent(escape), false);
    assert.ok(deleteSignal?.aborted);
    confirmation.resolve(true);
    await tick();
    assert.equal(applied.length, 1);
    assert.equal(erase.disabled, false);
    menu.dispose();
    assert.deepEqual(root.children, [unrelated]);
  } finally {
    runtime.dispose();
  }
});

test('scale validates exact percentages before confirmation, and publishes the same confirmed fraction', async () => {
  const runtime = await bootstrap([module]);
  try {
    const root = new FixtureElement();
    const trace: Array<readonly [string, StructureMenuAction]> = [];
    const menu = runtime.read(StructureMenuService).mount(root as unknown as HTMLElement, {
      scalePreflight(action) {
        trace.push(['preflight', action]);
        assert.ok(Object.isFrozen(action.factor));
        return action.factor.denominator === 4 ? { ok: false, message: '请换成可落在格点的比例。' } : { ok: true };
      },
      confirm(action) { trace.push(['confirm', action]); return true; },
      apply(action) { trace.push(['apply', action]); return { ok: true }; },
    });
    menu.setTarget(target);
    const pane = child(root, 0);
    const form = child(pane, 1);
    const input = child(child(form, 0), 1);
    const status = child(pane, 2);
    input.value = '１２５％';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    const refused = { kind: 'scale', target, factor: { numerator: 5, denominator: 4 } };
    assert.deepEqual(trace, [['preflight', refused]]);
    assert.equal(status.textContent, '请换成可落在格点的比例。');

    input.value = ' 3 / 2 ';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    const accepted = { kind: 'scale', target, factor: { numerator: 3, denominator: 2 } };
    assert.deepEqual(trace.slice(1), [['preflight', accepted], ['confirm', accepted], ['apply', accepted]]);
    assert.equal(status.textContent, '尺寸已更新。');
  } finally {
    runtime.dispose();
  }
});

test('unavailable, invalid and superseded scales never reach confirmation or apply', async () => {
  const pending = deferred<{ ok: true }>();
  const signals: AbortSignal[] = [];
  const state = createStructureMenuState({
    scalePreflight(action, abort) {
      assert.deepEqual(action.factor, { numerator: 5, denominator: 4 });
      signals.push(abort);
      return pending.promise;
    },
    confirm() { assert.fail('invalid or superseded scale must not be confirmed'); },
    apply() { assert.fail('invalid or superseded scale must not be applied'); },
  }, () => {});
  state.setTarget(target);
  for (const invalid of ['100%', '1/0', 'abc', '-100%']) await state.scale(invalid);
  assert.equal(signals.length, 0);

  const started = state.scale('125.0%');
  assert.equal(signals[0]?.aborted, false);
  state.setTarget({ ...target, worldRevision: 10 });
  assert.equal(signals[0]?.aborted, true);
  pending.resolve({ ok: true });
  await started;
});
