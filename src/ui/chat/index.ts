import type { ModuleDef } from '../../contracts/kernel.ts';

export const module: ModuleDef = {
  id: 'chat',
  capabilities: ['AI-05'],
  install() {
    if (typeof document === 'undefined') return;
    const panel = document.querySelector<HTMLDetailsElement>('details[data-chat-panel]');
    const world = document.getElementById('world');
    if (!panel || !world) return;

    const log = panel.querySelector<HTMLElement>('[role="log"]');
    const onToggle = () => {
      if (panel.open && log) log.scrollTop = log.scrollHeight;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!panel.open || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      panel.open = false;
      world.focus({ preventScroll: true });
    };

    panel.addEventListener('keydown', onKeyDown);
    panel.addEventListener('toggle', onToggle);
    return () => {
      panel.removeEventListener('keydown', onKeyDown);
      panel.removeEventListener('toggle', onToggle);
    };
  },
};
