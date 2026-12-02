import type {
  StructureMenuAction, StructureMenuHost, StructureMenuTarget,
} from '../../../contracts/services/structure-menu.ts';
import { isStoredStructureName } from '../../../kernel/index.ts';

interface MenuState {
  readonly target: StructureMenuTarget | null;
  readonly pending: boolean;
  readonly message: string;
}

interface ActionInProgress {
  readonly signal: AbortController;
  confirming: boolean;
}

function sameTarget(left: StructureMenuTarget | null, right: StructureMenuTarget | null): boolean {
  return left === right || (!!left && !!right && left.worldId === right.worldId && left.sessionEpoch === right.sessionEpoch &&
    left.worldRevision === right.worldRevision && left.structureId === right.structureId && left.name === right.name);
}

export function createStructureMenuState(host: StructureMenuHost, render: (state: MenuState) => void) {
  let target: StructureMenuTarget | null = null;
  let operation: ActionInProgress | null = null;
  let disposed = false;
  let message = '';

  function redraw() {
    render({ target, pending: operation !== null, message });
  }

  function abortOperation() {
    const previous = operation;
    operation = null;
    if (previous?.confirming) previous.signal.abort();
  }

  async function request(action: StructureMenuAction) {
    if (disposed || operation) return;
    const pending: ActionInProgress = { signal: new AbortController(), confirming: true };
    operation = pending;
    message = '';
    redraw();
    const submitted = Object.freeze(action);
    try {
      const confirmed = await host.confirm(submitted, pending.signal.signal);
      if (operation !== pending) return;
      if (!confirmed) {
        message = '已取消操作。';
        return;
      }
      pending.confirming = false;
      const result = await host.apply(submitted);
      if (operation !== pending) return;
      if (result.ok) {
        target = submitted.kind === 'delete' ? null : Object.freeze({ ...submitted.target, name: submitted.name });
      }
      message = result.message ?? (submitted.kind === 'delete' ? '已删除结构。' : '名称已更新。');
    } catch {
      if (operation === pending) message = '操作未完成，请重试。';
    } finally {
      if (operation === pending) {
        operation = null;
        redraw();
      }
    }
  }

  return {
    setTarget(next: StructureMenuTarget | null) {
      if (disposed || (sameTarget(target, next) && (next !== null || !message))) return;
      target = next ? Object.freeze({ ...next }) : null;
      abortOperation();
      message = '';
      redraw();
    },
    async rename(value: string) {
      if (!target || disposed || operation) return;
      const name = value.trim();
      if (!isStoredStructureName(name) || target.name === name) {
        message = name === target.name ? '请输入不同的名称。' : '请输入 1 到 80 个字符的名称。';
        redraw();
        return;
      }
      await request({ kind: 'rename', target, name });
    },
    async remove() {
      if (target) await request({ kind: 'delete', target });
    },
    cancelConfirmation(): boolean {
      if (!operation?.confirming) return false;
      abortOperation();
      message = '已取消操作。';
      redraw();
      return true;
    },
    dispose() {
      disposed = true;
      target = null;
      abortOperation();
    },
  };
}
