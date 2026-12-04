import type { CommandReceipt } from '../../../contracts/command.ts';
import type { Ref } from '../../../contracts/world.ts';

export interface DarkReceiptViewModel {
  readonly theme: 'dark';
  readonly requestId: string;
  readonly stageLabel: string;
  readonly stagesCompleted: readonly ('received' | 'bounds' | 'growing' | 'committed' | 'observed')[];
  readonly showEscSkipHint: boolean;
  readonly clarificationQuestion: string | null;
  readonly clarificationCandidates: readonly Ref[];
}

export function projectReceiptViewModel(receipt: CommandReceipt): DarkReceiptViewModel {
  const stages: ('received' | 'bounds' | 'growing' | 'committed' | 'observed')[] = ['received'];
  if (receipt.status === 'bounds' || receipt.status === 'growing' || receipt.status === 'publishing' || receipt.status === 'committed') {
    stages.push('bounds');
  }
  if (receipt.status === 'growing' || receipt.status === 'publishing' || receipt.status === 'committed') {
    stages.push('growing');
  }
  if (receipt.status === 'committed') {
    stages.push('committed');
    if (receipt.observation?.state === 'observed') {
      stages.push('observed');
    }
  }
  const labels: Record<CommandReceipt['status'], string> = {
    received: '已收令',
    planning: '规划中',
    bounds: '粗框已就绪',
    growing: '模块生长中（按 Esc 可跳过演出）',
    clarifying: '需要澄清候选目标',
    preview: '效果预览中',
    publishing: '事务写入中',
    committed: receipt.observation?.state === 'observed' ? '已完成并可见' : '已提交等待首帧观察',
    rejected: `已拒绝（${receipt.reason ?? 'UNKNOWN'}）`,
    cancelled: '已取消（零写入）',
  };

  return {
    theme: 'dark',
    requestId: receipt.requestId,
    stageLabel: labels[receipt.status],
    stagesCompleted: stages,
    showEscSkipHint: receipt.status === 'growing' || receipt.status === 'bounds',
    clarificationQuestion: receipt.clarification?.question ?? null,
    clarificationCandidates: receipt.clarification?.candidates ?? [],
  };
}
