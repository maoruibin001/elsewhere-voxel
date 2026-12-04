import type { CommandReceipt } from '../../contracts/command.ts';
import type { ModuleDef } from '../../contracts/kernel.ts';
import {
  ReceiptBannerService,
  type ReceiptBannerMeta,
  type ReceiptBannerProjection,
} from '../../contracts/services/presenter.ts';
import { projectReceiptViewModel } from './internal/view-model.ts';

const ALL_STAGES: readonly ('received' | 'bounds' | 'growing' | 'committed' | 'observed')[] = [
  'received', 'bounds', 'growing', 'committed', 'observed',
];

const STAGE_TITLES: Record<(typeof ALL_STAGES)[number], string> = {
  received: '收令',
  bounds: '粗框',
  growing: '生长',
  committed: '落档',
  observed: '可见',
};

export const module: ModuleDef = {
  id: 'receipt',
  provides: [ReceiptBannerService],
  deterministic: false,
  install(ctx) {
    let last: (ReceiptBannerProjection & { readonly meta?: ReceiptBannerMeta }) | null = null;
    const host = typeof document === 'undefined'
      ? null
      : document.querySelector<HTMLElement>('[data-receipt-banner]');
    if (host) host.dataset.theme = 'dark';

    function renderDom(vm: ReceiptBannerProjection, receipt: CommandReceipt, meta?: ReceiptBannerMeta) {
      if (!host) return;
      host.hidden = false;
      host.dataset.theme = 'dark';
      host.dataset.status = receipt.status;
      host.dataset.requestId = receipt.requestId;

      const doc = host.ownerDocument;
      const header = doc.createElement('div');
      header.className = 'receipt-banner-header';
      const badge = doc.createElement('strong');
      badge.textContent = vm.stageLabel;
      header.append(badge);

      const metaParts: string[] = [];
      if (meta?.routeLabel) metaParts.push(meta.routeLabel);
      if (typeof meta?.worldRevision === 'number') metaParts.push(`v${meta.worldRevision}`);
      if (typeof meta?.latencyMs === 'number' && Number.isFinite(meta.latencyMs)) {
        metaParts.push(`${Math.round(meta.latencyMs)} ms`);
      }
      if (metaParts.length > 0) {
        const metaSpan = doc.createElement('span');
        metaSpan.className = 'receipt-banner-meta';
        metaSpan.textContent = metaParts.join(' · ');
        header.append(metaSpan);
      }

      const pills = doc.createElement('div');
      pills.className = 'receipt-banner-stages';
      for (const stage of ALL_STAGES) {
        const chip = doc.createElement('span');
        chip.dataset.stage = stage;
        chip.dataset.done = vm.stagesCompleted.includes(stage) ? 'true' : 'false';
        chip.textContent = STAGE_TITLES[stage];
        pills.append(chip);
      }

      const children: HTMLElement[] = [header, pills];
      const detail = vm.clarificationQuestion ?? meta?.detailText;
      if (detail) {
        const note = doc.createElement('p');
        note.className = 'receipt-banner-detail';
        note.textContent = detail;
        children.push(note);
      }
      host.replaceChildren(...children);
    }

    ctx.provide(ReceiptBannerService, {
      show(receipt, meta) {
        const projected = projectReceiptViewModel(receipt);
        const result: ReceiptBannerProjection = {
          theme: projected.theme,
          requestId: projected.requestId,
          stageLabel: projected.stageLabel,
          stagesCompleted: projected.stagesCompleted,
          showEscSkipHint: projected.showEscSkipHint,
          clarificationQuestion: projected.clarificationQuestion,
        };
        last = { ...result, ...(meta ? { meta } : {}) };
        renderDom(result, receipt, meta);
        return result;
      },
      clear() {
        last = null;
        if (host) {
          host.replaceChildren();
          host.hidden = true;
          delete host.dataset.status;
          delete host.dataset.requestId;
        }
      },
      readLast() {
        return last;
      },
    });

    return () => {
      if (host) {
        host.replaceChildren();
        delete host.dataset.theme;
      }
    };
  },
};
