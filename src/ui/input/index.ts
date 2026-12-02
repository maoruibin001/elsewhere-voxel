import type { ModuleDef } from '../../contracts/kernel.ts';
import { StructureMenuService, type StructureMenuTarget } from '../../contracts/services/structure-menu.ts';
import { createStructureMenuState } from './internal/structure-menu-state.ts';

export const module: ModuleDef = {
  id: 'input',
  provides: [StructureMenuService],
  install(ctx) {
    const menus = new Set<() => void>();
    ctx.provide(StructureMenuService, {
      mount(root, host) {
        const document = root.ownerDocument;
        const pane = document.createElement('section');
        pane.className = 'structure-menu';
        pane.setAttribute('aria-label', '结构操作');
        pane.hidden = true;

        const form = document.createElement('form');
        form.className = 'structure-menu-form';
        const label = document.createElement('label');
        const input = document.createElement('input');
        label.append('名称', input);
        input.type = 'text';
        input.maxLength = 160;
        input.autocomplete = 'off';

        const rename = document.createElement('button');
        rename.type = 'submit';
        rename.textContent = '改名';
        const erase = document.createElement('button');
        erase.type = 'button';
        erase.textContent = '删除';
        const status = document.createElement('p');
        status.className = 'structure-menu-status';
        status.setAttribute('role', 'status');
        status.hidden = true;
        form.append(label, rename, erase);
        pane.append(form, status);
        root.append(pane);

        let previous: StructureMenuTarget | null = null;
        const state = createStructureMenuState(host, ({ target, pending, message }) => {
          if (previous !== target) input.value = target?.name ?? '';
          previous = target;
          pane.hidden = target === null && !message;
          form.hidden = target === null;
          pane.setAttribute('aria-busy', String(pending));
          input.disabled = pending;
          rename.disabled = pending;
          erase.disabled = pending;
          status.textContent = message;
          status.hidden = !message;
        });
        form.addEventListener('submit', event => {
          event.preventDefault();
          void state.rename(input.value);
        });
        erase.addEventListener('click', () => { void state.remove(); });
        pane.addEventListener('keydown', event => {
          event.stopPropagation();
          if (event.key === 'Escape' && state.cancelConfirmation()) event.preventDefault();
        });
        const dispose = () => {
          menus.delete(dispose);
          state.dispose();
          pane.remove();
        };
        menus.add(dispose);
        return { setTarget: state.setTarget, dispose };
      },
    });
    return () => { for (const dispose of menus) dispose(); };
  },
};
