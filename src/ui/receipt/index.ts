import type { ModuleDef } from '../../contracts/kernel.ts';
import { projectReceiptViewModel } from './internal/view-model.ts';

export const module: ModuleDef = {
  id: 'receipt',
  deterministic: false,
  install() {
    void projectReceiptViewModel;
    if (typeof document === 'undefined') return;
    const host = document.querySelector<HTMLElement>('[data-receipt-banner]');
    if (!host) return;
    host.dataset.theme = 'dark';
    return () => { delete host.dataset.theme; };
  },
};
