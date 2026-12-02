import type { ModuleDef } from '../../contracts/kernel.ts';
import { ReferenceImagesService } from '../../contracts/services/reference-images.ts';
import { connectReferenceImages } from './internal/reference-images.ts';

export const module: ModuleDef = {
  id: 'chat',
  capabilities: ['AI-03', 'AI-05'],
  provides: [ReferenceImagesService],
  install(ctx) {
    const mounted = typeof document === 'undefined' ? undefined : mountReferences();
    ctx.provide(ReferenceImagesService, mounted?.service ?? {
      blocked: false, read: () => [], markSubmitted() {}, subscribe() { return () => {}; },
    });
    if (typeof document === 'undefined') return;
    const panel = document.querySelector<HTMLDetailsElement>('details[data-chat-panel]');
    const world = document.getElementById('world');
    if (!panel || !world) return mounted?.dispose;

    const log = panel.querySelector<HTMLElement>('[role="log"]');
    const onToggle = () => {
      if (panel.open && log) log.scrollTop = log.scrollHeight;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!panel.open || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest('dialog[open]')) return;
      event.preventDefault();
      panel.open = false;
      world.focus({ preventScroll: true });
    };

    panel.addEventListener('keydown', onKeyDown);
    panel.addEventListener('toggle', onToggle);
    return () => {
      panel.removeEventListener('keydown', onKeyDown);
      panel.removeEventListener('toggle', onToggle);
      mounted?.dispose();
    };
  },
};

function mountReferences() {
  const root = document.querySelector<HTMLElement>('[data-chat-images]');
  const form = document.querySelector<HTMLFormElement>('#command-form');
  return root && form ? connectReferenceImages(root, form) : undefined;
}
